import type {Extent, Size} from './extent';
import {getHeight, getWidth} from './extent';
import {get as getProjection, type ProjectionLike} from './proj';
import TileGrid from './tilegrid/TileGrid';
import type Projection from './proj/Projection';

export const DEFAULT_MAX_ZOOM = 42;
export const DEFAULT_TILE_SIZE = 256;

export type XYZOptions = {
  extent?: Extent;
  maxResolution?: number;
  maxZoom?: number;
  minZoom?: number;
  tileSize?: number | Size;
  gutter?: number;
};

export function createXYZ(options: XYZOptions & {projection?: ProjectionLike} = {}): TileGrid {
  const xyzOptions = {...options};
  const projection = getProjection(xyzOptions.projection ?? 'EPSG:3857')!;
  const extent = xyzOptions.extent || extentFromProjection(projection)!;
  const resolutions = resolutionsFromExtent(extent, xyzOptions.maxZoom, xyzOptions.tileSize, xyzOptions.maxResolution);
  return new TileGrid({
    extent,
    minZoom: xyzOptions.minZoom,
    resolutions,
    tileSize: xyzOptions.tileSize,
  });
}

export function resolutionsFromExtent(extent: Extent, maxZoom: number = DEFAULT_MAX_ZOOM, tileSize: number | Size = DEFAULT_TILE_SIZE, maxResolution?: number): number[] {
  const height = getHeight(extent);
  const width = getWidth(extent);
  const ts = Array.isArray(tileSize) ? tileSize : [tileSize, tileSize];
  const maxRes = maxResolution !== undefined && maxResolution > 0 ? maxResolution : Math.max(width / ts[0], height / ts[1]);
  const length = maxZoom + 1;
  const resolutions = new Array(length);
  for (let z = 0; z < length; ++z) {
    resolutions[z] = maxRes / Math.pow(2, z);
  }
  return resolutions;
}

export function createForExtent(extent: Extent, maxZoom?: number, tileSize?: number | Size): TileGrid {
  const resolutions = resolutionsFromExtent(extent, maxZoom, tileSize);
  return new TileGrid({extent, resolutions, tileSize});
}

export function createForProjection(projection: ProjectionLike, maxZoom?: number, tileSize?: number | Size): TileGrid {
  const extent = extentFromProjection(projection)!;
  return createForExtent(extent, maxZoom, tileSize);
}

export function getForProjection(projection: ProjectionLike): TileGrid {
  return createForProjection(projection);
}

export function extentFromProjection(projection: ProjectionLike): Extent | null {
  const p = getProjection(projection) as Projection | null;
  let extent = p?.getExtent() ?? null;
  if (!extent) {
    const half = (180 * 111319.4907932736) / (p?.getMetersPerUnit() ?? 1);
    extent = [-half, -half, half, half];
  }
  return extent;
}

export function wrapX(tileCoord: number[], projection: ProjectionLike): number[] {
  const p = getProjection(projection)!;
  if (p.canWrapX()) {
    const n = 1 << tileCoord[0];
    return [tileCoord[0], ((tileCoord[1] % n) + n) % n, tileCoord[2]];
  }
  return tileCoord;
}

export {TileGrid};
export default {createXYZ, createForExtent, createForProjection, getForProjection, extentFromProjection};
