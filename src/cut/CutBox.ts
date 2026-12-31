import * as THREE from 'three';
import BaseObject from '../Object';
import type SpvMap from '../Map';
import {getUnitsPerMeter} from '../proj';

export type CutBoxOptions = {
  /** Centre `[x, y, height]`: view projection, metres above sea level. */
  center: number[];
  /** Edges `[x, y, z]` in metres: east-west, north-south and up-down. */
  size: number[];
  /** Radians clockwise from north (default 0). */
  heading?: number;
};

/** Smallest edge of a cut box in metres. */
export const MIN_CUT_SIZE = 0.5;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * A box cut out of everything the map draws in 3D (3D specific), see `Map#setCutBox`: terrain, 3D tiles, models, BIM
 * and vectors. Where it goes through solid objects and the ground, their cross-sections are drawn.
 * Emits `change:center`, `change:size` and `change:heading`.
 */
export default class CutBox extends BaseObject {
  constructor(options: CutBoxOptions) {
    super();
    this.set('center', options.center.slice(), true);
    this.set('size', clampSize(options.size), true);
    this.set('heading', options.heading ?? 0, true);
  }

  getCenter(): number[] {
    return (this.get('center') as number[]).slice();
  }

  setCenter(center: number[]): void {
    this.set('center', center.slice());
  }

  getSize(): number[] {
    return (this.get('size') as number[]).slice();
  }

  setSize(size: number[]): void {
    this.set('size', clampSize(size));
  }

  getHeading(): number {
    return this.get('heading');
  }

  setHeading(heading: number): void {
    this.set('heading', heading);
  }

  /** Half edges in the frame of the box: x east, y up, z south, in metres. */
  getHalfExtents(out = new THREE.Vector3()): THREE.Vector3 {
    const [x, y, z] = this.getSize();
    return out.set(x / 2, z / 2, y / 2);
  }

  /** From the frame of the box (metres from its centre) to the scene of the map. */
  getMatrix(map: SpvMap, out = new THREE.Matrix4()): THREE.Matrix4 {
    const center = this.getCenter();
    const unitScale = map.getUnitScale();
    const horizontal = getUnitsPerMeter(map.getView().getProjection(), center) * unitScale;
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, -this.getHeading());
    return out.compose(map.toScene(center), turn, new THREE.Vector3(horizontal, map.getVerticalScale() * unitScale, horizontal));
  }

  /** True if the scene position is inside the box, i.e. cut away. */
  contains(map: SpvMap, position: THREE.Vector3): boolean {
    const local = position.clone().applyMatrix4(this.getMatrix(map).invert());
    const half = this.getHalfExtents();
    return Math.abs(local.x) < half.x - 1e-6 && Math.abs(local.y) < half.y - 1e-6 && Math.abs(local.z) < half.z - 1e-6;
  }

  /** The distances along a scene ray (normalized direction) between which it is inside the box, or `null`. */
  intersectRay(map: SpvMap, ray: THREE.Ray): [number, number] | null {
    const inverse = this.getMatrix(map).invert();
    // not normalized, so that the parameter stays the distance in the scene
    const origin = ray.origin.clone().applyMatrix4(inverse);
    const direction = ray.origin.clone().add(ray.direction).applyMatrix4(inverse).sub(origin);
    const half = this.getHalfExtents();
    let enter = 0;
    let exit = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      const o = origin.getComponent(axis);
      const d = direction.getComponent(axis);
      const h = half.getComponent(axis);
      if (Math.abs(d) < 1e-12) {
        if (Math.abs(o) > h) return null;
        continue;
      }
      const a = (-h - o) / d;
      const b = (h - o) / d;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
    }
    return exit > enter ? [enter, exit] : null;
  }
}

function clampSize(size: number[]): number[] {
  return [0, 1, 2].map((i) => Math.max(MIN_CUT_SIZE, size[i] || 0));
}
