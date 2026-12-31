import type * as THREE from 'three';
import type {Coordinate, Extent, Size} from '../extent';
import type Projection from '../proj/Projection';
import type SpvMap from '../Map';
import type {EyeView} from '../los/Viewshed';

export type ViewState = {
  center: Coordinate;
  centerElevation: number;
  resolution: number;
  rotation: number;
  tilt: number;
  zoom: number;
  projection: Projection;
  fov: number;
  minResolution: number;
  maxResolution: number;
  minZoom: number;
  maxZoom: number;
};

/** Per-frame state handed to scene layers (`Layer.renderScene`). */
export type FrameState = {
  time: number;
  /** Frame counter. */
  index: number;
  map: SpvMap;
  viewState: ViewState;
  /** viewport size in css pixels */
  size: Size;
  pixelRatio: number;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  frustum: THREE.Frustum;
  /** Floating origin in projection units. scene = ((x - ox)·unitScale, h·verticalScale·unitScale, −(y - oy)·unitScale). */
  origin: Coordinate;
  /** Projection units per metre of height (≈ 1/cos(lat) for EPSG:3857, so that terrain is not squashed). */
  verticalScale: number;
  /** Scene (three.js) units per projection unit (1 for metric projections, metres-per-degree for EPSG:4326). */
  unitScale: number;
  /** Visible ground bounds in the view projection (approximate). */
  extent: Extent;
  /** `2·tan(fov/2)`: pixels of error = metricError · size[1] / (distance · sseFactor). */
  sseFactor: number;
  /** Ask for another frame. */
  requestRender: () => void;
  /**
   * The eye of the map's line of sight, if any: layers with levels of detail also load what is around it, as this may
   * stand in its way without being in view.
   */
  eye?: EyeView;
};

/**
 * Request to paint a 2D layer onto a canvas that is draped on a terrain tile.
 * The layer must respect `ctx.globalAlpha` (layer opacity is set by the compositor) and leave the state of `ctx` unchanged.
 */
export type DrapeRequest = {
  ctx: CanvasRenderingContext2D;
  /** Ground extent represented by the canvas, in `projection`. */
  extent: Extent;
  projection: Projection;
  /** Canvas size in pixels. */
  width: number;
  height: number;
  /** Map units per canvas pixel (x direction). */
  resolution: number;
  pixelRatio: number;
  signal?: AbortSignal;
};
