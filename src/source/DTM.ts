import type {Extent} from '../extent';
import {getIntersection, intersects, isEmpty} from '../extent';
import {get as getProjection, getTransform, transformExtent, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {createXYZ} from '../tilegrid';
import type TileGrid from '../tilegrid/TileGrid';
import Source, {type Options as SourceOptions} from './Source';

/** Depth of the default terrain quad-tree grids: the terrain may refine below the deepest data level. */
export const TERRAIN_GRID_MAX_ZOOM = 22;

export type TypedArray = Float32Array | Float64Array | Int16Array | Int32Array | Uint8Array | Uint16Array | Uint32Array | Int8Array | number[];

/**
 * Regular elevation raster in its *own* CRS (as read from a file or tile).
 * Pixel-is-area semantic: `data[row * width + col]` is the value at the centre of the cell;
 * row 0 is the northern most row; `extent` is the outer bounds of the cell grid.
 */
export type ElevationRaster = {
  data: TypedArray;
  width: number;
  height: number;
  extent: Extent;
  noData?: number | null;
};

/**
 * Elevation samples for one terrain tile in the *map projection*.
 * Vertex-centred: sample (i, j) lies at `x = minX + i/(width-1)·dx`, `y = maxY - j/(height-1)·dy`.
 * Elevations are in metres (after `elevationScale/elevationOffset`), voids are filled with `fillValue`.
 */
export type ElevationTile = {
  tileCoord: number[];
  extent: Extent;
  width: number;
  height: number;
  data: Float32Array;
  minElevation: number;
  maxElevation: number;
};

export type DTMOptions = SourceOptions & {
  /** Tile grid used by the terrain quad-tree (default: XYZ grid of the map projection). */
  tileGrid?: TileGrid;
  /** Bounds of the data in the DTM projection. */
  extent?: Extent;
  /** Value treated as "no data" if the file does not declare one. */
  noDataValue?: number;
  /** Elevation used for voids / outside of the data (default 0). */
  fillValue?: number;
  /** Multiplier applied to the raw values (e.g. 0.3048 for feet). */
  elevationScale?: number;
  /** Offset (metres) added after scaling. */
  elevationOffset?: number;
  /** Finest zoom level (of the XYZ grid) that makes sense for the data. */
  maxZoom?: number;
  tileSize?: number;
};

/**
 * Abstract source of digital terrain model data (3D specific).
 * Concrete formats implement {@link DTMSource.loadElevationTile}.
 */
export default abstract class DTMSource extends Source {
  protected extent_: Extent | undefined;
  protected noDataValue_: number | undefined;
  protected fillValue_: number;
  protected elevationScale_: number;
  protected elevationOffset_: number;
  protected maxZoom_: number | undefined;
  protected tileGrid_: TileGrid | null;
  protected tileSize_: number;

  constructor(options: DTMOptions = {}) {
    super(options);
    this.extent_ = options.extent;
    this.noDataValue_ = options.noDataValue;
    this.fillValue_ = options.fillValue ?? 0;
    this.elevationScale_ = options.elevationScale ?? 1;
    this.elevationOffset_ = options.elevationOffset ?? 0;
    this.maxZoom_ = options.maxZoom;
    this.tileGrid_ = options.tileGrid ?? null;
    this.tileSize_ = options.tileSize ?? 256;
  }

  /** Bounds of the data in the DTM projection (undefined = unbounded/unknown). */
  override getExtent(): Extent | undefined {
    return this.extent_;
  }

  /** Bounds of the data in `projection`. */
  getExtentInProjection(projection: ProjectionLike): Extent | undefined {
    const ext = this.getExtent();
    const src = this.getProjection();
    const dst = getProjection(projection);
    if (!ext || !src || !dst || src.getCode() === dst.getCode()) {
      return ext;
    }
    return transformExtent(ext, src, dst);
  }

  /** True if the tile extent (given in `projection`) may contain data. */
  intersectsExtent(extent: Extent, projection: ProjectionLike): boolean {
    const e = this.getExtentInProjection(projection);
    return !e || intersects(e, extent);
  }

  /** Quad-tree grid used by the terrain for the given map projection. */
  getTileGrid(projection: ProjectionLike): TileGrid {
    if (this.tileGrid_) {
      return this.tileGrid_;
    }
    // deeper than the data (`getMaxZoom`): the terrain refines below it (by default down to max zoom + 2)
    return createXYZ({projection, tileSize: this.tileSize_, maxZoom: Math.max(this.getMaxZoom(projection) + 2, TERRAIN_GRID_MAX_ZOOM)});
  }

  /** Finest useful zoom level for `projection`. */
  getMaxZoom(projection: ProjectionLike): number {
    if (this.tileGrid_) {
      return this.tileGrid_.getMaxZoom();
    }
    return this.maxZoom_ ?? 18;
  }

  getNoDataValue(): number | undefined {
    return this.noDataValue_;
  }
  getElevationScale(): number {
    return this.elevationScale_;
  }
  getElevationOffset(): number {
    return this.elevationOffset_;
  }

  /**
   * Identifies the request behind a terrain tile: tiles with the same key are served by one request (e.g. from one
   * coarser data tile), so the terrain lets them join it instead of counting them against `maxConcurrentLoads`.
   * `undefined` (default): every tile is a request of its own.
   */
  getLoadKey(_tileCoord: number[], _projection: Projection, _gridSize: number): string | undefined {
    return undefined;
  }

  /**
   * Loads the elevation samples of a tile of the terrain quad-tree.
   * @param tileCoord `[z, x, y]` in {@link getTileGrid}
   * @param projection projection of the map (= projection of the tile grid)
   * @param gridSize number of vertices per side (e.g. 65)
   * @returns `null` if there is no data for the tile
   */
  abstract loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null>;

  /**
   * Resamples `raster` (own CRS, `rasterProjection`) onto the vertex grid of `tileExtent` (in `projection`).
   * Handles any CRS combination by transforming every vertex, bilinear interpolation and no-data fill.
   */
  protected sampleRaster(raster: ElevationRaster, rasterProjection: Projection, tileCoord: number[], tileExtent: Extent, projection: Projection, gridSize: number): ElevationTile {
    return sampleRasterToTile(raster, rasterProjection, tileCoord, tileExtent, projection, gridSize, {
      noData: this.noDataValue_,
      fillValue: this.fillValue_,
      scale: this.elevationScale_,
      offset: this.elevationOffset_,
    });
  }
}

export type SampleOptions = {noData?: number | null; fillValue?: number; scale?: number; offset?: number};

/** Bilinear resampling of a raster at one position (raster CRS); `NaN` if outside or void. */
export function sampleRasterAt(raster: ElevationRaster, x: number, y: number, noData?: number | null): number {
  const {width, height, extent, data} = raster;
  const cw = (extent[2] - extent[0]) / width;
  const ch = (extent[3] - extent[1]) / height;
  const eps = 1e-9;
  if (x < extent[0] - cw * eps || x > extent[2] + cw * eps || y < extent[1] - ch * eps || y > extent[3] + ch * eps) {
    return NaN;
  }
  let u = (x - extent[0]) / cw - 0.5;
  let v = (extent[3] - y) / ch - 0.5;
  u = Math.min(Math.max(u, 0), width - 1);
  v = Math.min(Math.max(v, 0), height - 1);
  const i0 = Math.floor(u);
  const j0 = Math.floor(v);
  const i1 = Math.min(i0 + 1, width - 1);
  const j1 = Math.min(j0 + 1, height - 1);
  const fu = u - i0;
  const fv = v - j0;
  const isVoid = (val: number) => !Number.isFinite(val) || (noData !== undefined && noData !== null && val === noData);
  const a = data[j0 * width + i0];
  const b = data[j0 * width + i1];
  const c = data[j1 * width + i0];
  const d = data[j1 * width + i1];
  const wa = (1 - fu) * (1 - fv);
  const wb = fu * (1 - fv);
  const wc = (1 - fu) * fv;
  const wd = fu * fv;
  let sum = 0;
  let wsum = 0;
  if (!isVoid(a)) {
    sum += a * wa;
    wsum += wa;
  }
  if (!isVoid(b)) {
    sum += b * wb;
    wsum += wb;
  }
  if (!isVoid(c)) {
    sum += c * wc;
    wsum += wc;
  }
  if (!isVoid(d)) {
    sum += d * wd;
    wsum += wd;
  }
  return wsum > 1e-9 ? sum / wsum : NaN;
}

export function sampleRasterToTile(
  raster: ElevationRaster,
  rasterProjection: Projection,
  tileCoord: number[],
  tileExtent: Extent,
  projection: Projection,
  gridSize: number,
  options: SampleOptions = {},
): ElevationTile {
  const n = gridSize;
  const dx = tileExtent[2] - tileExtent[0];
  const dy = tileExtent[3] - tileExtent[1];
  const coords = new Array<number>(n * n * 2);
  for (let j = 0; j < n; ++j) {
    const y = tileExtent[3] - (j / (n - 1)) * dy;
    for (let i = 0; i < n; ++i) {
      const k = (j * n + i) * 2;
      coords[k] = tileExtent[0] + (i / (n - 1)) * dx;
      coords[k + 1] = y;
    }
  }
  const same = rasterProjection.getCode() === projection.getCode();
  const src = same ? coords : getTransform(projection, rasterProjection)(coords, undefined, 2);
  const scale = options.scale ?? 1;
  const offset = options.offset ?? 0;
  const fill = options.fillValue ?? 0;
  const noData = options.noData !== undefined ? options.noData : raster.noData;
  const data = new Float32Array(n * n);
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < n * n; ++k) {
    let v = sampleRasterAt(raster, src[k * 2], src[k * 2 + 1], noData);
    v = Number.isNaN(v) ? fill : v * scale + offset;
    data[k] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return {tileCoord, extent: tileExtent, width: n, height: n, data, minElevation: min, maxElevation: max};
}

export {getIntersection, isEmpty};
