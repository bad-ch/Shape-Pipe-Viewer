import * as THREE from 'three';
import BaseObject from '../Object';
import {collectTriangles, createFootprint, outlineFootprint, sampleFootprint, type Footprint} from './footprint';

/**
 * How an object pushes the terrain away. In both cases the shape of the hole follows the geometry of the object.
 * - `'pit'`: all ground above the lowest surface of the object is removed: the object is visible from above, like a
 *   swimming pool, a basement or a foundation.
 * - `'tunnel'`: only ground inside the object (between its lowest and highest surface) is removed: the ground above
 *   stays, holes appear only where the object breaks through the surface, like the portals of a tunnel or a pipe.
 */
export type ExcavationMode = 'pit' | 'tunnel';

export type ExcavationOptions = {
  /**
   * Any three.js object. Its local Y axis must stay vertical: move, turn (about Y) and scale it freely; tilted or
   * animated parts belong into child objects (call {@link Excavation#update} when they change).
   * Children with `userData.excavate = false` do not dig.
   */
  object: THREE.Object3D;
  /** Default `'pit'`. */
  mode?: ExcavationMode;
  /** Pit mode: draw earth walls from the object up to the ground (default true). */
  walls?: boolean;
  /** Colour of the walls. */
  wallColor?: THREE.ColorRepresentation;
  /** Nodes per side of the footprint grid, i.e. the precision of the hole (default 512). */
  resolution?: number;
};

/** Tolerance (object units) for surfaces that coincide with the ground. */
export const EXCAVATION_EPSILON = 0.01;

/**
 * A hole in the terrain in the shape of a three.js object (3D specific), see `TerrainLayer#addExcavation`.
 * Moving, turning and scaling the object costs nothing; the footprint is only computed again after {@link update}.
 */
export default class Excavation extends BaseObject {
  private static count_ = 0;
  /** Unique per instance. */
  readonly id = ++Excavation.count_;
  private object_: THREE.Object3D;
  private mode_: ExcavationMode;
  private walls_: boolean;
  private wallColor_: THREE.ColorRepresentation;
  private resolution_: number;
  private footprint_: Footprint | null | undefined;
  private outline_: number[][][] | null = null;
  private version_ = 0;
  private inverse_ = new THREE.Matrix4();
  private point_ = new THREE.Vector3();

  constructor(options: ExcavationOptions) {
    super();
    this.object_ = options.object;
    this.mode_ = options.mode ?? 'pit';
    this.walls_ = options.walls !== false;
    this.wallColor_ = options.wallColor ?? 0x8a6a4a;
    this.resolution_ = options.resolution ?? 512;
  }

  getObject(): THREE.Object3D {
    return this.object_;
  }
  getMode(): ExcavationMode {
    return this.mode_;
  }
  setMode(mode: ExcavationMode): void {
    this.mode_ = mode;
    this.changed();
  }
  getWalls(): boolean {
    return this.walls_;
  }
  setWalls(walls: boolean): void {
    this.walls_ = walls;
    this.changed();
  }
  getWallColor(): THREE.ColorRepresentation {
    return this.wallColor_;
  }

  /** Call after the geometry or the children of the object changed. */
  update(): void {
    this.footprint_ = undefined;
    this.outline_ = null;
    this.version_++;
    this.changed();
  }

  /** Changes whenever the footprint does. */
  getVersion(): number {
    return this.version_;
  }

  getFootprint(): Footprint | null {
    if (this.footprint_ === undefined) {
      this.footprint_ = createFootprint(collectTriangles(this.object_), this.resolution_);
    }
    return this.footprint_;
  }

  /** Borders of the footprint as closed polylines of `[x, z]` in object coordinates. */
  getOutline(): number[][][] {
    const footprint = this.getFootprint();
    return (this.outline_ ??= footprint ? outlineFootprint(footprint) : []);
  }

  /** False if the object (or one of its parents) is invisible. */
  isActive(): boolean {
    for (let o: THREE.Object3D | null = this.object_; o; o = o.parent) {
      if (!o.visible) return false;
    }
    return true;
  }

  /**
   * For many queries at once: the heights (scene units) removed from the ground at a scene point `(x, z)`, `[low, high]`
   * or `null`. `null` as a whole while nothing is removed at all. Valid until the object moves.
   */
  createColumnSampler(): ((x: number, z: number) => [number, number] | null) | null {
    const footprint = this.isActive() ? this.getFootprint() : null;
    if (!footprint) return null;
    this.object_.updateWorldMatrix(true, false);
    const world = this.object_.matrixWorld.clone();
    const inverse = world.clone().invert();
    const pit = this.mode_ === 'pit';
    const p = new THREE.Vector3();
    return (x, z) => {
      p.set(x, 0, z).applyMatrix4(inverse);
      const column = sampleFootprint(footprint, p.x, p.z);
      if (!column) return null;
      const {x: px, z: pz} = p;
      const low = p.set(px, column[0], pz).applyMatrix4(world).y;
      return [low, pit ? Infinity : p.set(px, column[1], pz).applyMatrix4(world).y];
    };
  }

  /** True if the ground at this scene position is removed. */
  contains(position: THREE.Vector3): boolean {
    const footprint = this.isActive() ? this.getFootprint() : null;
    if (!footprint) return false;
    this.object_.updateWorldMatrix(true, false);
    const p = this.point_.copy(position).applyMatrix4(this.inverse_.copy(this.object_.matrixWorld).invert());
    const column = sampleFootprint(footprint, p.x, p.z);
    if (!column || p.y <= column[0] - EXCAVATION_EPSILON) return false;
    return this.mode_ === 'pit' || p.y < column[1] + EXCAVATION_EPSILON;
  }
}
