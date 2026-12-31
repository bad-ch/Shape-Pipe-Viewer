import type {Coordinate, Extent, Size} from '../extent';
import {getHeight, getWidth} from '../extent';
import {clamp} from '../math';
import {toSize} from '../size';
import TileRange, {createOrUpdate as createOrUpdateTileRange} from '../TileRange';

export type TileCoord = number[];

export type Options = {
  extent?: Extent;
  minZoom?: number;
  origin?: Coordinate;
  origins?: Coordinate[];
  resolutions: number[];
  sizes?: Size[];
  tileSize?: number | Size;
  tileSizes?: Array<number | Size>;
};

const tmpTileCoord: TileCoord = [0, 0, 0];

/** `spv/tilegrid/TileGrid` (tile y grows to the south from the top-left origin). */
export default class TileGrid {
  protected minZoom: number;
  protected resolutions_: number[];
  protected zoomFactor_: number | undefined;
  protected origin_: Coordinate | null;
  protected origins_: Coordinate[] | null;
  protected tileSizes_: Size[] | null;
  protected tileSize_: Size | null;
  protected extent_: Extent | null;
  protected fullTileRanges_: TileRange[] | null;
  protected sizes_: Size[] | null;

  constructor(options: Options) {
    this.minZoom = options.minZoom !== undefined ? options.minZoom : 0;
    this.resolutions_ = options.resolutions;
    this.zoomFactor_ = undefined;
    const res = this.resolutions_;
    if (res.length > 1) {
      const f = res[0] / res[1];
      this.zoomFactor_ = res.every((r, i) => i === 0 || Math.abs(res[i - 1] / r - f) < 1e-9) ? f : undefined;
    }
    this.origins_ = null;
    this.origin_ = null;
    if (options.origins !== undefined) {
      this.origins_ = options.origins;
    } else if (options.origin !== undefined) {
      this.origin_ = options.origin;
    }
    this.extent_ = options.extent !== undefined ? options.extent : null;
    this.sizes_ = options.sizes !== undefined ? options.sizes : null;
    this.tileSizes_ = null;
    this.tileSize_ = null;
    if (options.tileSizes !== undefined) {
      this.tileSizes_ = options.tileSizes.map((s) => toSize(s));
    } else {
      this.tileSize_ = toSize(options.tileSize !== undefined ? options.tileSize : 256);
    }
    if (!this.origin_ && !this.origins_ && this.extent_) {
      this.origin_ = [this.extent_[0], this.extent_[3]];
    }
    this.fullTileRanges_ = null;
    if (this.sizes_) {
      this.fullTileRanges_ = this.sizes_.map((size, z) => new TileRange(Math.min(0, size[0]), Math.max(size[0] - 1, -1), Math.min(0, size[1]), Math.max(size[1] - 1, -1)));
    } else if (this.extent_) {
      this.calculateTileRanges_(this.extent_);
    }
  }

  forEachTileCoord(extent: Extent, zoom: number, callback: (c: TileCoord) => void): void {
    const tileRange = this.getTileRangeForExtentAndZ(extent, zoom);
    for (let i = tileRange.minX, ii = tileRange.maxX; i <= ii; ++i) {
      for (let j = tileRange.minY, jj = tileRange.maxY; j <= jj; ++j) {
        callback([zoom, i, j]);
      }
    }
  }

  getMaxZoom(): number {
    return this.resolutions_.length - 1;
  }
  getMinZoom(): number {
    return this.minZoom;
  }
  getOrigin(z: number): Coordinate {
    if (this.origin_) return this.origin_;
    return this.origins_![z];
  }
  getResolution(z: number): number {
    return this.resolutions_[z];
  }
  getResolutions(): number[] {
    return this.resolutions_;
  }
  getExtent(): Extent | null {
    return this.extent_;
  }

  getTileCoordChildTileRange(tileCoord: TileCoord, dest?: TileRange): TileRange | null {
    if (tileCoord[0] < this.maxZoomIndex_()) {
      if (this.zoomFactor_ === 2) {
        const minX = tileCoord[1] * 2;
        const minY = tileCoord[2] * 2;
        return createOrUpdateTileRange(minX, minX + 1, minY, minY + 1, dest);
      }
      const tileCoordExtent = this.getTileCoordExtent(tileCoord);
      return this.getTileRangeForExtentAndZ(tileCoordExtent, tileCoord[0] + 1, dest);
    }
    return null;
  }

  private maxZoomIndex_(): number {
    return this.resolutions_.length - 1;
  }

  getFullTileRange(z: number): TileRange | null {
    if (!this.fullTileRanges_) {
      return this.extent_ ? this.getTileRangeForExtentAndZ(this.extent_, z) : null;
    }
    return this.fullTileRanges_[z];
  }

  getZForResolution(resolution: number, direction: number | ((v: number, t: number, a: number) => number) = 0): number {
    const z = linearFindNearest(this.resolutions_, resolution, direction);
    return clamp(z, this.minZoom, this.maxZoomIndex_());
  }

  getTileCoordExtent(tileCoord: TileCoord, tempExtent?: Extent): Extent {
    const origin = this.getOrigin(tileCoord[0]);
    const resolution = this.getResolution(tileCoord[0]);
    const tileSize = this.getTileSize(tileCoord[0]);
    const minX = origin[0] + tileCoord[1] * tileSize[0] * resolution;
    const maxY = origin[1] - tileCoord[2] * tileSize[1] * resolution;
    const maxX = minX + tileSize[0] * resolution;
    const minY = maxY - tileSize[1] * resolution;
    const e = tempExtent ?? [0, 0, 0, 0];
    e[0] = minX;
    e[1] = minY;
    e[2] = maxX;
    e[3] = maxY;
    return e;
  }

  getTileCoordCenter(tileCoord: TileCoord): Coordinate {
    const e = this.getTileCoordExtent(tileCoord);
    return [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2];
  }

  getTileCoordForCoordAndZ(coordinate: Coordinate, z: number, dest?: TileCoord): TileCoord {
    const [x, y] = this.getTileCoordXYForCoordAndResolution(coordinate, this.getResolution(z), z);
    const out = dest ?? [0, 0, 0];
    out[0] = z;
    out[1] = x;
    out[2] = y;
    return out;
  }

  private getTileCoordXYForCoordAndResolution(coordinate: Coordinate, resolution: number, z: number): [number, number] {
    const origin = this.getOrigin(z);
    const tileSize = this.getTileSize(z);
    const adjustX = 0;
    const xFromOrigin = Math.floor((coordinate[0] - origin[0]) / resolution + adjustX);
    const yFromOrigin = Math.floor((origin[1] - coordinate[1]) / resolution);
    return [Math.floor(xFromOrigin / tileSize[0]), Math.floor(yFromOrigin / tileSize[1])];
  }

  getTileRangeForExtentAndZ(extent: Extent, z: number, dest?: TileRange): TileRange {
    const origin = this.getOrigin(z);
    const resolution = this.getResolution(z);
    const tileSize = this.getTileSize(z);
    const tw = tileSize[0] * resolution;
    const th = tileSize[1] * resolution;
    // small epsilon prevents neighbours being included for extents that exactly touch tile borders
    const eps = 1e-9;
    const minX = Math.floor((extent[0] - origin[0]) / tw + eps);
    const maxX = Math.ceil((extent[2] - origin[0]) / tw - eps) - 1;
    const minY = Math.floor((origin[1] - extent[3]) / th + eps);
    const maxY = Math.ceil((origin[1] - extent[1]) / th - eps) - 1;
    return createOrUpdateTileRange(minX, Math.max(maxX, minX), minY, Math.max(maxY, minY), dest);
  }

  getTileSize(z: number): Size {
    if (this.tileSize_) return this.tileSize_;
    return this.tileSizes_![z];
  }

  getTileRangeExtent(z: number, tileRange: TileRange, dest?: Extent): Extent {
    const origin = this.getOrigin(z);
    const resolution = this.getResolution(z);
    const tileSize = this.getTileSize(z);
    const minX = origin[0] + tileRange.minX * tileSize[0] * resolution;
    const maxX = origin[0] + (tileRange.maxX + 1) * tileSize[0] * resolution;
    const maxY = origin[1] - tileRange.minY * tileSize[1] * resolution;
    const minY = origin[1] - (tileRange.maxY + 1) * tileSize[1] * resolution;
    const e = dest ?? [0, 0, 0, 0];
    e[0] = minX;
    e[1] = minY;
    e[2] = maxX;
    e[3] = maxY;
    return e;
  }

  getGutterForProjection(): number {
    return 0;
  }

  getTileCoordResolution(tileCoord: TileCoord): number {
    return this.resolutions_[tileCoord[0]];
  }

  getFullTileRangeExtent(z: number): Extent | null {
    const r = this.getFullTileRange(z);
    return r ? this.getTileRangeExtent(z, r) : null;
  }

  private calculateTileRanges_(extent: Extent): void {
    const length = this.resolutions_.length;
    const fullTileRanges: TileRange[] = new Array(length);
    for (let z = this.minZoom; z < length; ++z) {
      fullTileRanges[z] = this.getTileRangeForExtentAndZ(extent, z);
    }
    this.fullTileRanges_ = fullTileRanges;
  }
}

export function linearFindNearest(arr: number[], target: number, direction: number | ((v: number, t: number, a: number) => number)): number {
  const n = arr.length;
  if (arr[0] <= target) return 0;
  if (target <= arr[n - 1]) return n - 1;
  for (let i = 1; i < n; ++i) {
    if (arr[i] === target) return i;
    if (arr[i] < target) {
      if (typeof direction === 'function') {
        return direction(target, arr[i - 1], arr[i]) > 0 ? i - 1 : i;
      }
      if (direction > 0) return i - 1;
      if (direction < 0) return i;
      return arr[i - 1] - target < target - arr[i] ? i - 1 : i;
    }
  }
  return n - 1;
}

export {getWidth, getHeight};
