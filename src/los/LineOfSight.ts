import BaseObject from '../Object';
import type SpvMap from '../Map';
import type {ColorLike} from '../style/Style';

export type LineOfSightOptions = {
  /** `[x, y]` below the eye, view projection. */
  position: number[];
  /** Height of the eye above what it stands on, in metres (default 1.7). */
  height?: number;
  /**
   * Elevation (m above sea level) of the surface the eye stands on, for example a roof or the floor of a building.
   * `null` (default): the terrain.
   */
  base?: number | null;
  /** How far the eye is analysed, in metres in every direction (default 500, at most `maxRange`). */
  range?: number;
  /** Longest `range` which can be set, in metres (default {@link DEFAULT_MAX_RANGE}). */
  maxRange?: number;
  /** Tint of what the eye sees: CSS colour or `[r, g, b, a]`, the alpha is the opacity of the tint. */
  color?: ColorLike;
  /** Tint of what it does not see within the range (default `null`: none). */
  hiddenColor?: ColorLike | null;
  /** Pixels per side of the six depth maps seen from the eye: larger is sharper far away (default 1024). */
  resolution?: number;
};

export const DEFAULT_VISIBLE_COLOR = 'rgba(0, 230, 90, 0.45)';
/** Lowest eye height in metres: an eye in a surface sees nothing of it. */
export const MIN_EYE_HEIGHT = 0.1;
export const MIN_RANGE = 1;
/**
 * Longest range of an eye which is not given another one (metres). The cost grows with the range: what lies within it is
 * loaded and, while the eye moves, drawn six more times per frame.
 */
export const DEFAULT_MAX_RANGE = 100000;

/**
 * An eye on the map and what it sees (3D specific), see `Map#setLineOfSight`: every surface within `range` which the eye
 * has a free line of sight to is tinted with `color`, whatever it belongs to (terrain, 3D tiles, models, BIM, vectors).
 * Emits `change:position`, `change:height`, `change:base`, `change:range`, `change:color` and `change:hiddenColor`.
 */
export default class LineOfSight extends BaseObject {
  private resolution_: number;
  private maxRange_: number;

  constructor(options: LineOfSightOptions) {
    super();
    this.set('position', options.position.slice(0, 2), true);
    this.set('height', Math.max(MIN_EYE_HEIGHT, options.height ?? 1.7), true);
    this.set('base', options.base ?? null, true);
    this.maxRange_ = Math.max(MIN_RANGE, options.maxRange ?? DEFAULT_MAX_RANGE);
    this.set('range', this.limit_(options.range ?? 500), true);
    this.set('color', options.color ?? DEFAULT_VISIBLE_COLOR, true);
    this.set('hiddenColor', options.hiddenColor ?? null, true);
    this.resolution_ = options.resolution ?? 1024;
  }

  getPosition(): number[] {
    return (this.get('position') as number[]).slice();
  }

  /** Moves the eye to `[x, y]`: onto the terrain, or onto a surface at `base` metres above sea level. */
  setPosition(position: number[], base: number | null = null): void {
    this.set('base', base);
    this.set('position', position.slice(0, 2));
  }

  getHeight(): number {
    return this.get('height');
  }

  setHeight(height: number): void {
    this.set('height', Math.max(MIN_EYE_HEIGHT, height));
  }

  getBase(): number | null {
    return this.get('base');
  }

  getRange(): number {
    return this.get('range');
  }

  /** Sets how far the eye is analysed (metres), at most {@link getMaxRange}. */
  setRange(range: number): void {
    this.set('range', this.limit_(range));
  }

  getMaxRange(): number {
    return this.maxRange_;
  }

  private limit_(range: number): number {
    return Math.min(this.maxRange_, Math.max(MIN_RANGE, range));
  }

  getColor(): ColorLike {
    return this.get('color');
  }

  setColor(color: ColorLike): void {
    this.set('color', color);
  }

  getHiddenColor(): ColorLike | null {
    return this.get('hiddenColor');
  }

  setHiddenColor(color: ColorLike | null): void {
    this.set('hiddenColor', color);
  }

  getResolution(): number {
    return this.resolution_;
  }

  /**
   * Elevation (m) of what the eye stands on: `base`, else the terrain as it is drawn (so that the eye is never below the
   * drawn ground while finer elevations are still loading).
   */
  getSurfaceElevation(map: SpvMap): number {
    const base = this.getBase();
    if (base !== null) return base;
    const [x, y] = this.getPosition();
    return map.getTerrain()?.getDrawnHeight(x, y) ?? map.getElevation([x, y]) ?? map.getView().getCenterElevation();
  }

  /** `[x, y, elevation]` of the eye: view projection, metres above sea level. */
  getEyePosition(map: SpvMap): number[] {
    const [x, y] = this.getPosition();
    return [x, y, this.getSurfaceElevation(map) + this.getHeight()];
  }
}
