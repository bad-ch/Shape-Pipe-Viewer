import {fromArrayBuffer, type Pool} from 'geotiff';
import type {Extent} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {createXYZ} from '../tilegrid';
import type TileGrid from '../tilegrid/TileGrid';
import type {DTMOptions, ElevationRaster, ElevationTile} from './DTM';
import DTMSource, {TERRAIN_GRID_MAX_ZOOM} from './DTM';
import {getGeoReference} from './DTMGeoTIFF';
import {abortable, LRUCache, tileExtentInRaster} from './DTMRaster';
import {getDefaultPool} from './geotiffPool';

export type TileUrlFunction = (tileCoord: number[], projection: Projection) => string | undefined;

export type Options = DTMOptions & {
  /** URL template with `{z}`, `{x}`, `{y}` and `{-y}` (y counted from the south). */
  url?: string;
  /** Several templates; one is picked per tile (like `spv/source/XYZ`). */
  urls?: string[];
  tileUrlFunction?: TileUrlFunction;
  /** CRS of the tiles (default EPSG:3857). */
  projection?: ProjectionLike;
  /** Default: XYZ grid of `projection` with `minZoom`..`maxZoom` and `tileSize`. */
  tileGrid?: TileGrid;
  /** Deepest zoom that exists on the server (default 18); deeper terrain tiles resample the ancestor at this zoom. */
  maxZoom?: number;
  /** Shallowest zoom that exists on the server (default 0); shallower tiles yield no data. */
  minZoom?: number;
  /** Zero based band holding the elevation (default 0). */
  band?: number;
  /** `'use-credentials'` sends cookies with the tile requests. */
  crossOrigin?: string | null;
  headers?: Record<string, string>;
  /** Number of parsed tile rasters kept in memory (default 32). */
  cacheSize?: number;
  /**
   * Terrain tiles are sampled from a coarser (ancestor) data tile as long as that still has at least one pixel per
   * mesh vertex; e.g. with 512 px tiles and 65 vertices one data tile serves 64 terrain tiles three levels deeper.
   * Cuts the number of requests by a large factor without a visible loss (default true).
   */
  reuseAncestors?: boolean;
  /** geotiff.js worker pool for decompression (default: a shared pool of up to 4 workers; `null` = main thread). */
  pool?: Pool | null;
};

/**
 * DTM from raster tiles where each tile is a small GeoTIFF (`{z}/{x}/{y}.tif`), e.g. an elevation tile pyramid.
 * Every tile is a separate raster, so elevations at tile borders come from the edge pixels of the respective tile.
 */
export default class DTMGeoTIFFTile extends DTMSource {
  private templates_: string[];
  private tileUrlFunction_: TileUrlFunction | undefined;
  private band_: number;
  private credentials_: RequestCredentials;
  private headers_: Record<string, string> | undefined;
  private minDataZoom_: number;
  private reuseAncestors_: boolean;
  private pool_: Pool | null;
  /** Pixel size of the last loaded raster tile. */
  private rasterSize_: number | undefined;
  private cache_: LRUCache<ElevationRaster | null>;
  private pending_ = new Map<string, Promise<ElevationRaster | null>>();

  constructor(options: Options = {}) {
    const projection = getProjection(options.projection ?? 'EPSG:3857')!;
    // the grid goes deeper than the data (`maxZoom`): the terrain refines beyond it by resampling ancestor tiles
    const tileGrid =
      options.tileGrid ?? createXYZ({projection, maxZoom: Math.max(options.maxZoom ?? 18, TERRAIN_GRID_MAX_ZOOM), minZoom: options.minZoom, tileSize: options.tileSize});
    super({...options, projection, tileGrid});
    this.maxZoom_ = Math.min(options.maxZoom ?? (options.tileGrid ? tileGrid.getMaxZoom() : 18), tileGrid.getMaxZoom());
    this.minDataZoom_ = options.minZoom ?? tileGrid.getMinZoom();
    this.templates_ = options.urls ?? (options.url ? [options.url] : []);
    this.tileUrlFunction_ = options.tileUrlFunction;
    if (!this.templates_.length && !this.tileUrlFunction_) {
      throw new Error('DTMGeoTIFFTile: `url`, `urls` or `tileUrlFunction` is required');
    }
    this.band_ = options.band ?? 0;
    this.credentials_ = options.crossOrigin === 'use-credentials' ? 'include' : 'same-origin';
    this.headers_ = options.headers;
    this.cache_ = new LRUCache(options.cacheSize ?? 32);
    this.reuseAncestors_ = options.reuseAncestors !== false;
    this.pool_ = options.pool !== undefined ? options.pool : getDefaultPool();
  }

  override getMaxZoom(): number {
    return this.maxZoom_!;
  }

  getTileUrl(tileCoord: number[], projection: Projection): string | undefined {
    if (this.tileUrlFunction_) {
      return this.tileUrlFunction_(tileCoord, projection);
    }
    const [z, x, y] = tileCoord;
    const template = this.templates_[(x + y) % this.templates_.length];
    const range = this.getTileGrid(projection).getFullTileRange(z);
    const flippedY = range ? range.getHeight() - 1 - y + range.minY : (1 << z) - 1 - y;
    return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)).replace('{-y}', String(flippedY));
  }

  /**
   * Zoom of the data tile that is read for a terrain tile at `z`: at most the max zoom, and with `reuseAncestors`
   * the coarsest level whose tiles still have `gridSize - 1` pixels across the terrain tile.
   */
  getDataZoom(z: number, grid: TileGrid, gridSize: number): number {
    let dataZ = Math.min(z, this.maxZoom_!);
    if (this.reuseAncestors_) {
      // the size of the served rasters once known (it may differ from the grid's tile size)
      const tilePx = this.rasterSize_ ?? Math.min(...grid.getTileSize(dataZ));
      const skip = Math.max(0, Math.floor(Math.log2(tilePx / Math.max(1, gridSize - 1))));
      dataZ = Math.min(dataZ, Math.max(this.minDataZoom_, z - skip));
    }
    return dataZ;
  }

  private getDataTileCoord_(tileCoord: number[], grid: TileGrid, dataZ: number): number[] {
    if (dataZ === tileCoord[0]) {
      return tileCoord;
    }
    const e = grid.getTileCoordExtent(tileCoord);
    return grid.getTileCoordForCoordAndZ([(e[0] + e[2]) / 2, (e[1] + e[3]) / 2], dataZ);
  }

  /** The URL of the data tile: terrain tiles that are sampled from one data tile share its request. */
  override getLoadKey(tileCoord: number[], projection: Projection, gridSize: number): string | undefined {
    const grid = this.getTileGrid(projection);
    return this.getTileUrl(this.getDataTileCoord_(tileCoord, grid, this.getDataZoom(tileCoord[0], grid, gridSize)), projection);
  }

  private loadRaster_(url: string, tileExtent: Extent): Promise<ElevationRaster | null> {
    const cached = this.cache_.get(url);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }
    let promise = this.pending_.get(url);
    if (!promise) {
      // shared by concurrent requests (e.g. children of one ancestor), so it is not tied to one caller's signal
      promise = this.fetchRaster_(url, tileExtent)
        .then((raster) => {
          if (raster) {
            this.rasterSize_ = Math.min(raster.width, raster.height);
          }
          this.cache_.set(url, raster);
          return raster;
        })
        .finally(() => this.pending_.delete(url));
      this.pending_.set(url, promise);
    }
    return promise;
  }

  private async fetchRaster_(url: string, gridExtent: Extent): Promise<ElevationRaster | null> {
    const response = await fetch(url, {headers: this.headers_, credentials: this.credentials_});
    if (response.status === 404 || response.status === 204) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`DTMGeoTIFFTile: ${url} responded ${response.status}`);
    }
    const buffer = await response.arrayBuffer();
    if (!buffer.byteLength) {
      return null;
    }
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage(0);
    let extent = gridExtent;
    try {
      extent = getGeoReference(image).extent;
    } catch {
      // not georeferenced: the tile covers its grid extent
    }
    const result = await image.readRasters({samples: [this.band_], interleave: false, pool: this.pool_ ?? undefined});
    const data = (Array.isArray(result) ? result[0] : result) as ElevationRaster['data'];
    const noData = image.getGDALNoData();
    return {
      data,
      width: image.getWidth(),
      height: image.getHeight(),
      extent,
      noData: noData === null ? null : data instanceof Float32Array ? Math.fround(noData) : noData,
    };
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    signal?.throwIfAborted();
    const grid = this.getTileGrid(projection);
    const tileExtent = grid.getTileCoordExtent(tileCoord);
    if (!this.intersectsExtent(tileExtent, projection) || tileCoord[0] < this.minDataZoom_) {
      return null;
    }
    const rasterProj = this.getProjection()!;
    // an ancestor that the server does not have (e.g. a pyramid without the coarse levels) → next finer level
    const lastZ = Math.min(tileCoord[0], this.maxZoom_!);
    for (let dataZ = this.getDataZoom(tileCoord[0], grid, gridSize); dataZ <= lastZ; ++dataZ) {
      const dataCoord = this.getDataTileCoord_(tileCoord, grid, dataZ);
      const url = this.getTileUrl(dataCoord, projection);
      if (!url) {
        continue;
      }
      const raster = await abortable(this.loadRaster_(url, grid.getTileCoordExtent(dataCoord)), signal);
      signal?.throwIfAborted();
      if (raster && tileExtentInRaster(tileExtent, projection, rasterProj, gridSize, raster.extent)) {
        return this.sampleRaster(raster, rasterProj, tileCoord, tileExtent, projection, gridSize);
      }
    }
    return null;
  }
}
