import type {Extent} from '../extent';
import {getIntersection, intersects} from '../extent';
import {get as getProjection, getTransform, transformExtent, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {createXYZ} from '../tilegrid';
import type TileGrid from '../tilegrid/TileGrid';
import DTMSource, {type DTMOptions, type ElevationRaster, type ElevationTile} from './DTM';

/** Small LRU cache (insertion ordered Map). */
export class LRUCache<V> {
  private map_ = new Map<string, V>();
  constructor(private maxSize_: number) {}
  get(key: string): V | undefined {
    const v = this.map_.get(key);
    if (v !== undefined) {
      this.map_.delete(key);
      this.map_.set(key, v);
    }
    return v;
  }
  set(key: string, value: V): void {
    this.map_.delete(key);
    this.map_.set(key, value);
    if (this.map_.size > this.maxSize_) {
      this.map_.delete(this.map_.keys().next().value as string);
    }
  }
  clear(): void {
    this.map_.clear();
  }
}

/** Lets one caller abort waiting for a promise that is shared with others. */
export function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, {once: true});
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/**
 * Extent (in the raster CRS) that is needed to sample the vertex grid of a tile: the tile extent plus one cell
 * margin, intersected with `dataExtent`. `null` if there is no overlap of positive area.
 */
export function tileExtentInRaster(tileExtent: Extent, projection: Projection, rasterProjection: Projection, gridSize: number, dataExtent?: Extent): Extent | null {
  const mx = (tileExtent[2] - tileExtent[0]) / Math.max(1, gridSize - 1);
  const my = (tileExtent[3] - tileExtent[1]) / Math.max(1, gridSize - 1);
  let e: Extent = [tileExtent[0] - mx, tileExtent[1] - my, tileExtent[2] + mx, tileExtent[3] + my];
  if (projection.getCode() !== rasterProjection.getCode()) {
    e = transformExtent(e, projection, rasterProjection, 8);
  }
  if (!e.every(Number.isFinite)) {
    return null;
  }
  if (dataExtent) {
    if (!intersects(e, dataExtent)) {
      return null;
    }
    e = getIntersection(e, dataExtent);
  }
  return e[2] > e[0] && e[3] > e[1] ? e : null;
}

/**
 * Finest useful zoom of the terrain grid for data with the given pixel size (raster CRS units): the zoom where the
 * vertex spacing of a tile (`tileSize / (gridSize - 1)` pixels) matches the native pixel size.
 */
export function getMaxZoomForPixelSize(
  grid: TileGrid,
  rasterProjection: Projection,
  projection: Projection,
  center: number[],
  pixelWidth: number,
  pixelHeight: number,
  gridSize = 65,
): number {
  let pixel = pixelWidth;
  try {
    const p = getTransform(rasterProjection, projection)([center[0], center[1], center[0] + pixelWidth, center[1], center[0], center[1] + pixelHeight], undefined, 2);
    const w = Math.hypot(p[2] - p[0], p[3] - p[1]);
    const h = Math.hypot(p[4] - p[0], p[5] - p[1]);
    pixel = Math.min(w, h);
  } catch {
    return grid.getMaxZoom();
  }
  if (!(pixel > 0) || !Number.isFinite(pixel)) {
    return grid.getMaxZoom();
  }
  const tileSize = grid.getTileSize(0)[0];
  return grid.getZForResolution((pixel * (gridSize - 1)) / tileSize, -1);
}

export type Options = DTMOptions & {
  /** Elevation data in its own CRS. */
  raster?: ElevationRaster;
  /** CRS of `raster` (required with `raster`). */
  projection?: ProjectionLike;
};

/**
 * In-memory DTM from an {@link ElevationRaster} (tests, demos, procedural terrain).
 * Also the base of sources that parse a whole raster up-front (e.g. ESRI ASCII grid).
 */
export default class DTMRaster extends DTMSource {
  protected raster_: ElevationRaster | null = null;
  protected readyPromise_: Promise<void> = Promise.resolve();
  protected error_: Error | null = null;
  private maxZoomCache_ = new Map<string, number>();

  constructor(options: Options = {}) {
    super(options);
    if (options.raster) {
      this.setRaster(options.raster, options.projection);
    }
  }

  /** Resolves when the data is available, rejects if loading failed. */
  ready(): Promise<void> {
    return this.readyPromise_;
  }

  getError(): Error | null {
    return this.error_;
  }

  getRaster(): ElevationRaster | null {
    return this.raster_;
  }

  protected setRaster(raster: ElevationRaster, projection: ProjectionLike): void {
    const p = getProjection(projection);
    if (!p) {
      throw new Error('DTMRaster: a known `projection` is required');
    }
    this.raster_ = raster;
    this.setProjection(p);
    this.extent_ = this.extent_ ?? raster.extent;
    this.maxZoomCache_.clear();
    this.setState('ready');
  }

  protected setFailed(error: unknown): void {
    this.error_ = error instanceof Error ? error : new Error(String(error));
    this.setState('error');
  }

  override getMaxZoom(projection: ProjectionLike): number {
    if (this.maxZoom_ !== undefined) {
      return this.maxZoom_;
    }
    const proj = getProjection(projection);
    const raster = this.raster_;
    const rasterProj = this.getProjection();
    if (!raster || !proj || !rasterProj) {
      return super.getMaxZoom(projection);
    }
    let z = this.maxZoomCache_.get(proj.getCode());
    if (z === undefined) {
      const grid = this.tileGrid_ ?? createXYZ({projection: proj, tileSize: this.tileSize_});
      const [x0, y0, x1, y1] = raster.extent;
      z = getMaxZoomForPixelSize(grid, rasterProj, proj, [(x0 + x1) / 2, (y0 + y1) / 2], (x1 - x0) / raster.width, (y1 - y0) / raster.height);
      this.maxZoomCache_.set(proj.getCode(), z);
    }
    return z;
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    await abortable(this.readyPromise_, signal);
    signal?.throwIfAborted();
    const raster = this.raster_;
    const rasterProj = this.getProjection();
    if (!raster || !rasterProj) {
      return null;
    }
    const tileExtent = this.getTileGrid(projection).getTileCoordExtent(tileCoord);
    if (!tileExtentInRaster(tileExtent, projection, rasterProj, gridSize, raster.extent)) {
      return null;
    }
    return this.sampleRaster(raster, rasterProj, tileCoord, tileExtent, projection, gridSize);
  }
}
