import BaseObject from './Object';
import type {Coordinate, Extent, Size} from './extent';
import {getCenter, getHeight, getWidth, isEmpty} from './extent';
import {inAndOut} from './easing';
import {clamp, modulo, normalizeAngle} from './math';
import {get as getProjection, getUnitsPerMeter, type ProjectionLike} from './proj';
import type Projection from './proj/Projection';
import type {ViewState} from './render/FrameState';
import type Geometry from './geom/Geometry';

const DEFAULT_FOV = 45;
const DEFAULT_MAX_TILT = (80 * Math.PI) / 180;
const DEFAULT_TILE_SIZE = 256;

export type ViewOptions = {
  center?: Coordinate;
  constrainRotation?: boolean | number;
  enableRotation?: boolean;
  extent?: Extent;
  constrainOnlyCenter?: boolean;
  smoothExtentConstraint?: boolean;
  maxResolution?: number;
  minResolution?: number;
  maxZoom?: number;
  minZoom?: number;
  multiWorld?: boolean;
  constrainResolution?: boolean;
  smoothResolutionConstraint?: boolean;
  showFullExtent?: boolean;
  projection?: ProjectionLike;
  resolution?: number;
  resolutions?: number[];
  rotation?: number;
  zoom?: number;
  zoomFactor?: number;
  padding?: number[];
  /** 3D: tilt of the camera in radians (0 = looking straight down). */
  tilt?: number;
  /** 3D: maximum tilt in radians (default 80°). */
  maxTilt?: number;
  /** 3D: elevation (m) of the point the camera orbits around. */
  centerElevation?: number;
  /** 3D: vertical field of view in degrees (default 45). */
  fov?: number;
  /** 3D: let the map keep `centerElevation` on the terrain surface (default true). */
  autoElevation?: boolean;
};

export type AnimationOptions = {
  center?: Coordinate;
  zoom?: number;
  resolution?: number;
  rotation?: number;
  tilt?: number;
  centerElevation?: number;
  anchor?: Coordinate;
  duration?: number;
  easing?: (t: number) => number;
};

export type FitOptions = {
  size?: Size;
  padding?: number[];
  nearest?: boolean;
  minResolution?: number;
  maxZoom?: number;
  duration?: number;
  easing?: (t: number) => number;
  callback?: (complete: boolean) => void;
};

export type CameraOptions = {
  /** `[x, y, height]` in the view projection, height in metres. */
  position?: number[];
  /** `[x, y, height]` point to look at. */
  target?: number[];
  heading?: number;
  tilt?: number;
  fov?: number;
  duration?: number;
  easing?: (t: number) => number;
  callback?: (complete: boolean) => void;
};

export type CameraState = {
  /** `[east, north, up]`, up = elevation·verticalScale (projection units). */
  position: [number, number, number];
  target: [number, number, number];
  /** unit vectors in (east, north, up) */
  forward: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  distance: number;
  heading: number;
  tilt: number;
  fov: number;
};

type Animation = {
  sourceCenter?: Coordinate;
  targetCenter?: Coordinate;
  sourceResolution?: number;
  targetResolution?: number;
  sourceRotation?: number;
  targetRotation?: number;
  sourceTilt?: number;
  targetTilt?: number;
  sourceElevation?: number;
  targetElevation?: number;
  anchor?: Coordinate;
  start: number;
  duration: number;
  easing: (t: number) => number;
  callback?: (complete: boolean) => void;
  complete: boolean;
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * `spv/View` for a 3D map. The camera is an *orbit* camera around the target `(center, centerElevation)`:
 * `resolution` is the number of map units per pixel at the target (nadir), `rotation` rotates the map clockwise
 * (heading = -rotation) and `tilt` leans the camera (0 = top down).
 */
export default class View extends BaseObject {
  private projection_: Projection;
  private options_: ViewOptions;
  private viewportSize_: Size = [100, 100];
  private minResolution_: number;
  private maxResolution_: number;
  private minZoom_: number;
  private zoomFactor_: number;
  private resolutions_: number[] | undefined;
  private constrainResolution_: boolean;
  private enableRotation_: boolean;
  private constrainRotation_: boolean | number;
  private extent_: Extent | undefined;
  private maxTilt_: number;
  private topDown_ = false;
  private fov_: number;
  private autoElevation_: boolean;
  private verticalScale_ = 1;
  private hints_ = [0, 0];
  private animations_: Animation[] = [];
  private updateAnimationKey_: boolean = false;
  private padding_: number[] | undefined;

  constructor(options: ViewOptions = {}) {
    super();
    this.options_ = options;
    this.projection_ = getProjection(options.projection ?? 'EPSG:3857')!;
    this.extent_ = options.extent;
    this.zoomFactor_ = options.zoomFactor ?? 2;
    this.enableRotation_ = options.enableRotation !== false;
    this.constrainRotation_ = options.constrainRotation ?? true;
    this.constrainResolution_ = !!options.constrainResolution;
    this.maxTilt_ = options.maxTilt ?? DEFAULT_MAX_TILT;
    this.fov_ = ((options.fov ?? DEFAULT_FOV) * Math.PI) / 180;
    this.autoElevation_ = options.autoElevation !== false;
    this.padding_ = options.padding;
    this.resolutions_ = options.resolutions;

    const projExtent = this.projection_.getExtent();
    const defaultMax = projExtent ? Math.max(getWidth(projExtent), getHeight(projExtent)) / DEFAULT_TILE_SIZE : (360 * 111319.4907932736) / (this.projection_.getMetersPerUnit() ?? 1) / DEFAULT_TILE_SIZE;
    if (this.resolutions_?.length) {
      this.maxResolution_ = this.resolutions_[0];
      this.minResolution_ = this.resolutions_[this.resolutions_.length - 1];
      this.minZoom_ = 0;
    } else {
      this.minZoom_ = options.minZoom ?? 0;
      const maxZoom = options.maxZoom ?? 28;
      this.maxResolution_ = options.maxResolution ?? defaultMax / Math.pow(this.zoomFactor_, this.minZoom_);
      if (options.maxResolution === undefined && options.minZoom !== undefined) {
        this.maxResolution_ = defaultMax / Math.pow(this.zoomFactor_, this.minZoom_);
      }
      this.minResolution_ = options.minResolution ?? defaultMax / Math.pow(this.zoomFactor_, maxZoom);
    }

    const props: Record<string, any> = {
      center: options.center,
      rotation: options.rotation ?? 0,
      tilt: options.tilt ?? 0,
      centerElevation: options.centerElevation ?? 0,
    };
    this.setProperties(props, true);
    let resolution = options.resolution;
    if (resolution === undefined && options.zoom !== undefined) {
      resolution = this.getResolutionForZoom(options.zoom);
    }
    this.set('resolution', resolution, true);
    if (resolution === undefined && options.center) {
      this.set('resolution', this.maxResolution_, true);
    }
    // apply constraints
    const c = this.get('center');
    if (c) this.set('center', this.getConstrainedCenter(c), true);
    if (this.get('resolution') !== undefined) this.set('resolution', this.getConstrainedResolution(this.get('resolution')), true);
    this.set('rotation', this.getConstrainedRotation(this.get('rotation')), true);
    this.set('tilt', clamp(this.get('tilt'), 0, this.maxTilt_), true);
  }

  // ---- state -----------------------------------------------------------------------------------------------
  getProjection(): Projection {
    return this.projection_;
  }
  getCenter(): Coordinate | undefined {
    return this.get('center');
  }
  getResolution(): number | undefined {
    return this.get('resolution');
  }
  getRotation(): number {
    return this.get('rotation');
  }
  getTilt(): number {
    return this.get('tilt');
  }
  getCenterElevation(): number {
    return this.get('centerElevation');
  }
  getFov(): number {
    return this.fov_;
  }
  getMaxTilt(): number {
    return this.topDown_ ? 0 : this.maxTilt_;
  }
  /** 3D: whether the camera is locked to look straight down (see {@link setTopDown}). */
  isTopDown(): boolean {
    return this.topDown_;
  }
  /** 3D: locks the camera to look straight down: the tilt stays 0 whatever sets it. A 2D map does this. */
  setTopDown(topDown: boolean): void {
    this.topDown_ = topDown;
    if (topDown) this.set('tilt', 0);
  }
  getAutoElevation(): boolean {
    return this.autoElevation_;
  }
  setAutoElevation(v: boolean): void {
    this.autoElevation_ = v;
  }
  getVerticalScale(): number {
    return this.verticalScale_;
  }
  /** Set by the map: scene height = metres · verticalScale (see `Map` option `verticalScale`). */
  setVerticalScale(v: number): void {
    if (v !== this.verticalScale_) {
      this.verticalScale_ = v;
      this.changed();
    }
  }
  getViewportSize(): Size {
    return this.viewportSize_.slice();
  }
  setViewportSize(size: Size = [100, 100]): void {
    this.viewportSize_ = [Math.max(size[0], 1), Math.max(size[1], 1)];
    const c = this.getCenter();
    if (c) {
      this.set('center', this.getConstrainedCenter(c), true);
    }
    this.changed();
  }
  getMinResolution(): number {
    return this.minResolution_;
  }
  getMaxResolution(): number {
    return this.maxResolution_;
  }
  getMinZoom(): number {
    return this.getZoomForResolution(this.maxResolution_);
  }
  getMaxZoom(): number {
    return this.getZoomForResolution(this.minResolution_);
  }
  setMinZoom(zoom: number): void {
    this.maxResolution_ = this.getResolutionForZoom(zoom);
  }
  setMaxZoom(zoom: number): void {
    this.minResolution_ = this.getResolutionForZoom(zoom);
  }
  getConstrainResolution(): boolean {
    return this.constrainResolution_;
  }
  setConstrainResolution(v: boolean): void {
    this.constrainResolution_ = v;
  }
  isDef(): boolean {
    return !!this.getCenter() && this.getResolution() !== undefined;
  }
  getPadding(): number[] | undefined {
    return this.padding_;
  }
  setPadding(p: number[] | undefined): void {
    this.padding_ = p;
    this.changed();
  }

  getZoom(): number | undefined {
    const res = this.getResolution();
    return res === undefined ? undefined : this.getZoomForResolution(res);
  }
  getZoomForResolution(resolution: number): number {
    let offset = this.minZoom_ || 0;
    if (this.resolutions_) {
      const r = this.resolutions_;
      if (resolution >= r[0]) return offset;
      if (resolution <= r[r.length - 1]) return offset + r.length - 1;
      for (let i = 1; i < r.length; ++i) {
        if (r[i] <= resolution) {
          return offset + i - 1 + Math.log(r[i - 1] / resolution) / Math.log(r[i - 1] / r[i]);
        }
      }
    }
    const max = this.maxResolution_;
    return offset + Math.log(max / resolution) / Math.log(this.zoomFactor_);
  }
  getResolutionForZoom(zoom: number): number {
    if (this.resolutions_?.length) {
      const r = this.resolutions_;
      const base = clamp(Math.floor(zoom), 0, r.length - 1);
      const frac = base === r.length - 1 ? 0 : zoom - base;
      return r[base] / Math.pow(r[base] / r[Math.min(base + 1, r.length - 1)], frac);
    }
    const offset = this.minZoom_ || 0;
    return this.maxResolution_ / Math.pow(this.zoomFactor_, zoom - offset);
  }
  getResolutionForExtent(extent: Extent, size: Size = this.viewportSize_): number {
    return Math.max(getWidth(extent) / size[0], getHeight(extent) / size[1]);
  }

  setCenter(center: Coordinate | undefined): void {
    this.set('center', center ? this.getConstrainedCenter(center) : center);
  }
  setResolution(resolution: number | undefined): void {
    this.set('resolution', resolution === undefined ? resolution : this.getConstrainedResolution(resolution, 0, true));
  }
  setZoom(zoom: number): void {
    this.setResolution(this.getResolutionForZoom(zoom));
  }
  setRotation(rotation: number): void {
    this.set('rotation', this.getConstrainedRotation(rotation));
  }
  setTilt(tilt: number): void {
    this.set('tilt', clamp(tilt, 0, this.getMaxTilt()));
  }
  setMaxTilt(maxTilt: number): void {
    this.maxTilt_ = clamp(maxTilt, 0, Math.PI / 2 - 0.01);
    this.setTilt(this.getTilt());
  }
  setCenterElevation(h: number): void {
    this.set('centerElevation', h);
  }
  setFov(fovDegrees: number): void {
    this.fov_ = (clamp(fovDegrees, 5, 120) * Math.PI) / 180;
    this.changed();
  }

  // ---- constraints ------------------------------------------------------------------------------------------
  getConstrainedCenter(center: Coordinate): Coordinate {
    if (this.extent_) {
      const e = this.extent_;
      return [clamp(center[0], e[0], e[2]), clamp(center[1], e[1], e[3])];
    }
    return center;
  }

  getConstrainedResolution(resolution: number, direction = 0, forceConstrain = false): number {
    let res = clamp(resolution, this.minResolution_, this.maxResolution_);
    if (!this.constrainResolution_ && !forceConstrain) {
      return res;
    }
    if (this.constrainResolution_) {
      const zoom = this.getZoomForResolution(res);
      const snapped = direction > 0 ? Math.floor(zoom + 1e-9) : direction < 0 ? Math.ceil(zoom - 1e-9) : Math.round(zoom);
      res = clamp(this.getResolutionForZoom(snapped), this.minResolution_, this.maxResolution_);
    }
    return res;
  }

  getConstrainedZoom(targetZoom: number, direction = 0): number {
    const res = this.getResolutionForZoom(targetZoom);
    return this.getZoomForResolution(this.getConstrainedResolution(res, direction));
  }

  getConstrainedRotation(rotation: number, _current?: number): number {
    if (!this.enableRotation_) {
      return 0;
    }
    if (rotation === undefined) return 0;
    const r = normalizeAngle(rotation);
    if (this.constrainRotation_ === true) {
      return Math.abs(r) < 0.0175 ? 0 : r;
    }
    if (typeof this.constrainRotation_ === 'number' && this.constrainRotation_ > 0) {
      const step = (2 * Math.PI) / this.constrainRotation_;
      return Math.round(r / step) * step;
    }
    return r;
  }

  // ---- interaction hints -------------------------------------------------------------------------------------
  getHints(): number[] {
    return this.hints_.slice();
  }
  getAnimating(): boolean {
    return this.hints_[0] > 0;
  }
  getInteracting(): boolean {
    return this.hints_[1] > 0;
  }
  beginInteraction(): void {
    this.cancelAnimations();
    this.setHint(1, 1);
  }
  endInteraction(duration?: number, resolutionDirection?: number, anchor?: Coordinate): void {
    this.setHint(1, -1);
    if (this.constrainResolution_ && this.getResolution() !== undefined) {
      const res = this.getConstrainedResolution(this.getResolution()!, resolutionDirection ?? 0);
      if (Math.abs(res - this.getResolution()!) > 1e-12) {
        this.animate({resolution: res, anchor, duration: duration ?? 250});
      }
    }
  }
  private setHint(hint: number, delta: number): void {
    this.hints_[hint] += delta;
    this.changed();
  }

  // ---- adjust helpers ----------------------------------------------------------------------------------------
  adjustCenter(deltaCoordinates: Coordinate): void {
    const center = this.getCenter();
    if (center) this.setCenter([center[0] + deltaCoordinates[0], center[1] + deltaCoordinates[1]]);
  }

  adjustResolution(ratio: number, anchor?: Coordinate): void {
    const res = this.getResolution();
    if (res === undefined) return;
    const newRes = this.getConstrainedResolution(res * ratio, 0, true);
    this.applyResolutionAnchor(newRes, anchor);
  }

  adjustZoom(delta: number, anchor?: Coordinate): void {
    this.adjustResolution(Math.pow(this.zoomFactor_, -delta), anchor);
  }

  adjustRotation(delta: number, anchor?: Coordinate): void {
    this.setRotation(this.getRotation() + delta);
    if (anchor) {
      const center = this.getCenter()!;
      const cos = Math.cos(-delta);
      const sin = Math.sin(-delta);
      const dx = center[0] - anchor[0];
      const dy = center[1] - anchor[1];
      this.setCenter([anchor[0] + dx * cos - dy * sin, anchor[1] + dx * sin + dy * cos]);
    }
  }

  adjustTilt(delta: number): void {
    this.setTilt(this.getTilt() + delta);
  }

  /**
   * Scales the camera rig about `anchor` (`[x, y]` on the target plane or `[x, y, height]`), keeping the
   * anchor under the same screen pixel.
   */
  private applyResolutionAnchor(newResolution: number, anchor?: Coordinate): void {
    const res = this.getResolution()!;
    const center = this.getCenter();
    if (anchor && center) {
      const ratio = newResolution / res;
      const ah = anchor[2] ?? this.getCenterElevation();
      const elevation = this.getCenterElevation();
      this.set('center', this.getConstrainedCenter([anchor[0] - (anchor[0] - center[0]) * ratio, anchor[1] - (anchor[1] - center[1]) * ratio]));
      if (anchor[2] !== undefined) {
        this.set('centerElevation', ah - (ah - elevation) * ratio);
      }
    }
    this.set('resolution', newResolution);
  }

  // ---- camera ----------------------------------------------------------------------------------------------
  /** Distance camera ⇄ target (projection units) for a resolution. */
  getDistanceForResolution(resolution: number): number {
    return (resolution * this.viewportSize_[1]) / (2 * Math.tan(this.fov_ / 2));
  }
  getResolutionForDistance(distance: number): number {
    return (distance * 2 * Math.tan(this.fov_ / 2)) / this.viewportSize_[1];
  }

  /** Full orbit-camera description (units: projection units, up scaled by the vertical scale). */
  getCameraState(): CameraState {
    const center = this.getCenter() ?? [0, 0];
    const resolution = this.getResolution() ?? 1;
    const tilt = this.getTilt();
    const heading = -this.getRotation();
    const distance = this.getDistanceForResolution(resolution);
    const up0 = this.getCenterElevation() * this.verticalScale_;
    const sh = Math.sin(heading);
    const ch = Math.cos(heading);
    const st = Math.sin(tilt);
    const ct = Math.cos(tilt);
    const forward: [number, number, number] = [sh * st, ch * st, -ct];
    const right: [number, number, number] = [ch, -sh, 0];
    // up = right × forward
    const up: [number, number, number] = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
    const position: [number, number, number] = [center[0] - forward[0] * distance, center[1] - forward[1] * distance, up0 - forward[2] * distance];
    return {position, target: [center[0], center[1], up0], forward, right, up, distance, heading, tilt, fov: this.fov_};
  }

  /** Camera position as `[x, y, height]` (height in metres). */
  getCameraPosition(): number[] {
    const s = this.getCameraState();
    return [s.position[0], s.position[1], s.position[2] / this.verticalScale_];
  }

  /** World ray (origin + normalised direction in east/north/up units) through a viewport pixel. */
  getRayForPixel(pixel: number[], size: Size = this.viewportSize_): {origin: number[]; direction: number[]} {
    const s = this.getCameraState();
    const aspect = size[0] / size[1];
    const t = Math.tan(this.fov_ / 2);
    const nx = ((2 * pixel[0]) / size[0] - 1) * t * aspect;
    const ny = (1 - (2 * pixel[1]) / size[1]) * t;
    const d = [s.forward[0] + s.right[0] * nx + s.up[0] * ny, s.forward[1] + s.right[1] * nx + s.up[1] * ny, s.forward[2] + s.right[2] * nx + s.up[2] * ny];
    const l = Math.hypot(d[0], d[1], d[2]);
    return {origin: s.position, direction: [d[0] / l, d[1] / l, d[2] / l]};
  }

  /** Intersection of the pixel ray with the horizontal plane at `height` metres; `null` above the horizon. */
  getGroundPointForPixel(pixel: number[], height: number = this.getCenterElevation(), size: Size = this.viewportSize_): Coordinate | null {
    const {origin, direction} = this.getRayForPixel(pixel, size);
    const planeUp = height * this.verticalScale_;
    if (direction[2] > -1e-9) return null;
    const t = (planeUp - origin[2]) / direction[2];
    if (t < 0) return null;
    return [origin[0] + direction[0] * t, origin[1] + direction[1] * t];
  }

  /** Projects a position `[x, y, height]` to viewport pixels (`null` if behind the camera). */
  getPixelForPosition(position: number[], size: Size = this.viewportSize_): number[] | null {
    const s = this.getCameraState();
    const dx = position[0] - s.position[0];
    const dy = position[1] - s.position[1];
    const dz = (position[2] ?? 0) * this.verticalScale_ - s.position[2];
    const f = dx * s.forward[0] + dy * s.forward[1] + dz * s.forward[2];
    if (f <= 0) return null;
    const r = dx * s.right[0] + dy * s.right[1] + dz * s.right[2];
    const u = dx * s.up[0] + dy * s.up[1] + dz * s.up[2];
    const t = Math.tan(this.fov_ / 2);
    const aspect = size[0] / size[1];
    return [((r / (f * t * aspect) + 1) / 2) * size[0], ((1 - u / (f * t)) / 2) * size[1]];
  }

  /** Approximate visible ground extent (like `spv/View.calculateExtent`), limited at the horizon. */
  calculateExtent(size: Size = this.viewportSize_): Extent {
    const s = this.getCameraState();
    const h = this.getCenterElevation();
    const maxDist = s.distance * 40;
    const pts: Coordinate[] = [];
    const px = [
      [0, 0],
      [size[0], 0],
      [size[0], size[1]],
      [0, size[1]],
      [size[0] / 2, 0],
      [size[0] / 2, size[1]],
    ];
    for (const p of px) {
      let g = this.getGroundPointForPixel(p, h, size);
      if (!g || Math.hypot(g[0] - s.position[0], g[1] - s.position[1]) > maxDist) {
        const {direction} = this.getRayForPixel(p, size);
        const hl = Math.hypot(direction[0], direction[1]) || 1;
        g = [s.position[0] + (direction[0] / hl) * maxDist, s.position[1] + (direction[1] / hl) * maxDist];
      }
      pts.push(g);
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /** Visible state as consumed by the renderer / layers. */
  getState(): ViewState {
    const resolution = this.getResolution() ?? this.maxResolution_;
    return {
      center: this.getCenter() ?? [0, 0],
      centerElevation: this.getCenterElevation(),
      resolution,
      rotation: this.getRotation(),
      tilt: this.getTilt(),
      zoom: this.getZoomForResolution(resolution),
      projection: this.projection_,
      fov: this.fov_,
      minResolution: this.minResolution_,
      maxResolution: this.maxResolution_,
      minZoom: this.getMinZoom(),
      maxZoom: this.getMaxZoom(),
    };
  }

  getViewStateAndExtent(): {viewState: ViewState; extent: Extent} {
    return {viewState: this.getState(), extent: this.calculateExtent()};
  }

  /**
   * Places the camera: `position` ([x, y, height]) plus either `target` or `heading`/`tilt` (target = point at `centerElevation`).
   */
  setCamera(options: CameraOptions): void {
    const vs = this.verticalScale_;
    const cur = this.getCameraState();
    const pos = options.position ?? [cur.position[0], cur.position[1], cur.position[2] / vs];
    let center: Coordinate;
    let elevation: number;
    let heading: number;
    let tilt: number;
    let distance: number;
    if (options.target) {
      const tgt = options.target;
      const dx = tgt[0] - pos[0];
      const dy = tgt[1] - pos[1];
      const dz = ((pos[2] ?? 0) - (tgt[2] ?? 0)) * vs;
      const hd = Math.hypot(dx, dy);
      distance = Math.hypot(hd, dz) || 1e-6;
      tilt = Math.atan2(hd, dz);
      heading = hd > 1e-9 ? Math.atan2(dx, dy) : (options.heading ?? -this.getRotation());
      center = [tgt[0], tgt[1]];
      elevation = tgt[2] ?? 0;
    } else {
      heading = options.heading ?? -this.getRotation();
      tilt = clamp(options.tilt ?? this.getTilt(), 0, this.getMaxTilt());
      const camUp = (pos[2] ?? 0) * vs;
      elevation = Math.min(this.getCenterElevation(), (pos[2] ?? 0) - 1e-3);
      const dz = camUp - elevation * vs;
      distance = dz / Math.cos(tilt);
      center = [pos[0] + Math.sin(heading) * Math.sin(tilt) * distance, pos[1] + Math.cos(heading) * Math.sin(tilt) * distance];
    }
    tilt = clamp(tilt, 0, this.getMaxTilt());
    if (options.fov !== undefined) {
      this.fov_ = (clamp(options.fov, 5, 120) * Math.PI) / 180;
    }
    const resolution = this.getConstrainedResolution(this.getResolutionForDistance(distance), 0, true);
    const target: AnimationOptions = {center, resolution, rotation: -heading, tilt, centerElevation: elevation, duration: options.duration, easing: options.easing};
    if (options.duration) {
      this.animate(target, options.callback ?? (() => {}));
    } else {
      this.cancelAnimations();
      this.setCenter(center);
      this.set('resolution', resolution);
      this.set('rotation', normalizeAngle(-heading));
      this.set('tilt', tilt);
      this.set('centerElevation', elevation);
      options.callback?.(true);
    }
  }

  /** Keeps the camera position and turns it towards `coordinate` (`[x, y]`) at `elevation` metres. */
  lookAt(coordinate: Coordinate, elevation = this.getCenterElevation(), options: {duration?: number} = {}): void {
    this.setCamera({position: this.getCameraPosition(), target: [coordinate[0], coordinate[1], elevation], ...options});
  }

  /** Moves the camera to `[x, y, height]` keeping the viewing direction. */
  setCameraPosition(position: number[], options: {duration?: number} = {}): void {
    this.setCamera({position, heading: -this.getRotation(), tilt: this.getTilt(), ...options});
  }

  /** Animated flight to a view (zooms out in between for long distances). */
  flyTo(options: AnimationOptions & {callback?: (complete: boolean) => void}): void {
    const duration = options.duration ?? 2000;
    const center = this.getCenter();
    const res0 = this.getResolution();
    const res1 = options.resolution ?? (options.zoom !== undefined ? this.getResolutionForZoom(options.zoom) : res0);
    if (!center || res0 === undefined || res1 === undefined || !options.center) {
      this.animate({...options, duration}, options.callback ?? (() => {}));
      return;
    }
    const dist = Math.hypot(options.center[0] - center[0], options.center[1] - center[1]);
    const mid = Math.min(this.maxResolution_, Math.max(res0, res1, dist / (this.viewportSize_[0] * 0.8)));
    const easing = options.easing ?? inAndOut;
    this.animate(
      {center: options.center, resolution: mid, rotation: options.rotation, tilt: options.tilt, centerElevation: options.centerElevation, duration: duration / 2, easing},
      {resolution: res1, duration: duration / 2, easing},
      options.callback ?? (() => {}),
    );
  }

  // ---- animation -----------------------------------------------------------------------------------------------
  animate(...args: Array<AnimationOptions | ((complete: boolean) => void)>): void {
    const last = args[args.length - 1];
    let callback: ((complete: boolean) => void) | undefined;
    if (typeof last === 'function') {
      callback = last;
      args = args.slice(0, -1);
    }
    let start = now();
    let center = this.getCenter();
    let resolution = this.getResolution();
    let rotation = this.getRotation();
    let tilt = this.getTilt();
    let elevation = this.getCenterElevation();
    const series: Animation[] = [];
    for (const opts of args as AnimationOptions[]) {
      const animation: Animation = {start, duration: opts.duration !== undefined ? opts.duration : 1000, easing: opts.easing || inAndOut, complete: false, anchor: opts.anchor};
      if (opts.center && center) {
        animation.sourceCenter = center;
        animation.targetCenter = this.getConstrainedCenter(opts.center);
        center = animation.targetCenter;
      }
      if (opts.zoom !== undefined && resolution !== undefined) {
        animation.sourceResolution = resolution;
        animation.targetResolution = this.getConstrainedResolution(this.getResolutionForZoom(opts.zoom), 0, true);
        resolution = animation.targetResolution;
      } else if (opts.resolution !== undefined && resolution !== undefined) {
        animation.sourceResolution = resolution;
        animation.targetResolution = this.getConstrainedResolution(opts.resolution, 0, true);
        resolution = animation.targetResolution;
      }
      if (opts.rotation !== undefined) {
        animation.sourceRotation = rotation;
        const delta = normalizeAngle(opts.rotation - rotation);
        animation.targetRotation = rotation + delta;
        rotation = animation.targetRotation;
      }
      if (opts.tilt !== undefined) {
        animation.sourceTilt = tilt;
        animation.targetTilt = clamp(opts.tilt, 0, this.getMaxTilt());
        tilt = animation.targetTilt;
      }
      if (opts.centerElevation !== undefined) {
        animation.sourceElevation = elevation;
        animation.targetElevation = opts.centerElevation;
        elevation = opts.centerElevation;
      }
      if (animation.sourceCenter || animation.sourceResolution !== undefined || animation.sourceRotation !== undefined || animation.sourceTilt !== undefined || animation.sourceElevation !== undefined) {
        series.push(animation);
        start += animation.duration;
      }
    }
    if (!series.length) {
      callback?.(true);
      return;
    }
    series[series.length - 1].callback = callback;
    this.animations_.push(...series);
    if (!this.getAnimating()) {
      this.setHint(0, 1);
    }
    this.changed();
  }

  cancelAnimations(): void {
    if (!this.animations_.length) {
      return;
    }
    const anims = this.animations_;
    this.animations_ = [];
    this.hints_[0] = Math.max(0, this.hints_[0] - 1);
    for (const a of anims) a.callback?.(false);
    this.changed();
  }

  /**
   * Advances running animations. Returns `true` while animating (the map keeps rendering).
   * Called by the map once per frame.
   */
  updateAnimations(time: number = now()): boolean {
    if (!this.animations_.length) {
      return false;
    }
    const callbacks: Array<() => void> = [];
    let more = false;
    for (const a of this.animations_) {
      if (a.complete) continue;
      const elapsed = time - a.start;
      if (elapsed < 0) {
        more = true;
        continue;
      }
      let fraction = a.duration > 0 ? elapsed / a.duration : 1;
      if (fraction >= 1) {
        a.complete = true;
        fraction = 1;
      } else {
        more = true;
      }
      const progress = a.easing(fraction);
      if (a.sourceCenter && a.targetCenter) {
        const x = a.sourceCenter[0] + progress * (a.targetCenter[0] - a.sourceCenter[0]);
        const y = a.sourceCenter[1] + progress * (a.targetCenter[1] - a.sourceCenter[1]);
        this.set('center', [x, y]);
      }
      if (a.sourceResolution !== undefined && a.targetResolution !== undefined) {
        const resolution = fraction === 1 ? a.targetResolution : a.sourceResolution * Math.pow(a.targetResolution / a.sourceResolution, progress);
        if (a.anchor) {
          this.applyResolutionAnchor(resolution, a.anchor);
        } else {
          this.set('resolution', resolution);
        }
      }
      if (a.sourceRotation !== undefined && a.targetRotation !== undefined) {
        this.set('rotation', modulo(a.sourceRotation + progress * (a.targetRotation - a.sourceRotation) + Math.PI, 2 * Math.PI) - Math.PI);
      }
      if (a.sourceTilt !== undefined && a.targetTilt !== undefined) {
        this.set('tilt', a.sourceTilt + progress * (a.targetTilt - a.sourceTilt));
      }
      if (a.sourceElevation !== undefined && a.targetElevation !== undefined) {
        this.set('centerElevation', a.sourceElevation + progress * (a.targetElevation - a.sourceElevation));
      }
      if (a.complete && a.callback) {
        const cb = a.callback;
        callbacks.push(() => cb(true));
      }
    }
    if (!more) {
      this.animations_ = [];
      this.hints_[0] = Math.max(0, this.hints_[0] - 1);
    } else {
      this.animations_ = this.animations_.filter((a) => !a.complete);
    }
    this.changed();
    callbacks.forEach((cb) => cb());
    return more;
  }

  // ---- fit --------------------------------------------------------------------------------------------------
  fit(geometryOrExtent: Geometry | Extent, options: FitOptions = {}): void {
    const extent = Array.isArray(geometryOrExtent) ? geometryOrExtent : geometryOrExtent.getExtent();
    if (isEmpty(extent)) {
      throw new Error('Cannot fit empty extent provided as `geometry`');
    }
    const size = options.size ?? this.viewportSize_;
    const padding = options.padding ?? this.padding_ ?? [0, 0, 0, 0];
    const nearest = !!options.nearest;
    const minRes = options.minResolution ?? 0;
    const sizeW = Math.max(size[0] - padding[1] - padding[3], 1);
    const sizeH = Math.max(size[1] - padding[0] - padding[2], 1);
    let resolution = Math.max(getWidth(extent) / sizeW, getHeight(extent) / sizeH);
    resolution = Math.max(resolution, minRes);
    if (options.maxZoom !== undefined) {
      resolution = Math.max(resolution, this.getResolutionForZoom(options.maxZoom));
    }
    resolution = this.getConstrainedResolution(resolution, nearest ? 0 : 1, true);
    const c = getCenter(extent);
    // compensate padding (rotation ignored for padding)
    const rot = this.getRotation();
    const dx = ((padding[1] - padding[3]) / 2) * resolution;
    const dy = ((padding[0] - padding[2]) / 2) * resolution;
    const cos = Math.cos(-rot);
    const sin = Math.sin(-rot);
    const center: Coordinate = [c[0] + dx * cos - dy * sin, c[1] + dx * sin + dy * cos];
    if (options.duration !== undefined && options.duration > 0) {
      this.animate({resolution, center, duration: options.duration, easing: options.easing}, options.callback ?? (() => {}));
    } else {
      this.set('resolution', resolution);
      this.setCenter(center);
      options.callback?.(true);
    }
  }

  /** Metric helper: projection units per metre at the view centre (vertical scale for `Map`). */
  getUnitsPerMeterAtCenter(): number {
    const c = this.getCenter();
    return c ? getUnitsPerMeter(this.projection_, c) : 1;
  }
}
