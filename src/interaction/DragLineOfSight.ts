import * as THREE from 'three';
import {MIN_EYE_HEIGHT} from '../los/LineOfSight';
import type LineOfSight from '../los/LineOfSight';
import {pickSurface} from '../los/pick';
import type SpvMap from '../Map';
import {getUnitsPerMeter} from '../proj';
import Interaction from './Interaction';

export type DragLineOfSightOptions = {
  lineOfSight: LineOfSight;
};

/** Below this tilt (radians) the camera looks too steeply down to judge heights on a vertical plane. */
const MIN_TILT_FOR_VERTICAL = 0.25;
/** Shortest stem in pixels: the eye stays apart from its foot, also when looked at from above. */
const MIN_STEM = 34;
/** An eye lifted out of the view waits this many pixels below its upper edge (under the control panel). */
const TOP_MARGIN = 120;

const EYE_ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
const LIFT_ICON = '<svg viewBox="0 0 10 18" width="10" height="18" aria-hidden="true"><path fill="currentColor" d="M5 0l4.5 6h-9zM5 18L.5 12h9z"/></svg>';

type Marker = {element: HTMLDivElement; stem: HTMLDivElement; foot: HTMLDivElement; eye: HTMLButtonElement; lift: HTMLButtonElement; label: HTMLDivElement};

/**
 * Where the eye symbol goes. Normally where the eye is on the screen, but apart from its foot; an eye lifted above the
 * view (or behind the camera: `top` is `null`) stays where it can be reached, at the upper edge.
 */
export function symbolPixel(foot: number[], top: number[] | null, mapHeight: number): number[] {
  if (top && Math.hypot(top[0] - foot[0], top[1] - foot[1]) < MIN_STEM) return [foot[0], foot[1] - MIN_STEM];
  const margin = Math.min(TOP_MARGIN, mapHeight / 4);
  if (top && top[1] >= margin) return top;
  // the foot is near the upper edge itself, or above it: nothing to hold the symbol back from
  if (foot[1] - MIN_STEM < margin) return top ?? [foot[0], foot[1] - MIN_STEM];
  if (!top) return [foot[0], margin];
  const t = (foot[1] - margin) / (foot[1] - top[1]);
  return [foot[0] + (top[0] - foot[0]) * t, margin];
}

type Drag = {
  pointer: number;
  vertical: boolean;
  /** Where the pointer was when the drag began, and is now. */
  start: number[];
  pixel: number[];
  /** Foot of the eye relative to the pointer: it must not jump there. */
  offset: number[];
  /** Height when the drag began. */
  height: number;
};

/**
 * Shows the eye of a {@link LineOfSight} on the map (3D specific) and drags it: the eye (or its foot) moves it over the
 * terrain, roofs, floors and everything else; the handle next to it (or Shift) lifts and lowers it.
 */
export default class DragLineOfSight extends Interaction {
  private lineOfSight_: LineOfSight;
  private marker_: Marker | null = null;
  private drag_: Drag | null = null;
  private frame_: number | null = null;
  private postrender_ = () => this.draw_();
  private change_ = () => this.getMap()?.render();

  constructor(options: DragLineOfSightOptions) {
    super();
    this.lineOfSight_ = options.lineOfSight;
    this.addChangeListener('active', () => {
      this.drag_ = null;
      this.draw_();
    });
  }

  getLineOfSight(): LineOfSight {
    return this.lineOfSight_;
  }

  override setMap(map: SpvMap | null): void {
    const old = this.getMap();
    if (old) {
      old.un('postrender', this.postrender_);
      this.lineOfSight_.un('propertychange', this.change_);
      if (this.frame_ !== null) cancelAnimationFrame(this.frame_);
      this.frame_ = null;
      this.drag_ = null;
      this.marker_?.element.remove();
    }
    super.setMap(map);
    if (map) {
      map.on('postrender', this.postrender_);
      this.lineOfSight_.on('propertychange', this.change_);
      this.draw_();
      map.render();
    }
  }

  private createMarker_(): Marker {
    const element = document.createElement('div');
    element.className = 'spv-los-marker spv-unselectable';
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, name: string, title = ''): HTMLElementTagNameMap[K] => {
      const node = document.createElement(tag);
      node.className = `spv-los-${name}`;
      if (title) node.title = title;
      element.appendChild(node);
      return node;
    };
    const stem = add('div', 'stem');
    const foot = add('div', 'foot', 'Drag to move the eye');
    const eye = add('button', 'eye', 'Drag to move the eye (Shift: up and down)');
    const lift = add('button', 'lift', 'Drag up or down to change the height of the eye');
    const label = add('div', 'label');
    eye.type = lift.type = 'button';
    eye.innerHTML = EYE_ICON;
    lift.innerHTML = LIFT_ICON;
    const handles: HTMLElement[] = [foot, eye, lift];
    for (const handle of handles) {
      handle.addEventListener('pointerdown', (event) => this.startDrag_(event, handle === lift));
      handle.addEventListener('pointermove', (event) => this.moveDrag_(event));
      handle.addEventListener('pointerup', (event) => this.endDrag_(event));
      handle.addEventListener('pointercancel', (event) => this.endDrag_(event));
    }
    // the marker is not the map: no panning, clicking or zooming by double click there
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'dblclick']) {
      element.addEventListener(type, (event) => event.stopPropagation());
    }
    return {element, stem, foot, eye, lift, label};
  }

  /** Puts the marker where the eye is on the screen. */
  private draw_(): void {
    const map = this.getMap();
    const container = map?.getOverlayContainer();
    if (!map || !container || !map.getView().isDef()) return;
    const marker = (this.marker_ ??= this.createMarker_());
    if (marker.element.parentElement !== container) container.appendChild(marker.element);
    const los = this.lineOfSight_;
    const view = map.getView();
    const [x, y] = los.getPosition();
    const surface = los.getSurfaceElevation(map);
    const foot = view.getPixelForPosition([x, y, surface]);
    const top = view.getPixelForPosition([x, y, surface + los.getHeight()]);
    marker.element.hidden = !this.getActive() || !foot;
    if (!foot) return;
    const eye = symbolPixel(foot, top, map.getSize()?.[1] ?? 0);
    const place =(node: HTMLElement, [px, py]: number[]) => {
      node.style.left = `${px}px`;
      node.style.top = `${py}px`;
    };
    place(marker.foot, foot);
    place(marker.eye, eye);
    place(marker.lift, [eye[0] + 29, eye[1]]);
    place(marker.label, [eye[0] + 42, eye[1]]);
    place(marker.stem, foot);
    marker.stem.style.width = `${Math.hypot(eye[0] - foot[0], eye[1] - foot[1])}px`;
    marker.stem.style.transform = `rotate(${Math.atan2(eye[1] - foot[1], eye[0] - foot[0])}rad)`;
    marker.label.textContent = `${Math.round(los.getHeight() * 10) / 10} m`;
  }

  private startDrag_(event: PointerEvent, lift: boolean): void {
    const map = this.getMap();
    if (!map || !this.getActive() || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const los = this.lineOfSight_;
    const view = map.getView();
    const [x, y] = los.getPosition();
    const foot = view.getPixelForPosition([x, y, los.getSurfaceElevation(map)]);
    if (!foot) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    view.cancelAnimations();
    const pixel = map.getEventPixel(event);
    this.drag_ = {pointer: event.pointerId, vertical: lift || event.shiftKey, start: pixel, pixel, offset: [foot[0] - pixel[0], foot[1] - pixel[1]], height: los.getHeight()};
  }

  private moveDrag_(event: PointerEvent): void {
    const map = this.getMap();
    if (!map || !this.drag_ || event.pointerId !== this.drag_.pointer) return;
    this.drag_.pixel = map.getEventPixel(event);
    // finding the surface takes a moment in large scenes: once per frame
    this.frame_ ??= requestAnimationFrame(() => {
      this.frame_ = null;
      this.apply_();
    });
  }

  private endDrag_(event: PointerEvent): void {
    if (!this.drag_ || event.pointerId !== this.drag_.pointer) return;
    const moved = this.frame_ !== null;
    if (moved) cancelAnimationFrame(this.frame_!);
    this.frame_ = null;
    if (moved) this.apply_();
    this.drag_ = null;
  }

  /** Moves the eye according to where the pointer is now. */
  private apply_(): void {
    const map = this.getMap();
    const drag = this.drag_;
    if (!map || !drag) return;
    if (drag.vertical) {
      const delta = this.lifted_(map, drag);
      if (delta !== null) this.lineOfSight_.setHeight(Math.max(MIN_EYE_HEIGHT, Math.round((drag.height + delta) * 10) / 10));
      return;
    }
    const surface = pickSurface(map, [drag.pixel[0] + drag.offset[0], drag.pixel[1] + drag.offset[1]]);
    if (surface) this.lineOfSight_.setPosition(surface.position, surface.base);
  }

  /** Metres the pointer was moved up since the drag began, judged at the distance of the eye. */
  private lifted_(map: SpvMap, drag: Drag): number | null {
    const view = map.getView();
    const [x, y] = this.lineOfSight_.getPosition();
    if (view.getTilt() < MIN_TILT_FOR_VERTICAL) {
      return ((drag.start[1] - drag.pixel[1]) * view.getResolution()!) / getUnitsPerMeter(view.getProjection(), [x, y]);
    }
    // on the upright plane through the eye which faces the camera
    const {forward} = view.getCameraState();
    const normal = new THREE.Vector3(forward[0], 0, -forward[1]).normalize();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, map.toScene([x, y, 0]));
    const height = (pixel: number[]): number | null => {
      const {origin, direction} = view.getRayForPixel(pixel);
      const o = map.getOrigin();
      const us = map.getUnitScale();
      const ray = new THREE.Ray(
        new THREE.Vector3((origin[0] - o[0]) * us, origin[2] * us, -(origin[1] - o[1]) * us),
        new THREE.Vector3(direction[0], direction[2], -direction[1]).normalize(),
      );
      const hit = ray.intersectPlane(plane, new THREE.Vector3());
      return hit && hit.y / (map.getVerticalScale() * us);
    };
    const from = height(drag.start);
    const to = height(drag.pixel);
    return from === null || to === null ? null : to - from;
  }
}
