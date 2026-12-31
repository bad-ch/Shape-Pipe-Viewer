import proj4 from 'proj4';
import type {Pool} from 'geotiff';
import type {Extent} from '../extent';
import {get as getProjection, getTransform, transformExtent, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {register} from '../proj/proj4';
import {createXYZ} from '../tilegrid';
import type TileGrid from '../tilegrid/TileGrid';
import DTMSource, {sampleRasterAt, type DTMOptions, type ElevationRaster, type ElevationTile} from './DTM';
import DTMCOG, {type Options as DTMCOGOptions} from './DTMCOG';
import {abortable, getMaxZoomForPixelSize, LRUCache, tileExtentInRaster} from './DTMRaster';

const STAC_URL = 'https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items';
/** Bounds of Switzerland and Liechtenstein in LV95. */
const EXTENT: Extent = [2480000, 1070000, 2840000, 1300000];
/** Edge length of a file (m). */
const CELL = 1000;
/** Cells per side that are looked up in one catalog request (fits into one STAC page). */
const BLOCK = 5;
const LV95 = '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.439583333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs';

export type Options = Omit<DTMOptions, 'projection' | 'tileSize'> & {
  /** Ground sample distance of the files in metres (default 2). 0.5 m files are about 15 times larger. */
  resolution?: 0.5 | 2;
  /**
   * DTM for everything swissALTI3D does not cover: outside of Switzerland, and terrain tiles that are so large that
   * they would need more than `maxFiles` files. Without it those areas are flat (`fillValue`).
   */
  fallback?: DTMSource;
  /** Most files (1 km²) that are read for one terrain tile (default 36). */
  maxFiles?: number;
  /** Number of files that are kept open, with their decoded data (default 128). */
  cacheSize?: number;
  /** `items` endpoint of the STAC collection (e.g. to go through a proxy). */
  stacUrl?: string;
  /** Request headers for the catalog and the files. */
  headers?: Record<string, string>;
  /** geotiff.js worker pool for decompression (default: a shared pool of up to 4 workers; `null` = main thread). */
  pool?: Pool | null;
};

/** One file of the mosaic, with access to its pixel windows. */
class Cell extends DTMCOG {
  constructor(options: DTMCOGOptions) {
    super(options);
  }

  /** `extent` (LV95) may reach beyond the file; its size determines the overview that is read. */
  async read(extent: Extent, gridSize: number, signal?: AbortSignal): Promise<ElevationRaster | null> {
    await abortable(this.ready(), signal);
    return this.readWindow_(extent, gridSize, signal);
  }
}

type StacPage = {
  features: Array<{id: string; assets: Record<string, {href: string}>}>;
  links?: Array<{rel: string; href: string}>;
};

/**
 * DTM from swisstopo's [swissALTI3D](https://www.swisstopo.admin.ch/en/height-model-swissalti3d), the bare earth model
 * of Switzerland and Liechtenstein: one Cloud Optimized GeoTIFF per km² (LV95 / EPSG:2056, LN02 heights). The files
 * are looked up in the STAC catalog of data.geo.admin.ch and read with HTTP range requests.
 */
export default class DTMSwissALTI3D extends DTMSource {
  private resolution_: 0.5 | 2;
  private fallback_: DTMSource | undefined;
  private maxFiles_: number;
  private stacUrl_: string;
  private headers_: Record<string, string> | undefined;
  private pool_: Pool | null | undefined;
  private cells_: LRUCache<Cell>;
  /** URL (and survey year) of the newest file by `east-north` (km). */
  private urls_ = new Map<string, {year: number; url: string}>();
  /** Catalog requests by block. */
  private blocks_ = new Map<string, Promise<void>>();
  private maxZoomCache_ = new Map<string, number>();

  constructor(options: Options = {}) {
    if (!getProjection('EPSG:2056')) {
      proj4.defs('EPSG:2056', LV95);
      register(proj4);
    }
    super({
      attributions: 'Elevation: © <a href="https://www.swisstopo.admin.ch">swisstopo</a> swissALTI3D',
      ...options,
      projection: 'EPSG:2056',
      extent: options.extent ?? EXTENT,
    });
    this.resolution_ = options.resolution ?? 2;
    this.fallback_ = options.fallback;
    this.maxFiles_ = options.maxFiles ?? 36;
    this.stacUrl_ = options.stacUrl ?? STAC_URL;
    this.headers_ = options.headers;
    this.pool_ = options.pool;
    this.cells_ = new LRUCache(options.cacheSize ?? 128);
  }

  /** The fallback covers what is outside of Switzerland. */
  override intersectsExtent(extent: Extent, projection: ProjectionLike): boolean {
    return super.intersectsExtent(extent, projection) || !!this.fallback_?.intersectsExtent(extent, projection);
  }

  /** The grid of the fallback, so that both sources are asked for the same tiles. */
  override getTileGrid(projection: ProjectionLike): TileGrid {
    return this.tileGrid_ ?? this.fallback_?.getTileGrid(projection) ?? super.getTileGrid(projection);
  }

  override getMaxZoom(projection: ProjectionLike): number {
    if (this.maxZoom_ !== undefined) {
      return this.maxZoom_;
    }
    const proj = getProjection(projection)!;
    let z = this.maxZoomCache_.get(proj.getCode());
    if (z === undefined) {
      const grid = this.tileGrid_ ?? this.fallback_?.getTileGrid(proj) ?? createXYZ({projection: proj, tileSize: this.tileSize_});
      const [x0, y0, x1, y1] = this.extent_!;
      z = getMaxZoomForPixelSize(grid, this.getProjection()!, proj, [(x0 + x1) / 2, (y0 + y1) / 2], this.resolution_, this.resolution_);
      this.maxZoomCache_.set(proj.getCode(), z);
    }
    return z;
  }

  override getLoadKey(tileCoord: number[], projection: Projection, gridSize: number): string | undefined {
    const need = this.getNeed_(this.getTileGrid(projection).getTileCoordExtent(tileCoord), projection, gridSize);
    return need ? undefined : this.fallback_?.getLoadKey(tileCoord, projection, gridSize);
  }

  /** The LV95 extent to read for a tile; `null` if it is outside or too large for this source. */
  private getNeed_(tileExtent: Extent, projection: Projection, gridSize: number): Extent | null {
    const need = tileExtentInRaster(tileExtent, projection, this.getProjection()!, gridSize, this.extent_);
    if (!need) {
      return null;
    }
    const files = (Math.ceil(need[2] / CELL) - Math.floor(need[0] / CELL)) * (Math.ceil(need[3] / CELL) - Math.floor(need[1] / CELL));
    return files <= this.maxFiles_ ? need : null;
  }

  /** Looks up the files of a block of `BLOCK`² cells in the catalog (once). */
  private loadBlock_(bx: number, by: number): Promise<void> {
    const key = `${bx}-${by}`;
    let promise = this.blocks_.get(key);
    if (!promise) {
      promise = this.fetchBlock_(bx, by);
      this.blocks_.set(key, promise);
      // failed requests are tried again
      promise.catch(() => this.blocks_.delete(key));
    }
    return promise;
  }

  private async fetchBlock_(bx: number, by: number): Promise<void> {
    const size = BLOCK * CELL;
    const bbox = transformExtent([bx * size + 1, by * size + 1, (bx + 1) * size - 1, (by + 1) * size - 1], 'EPSG:2056', 'EPSG:4326', 4);
    const suffix = `_${this.resolution_}_2056_5728.tif`;
    let url: string | undefined = `${this.stacUrl_}?bbox=${bbox.map((v) => v.toFixed(6)).join(',')}&limit=100`;
    while (url) {
      const response: Response = await fetch(url, {headers: this.headers_});
      if (!response.ok) {
        throw new Error(`DTMSwissALTI3D: ${url} responded ${response.status}`);
      }
      const page = (await response.json()) as StacPage;
      for (const feature of page.features) {
        // swissalti3d_<year>_<east km>-<north km>
        const match = /_(\d{4})_(\d+-\d+)$/.exec(feature.id);
        const asset = Object.values(feature.assets).find((a) => a.href.endsWith(suffix));
        if (match && asset && !((this.urls_.get(match[2])?.year ?? 0) > +match[1])) {
          this.urls_.set(match[2], {year: +match[1], url: asset.href});
        }
      }
      url = page.links?.find((l) => l.rel === 'next')?.href;
    }
  }

  private getCell_(key: string, url: string): Cell {
    let cell = this.cells_.get(key);
    if (!cell || cell.getError()) {
      cell = new Cell({
        url,
        projection: 'EPSG:2056',
        headers: this.headers_,
        pool: this.pool_,
        decodedCacheSize: 4,
        cacheSize: 32,
      });
      this.cells_.set(key, cell);
    }
    return cell;
  }

  /** Pixels of all files under `need`, by `east-north` (km). */
  private async readCells_(need: Extent, gridSize: number, signal?: AbortSignal): Promise<Map<string, ElevationRaster>> {
    const x0 = Math.floor(need[0] / CELL);
    const x1 = Math.ceil(need[2] / CELL) - 1;
    const y0 = Math.floor(need[1] / CELL);
    const y1 = Math.ceil(need[3] / CELL) - 1;
    const blocks: Array<Promise<void>> = [];
    for (let bx = Math.floor(x0 / BLOCK); bx <= Math.floor(x1 / BLOCK); ++bx) {
      for (let by = Math.floor(y0 / BLOCK); by <= Math.floor(y1 / BLOCK); ++by) {
        blocks.push(this.loadBlock_(bx, by));
      }
    }
    await abortable(Promise.all(blocks), signal);
    const rasters = new Map<string, ElevationRaster>();
    const reads: Array<Promise<void>> = [];
    for (let x = x0; x <= x1; ++x) {
      for (let y = y0; y <= y1; ++y) {
        const key = `${x}-${y}`;
        const file = this.urls_.get(key);
        if (file) {
          reads.push(
            this.getCell_(key, file.url)
              .read(need, gridSize, signal)
              .then((raster) => {
                if (raster) rasters.set(key, raster);
              }),
          );
        }
      }
    }
    await Promise.all(reads);
    return rasters;
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    signal?.throwIfAborted();
    const extent = this.getTileGrid(projection).getTileCoordExtent(tileCoord);
    const fallback = () => this.fallback_?.loadElevationTile(tileCoord, projection, gridSize, signal) ?? Promise.resolve(null);
    const need = this.getNeed_(extent, projection, gridSize);
    if (!need) {
      return fallback();
    }
    const rasters = await this.readCells_(need, gridSize, signal);
    signal?.throwIfAborted();
    if (!rasters.size) {
      return fallback();
    }

    const n = gridSize;
    const coordinates: number[] = [];
    for (let j = 0; j < n; ++j) {
      for (let i = 0; i < n; ++i) {
        coordinates.push(extent[0] + (i / (n - 1)) * (extent[2] - extent[0]), extent[3] - (j / (n - 1)) * (extent[3] - extent[1]));
      }
    }
    const lv95 = getTransform(projection, this.getProjection()!)(coordinates, undefined, 2);
    const data = new Float32Array(n * n);
    let voids = 0;
    for (let k = 0; k < n * n; ++k) {
      const x = lv95[2 * k];
      const y = lv95[2 * k + 1];
      const raster = rasters.get(`${Math.floor(x / CELL)}-${Math.floor(y / CELL)}`);
      const value = raster ? sampleRasterAt(raster, x, y, this.noDataValue_ ?? raster.noData) : NaN;
      data[k] = value * this.elevationScale_ + this.elevationOffset_;
      if (Number.isNaN(value)) ++voids;
    }
    if (voids) {
      // across the national border: take over the fallback heights
      const other = await fallback().catch((error) => {
        signal?.throwIfAborted();
        console.warn('DTMSwissALTI3D: fallback failed', error);
        return null;
      });
      for (let k = 0; k < n * n; ++k) {
        if (Number.isNaN(data[k])) data[k] = other ? other.data[k] : this.fillValue_;
      }
    }
    let min = Infinity;
    let max = -Infinity;
    for (const v of data) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return {tileCoord, extent, width: n, height: n, data, minElevation: min, maxElevation: max};
  }
}
