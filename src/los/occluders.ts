import type * as THREE from 'three';
import {isPointSprites} from '../render/pointSprites';

/*
 * What is in the way of a line of sight: the surfaces of all data, whatever layer they come from. Not in the way are
 * symbols (lines, icons), what one can see through, and objects marked with `userData.lineOfSight = false` (with their
 * children).
 */

/** Lines and icons show data, they are no matter. The squares of point clouds are. */
export function isSymbol(object: THREE.Object3D): boolean {
  const o = object as THREE.Object3D & {isLine?: boolean; isLine2?: boolean; isLineSegments2?: boolean; isSprite?: boolean};
  if (o.isLine || o.isLine2 || o.isLineSegments2) return true;
  return !!o.isSprite && !(isPointSprites(object) && !!(object.parent as THREE.Points | null)?.isPoints);
}

/** True for materials which do not block the view, such as glass. Dimming a layer does not make its parts see-through. */
export function isSeeThrough(material: THREE.Material): boolean {
  if (material.opacity === 0) return true;
  // alpha tested textures (fences, leaves) are opaque where they are drawn
  if (material.alphaTest > 0) return false;
  // what the data says, not how strongly its layer is dimmed at the moment
  const data = material.userData;
  if (data.spvOpacity !== undefined) return !!data.spvTransparent || data.spvOpacity < 1;
  if (data.opacity !== undefined) return !!data.transparent || data.opacity < 1;
  return material.transparent && material.opacity < 1;
}

/** True if the object and all of its parents are visible and part of the analysis. */
export function isShown(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (!o.visible || o.userData.lineOfSight === false) return false;
  }
  return true;
}
