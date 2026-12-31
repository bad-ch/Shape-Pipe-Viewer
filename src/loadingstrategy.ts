import type {Extent} from './extent';
import type TileGrid from './tilegrid/TileGrid';

export type LoadingStrategy = (extent: Extent, resolution: number, projection?: any) => Extent[];

export function all(extent: Extent): Extent[] {
  return [[-Infinity, -Infinity, Infinity, Infinity]];
}

export function bbox(extent: Extent): Extent[] {
  return [extent];
}

/** Loads whole tiles of `tileGrid` that cover the requested extent. */
export function tile(tileGrid: TileGrid): LoadingStrategy {
  return (extent, resolution) => {
    const z = tileGrid.getZForResolution(resolution);
    const tileRange = tileGrid.getTileRangeForExtentAndZ(extent, z);
    const extents: Extent[] = [];
    for (let x = tileRange.minX; x <= tileRange.maxX; ++x) {
      for (let y = tileRange.minY; y <= tileRange.maxY; ++y) {
        extents.push(tileGrid.getTileCoordExtent([z, x, y]));
      }
    }
    return extents;
  };
}
