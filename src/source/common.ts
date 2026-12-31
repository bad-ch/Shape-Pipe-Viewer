import {getIntersection, isEmpty, type Extent} from '../extent';
import type Projection from '../proj/Projection';

/**
 * Restricts `extent` to the extent of `projection` (e.g. ±180/±90 for EPSG:4326, ±20037508 for EPSG:3857).
 * Returns `extent` itself when the projection has no extent or the intersection would be empty.
 */
export function clampExtentToProjection(extent: Extent, projection: Projection | null | undefined): Extent {
  const limit = projection?.getExtent();
  if (!limit) return extent;
  const clamped = getIntersection(extent, limit);
  return isEmpty(clamped) ? extent : clamped;
}
