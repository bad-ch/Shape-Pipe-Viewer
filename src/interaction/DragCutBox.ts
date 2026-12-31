import * as THREE from 'three';
import {primaryAction} from '../events/condition';
import {MIN_CUT_SIZE} from '../cut/CutBox';
import type CutBox from '../cut/CutBox';
import CutGizmo, {axisDirection, type CutHandle} from '../cut/CutGizmo';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import PointerInteraction from './Pointer';

export type DragCutBoxOptions = {
  box: CutBox;
  /** How near to a handle the pointer has to be, in pixels (default 6, touch 16). */
  tolerance?: number;
};

type Drag = {
  handle: CutHandle;
  /** The box when the drag began. */
  center: number[];
  size: number[];
  /** A point of the dragged axis (scene), its direction, and scene units per metre along it. */
  point: THREE.Vector3;
  direction: THREE.Vector3;
  unit: number;
  /** Where the pointer was: along the axis, or on the level plane for the centre. */
  from: number;
  ground: THREE.Vector3;
};

/**
 * Shows the edges and handles of a {@link CutBox} and drags them (3D specific): the knobs on the faces resize the box,
 * the arrows move it along its axes, the centre moves it horizontally. Add it after the default interactions, so that it
 * comes before panning.
 */
export default class DragCutBox extends PointerInteraction {
  private box_: CutBox;
  private tolerance_: number | undefined;
  private gizmo_ = new CutGizmo();
  private hover_: CutHandle | null = null;
  private drag_: Drag | null = null;
  private cursor_ = false;
  private precompose_ = () => this.draw_();
  private change_ = () => this.getMap()?.render();

  constructor(options: DragCutBoxOptions) {
    super();
    this.box_ = options.box;
    this.tolerance_ = options.tolerance;
    this.addChangeListener('active', this.change_);
  }

  getBox(): CutBox {
    return this.box_;
  }

  override setMap(map: SpvMap | null): void {
    const old = this.getMap();
    if (old) {
      old.un('precompose', this.precompose_);
      this.box_.un('propertychange', this.change_);
      this.gizmo_.object.removeFromParent();
      this.setCursor_(old, '');
      this.drag_ = this.hover_ = null;
      old.render();
    }
    super.setMap(map);
    if (map) {
      map.getScene().add(this.gizmo_.object);
      map.on('precompose', this.precompose_);
      this.box_.on('propertychange', this.change_);
      map.render();
    }
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    // a click on a handle is not a click on the map
    if ((e.type === 'click' || e.type === 'singleclick' || e.type === 'dblclick') && this.pick_(e)) return false;
    return super.handleEvent(e);
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length !== 1 || !primaryAction(e)) return false;
    const handle = this.pick_(e);
    if (!handle) return false;
    const map = e.map;
    const box = this.box_;
    const matrix = box.getMatrix(map);
    const scale = new THREE.Vector3();
    matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    const axis = handle.type === 'center' ? 2 : handle.axis;
    const direction = axisDirection(box, axis);
    const center = box.getCenter();
    const unit = axis === 2 ? scale.y : scale.x;
    const sign = handle.type === 'face' ? handle.sign : 1;
    // the point of the handle: on the face for knobs and arrows
    const point = map.toScene(center);
    if (handle.type !== 'center') point.addScaledVector(direction, (sign * box.getSize()[axis] * unit) / 2);
    const drag: Drag = {handle, center, size: box.getSize(), point, direction, unit, from: 0, ground: new THREE.Vector3()};
    if (handle.type === 'center') {
      const hit = this.onLevel_(map, e.pixel, drag);
      if (!hit) return false;
      drag.ground.copy(hit);
    } else {
      const t = this.along_(map, e.pixel, drag);
      if (t === null) return false;
      drag.from = t;
    }
    this.drag_ = drag;
    map.getView().cancelAnimations();
    this.setCursor_(map, 'grabbing');
    map.render();
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    const drag = this.drag_;
    if (!drag || this.targetPointers.length !== 1) return;
    const map = e.map;
    const {handle} = drag;
    const moved = (offset: THREE.Vector3) => map.fromScene(map.toScene(drag.center).add(offset));
    if (handle.type === 'center') {
      const hit = this.onLevel_(map, e.pixel, drag);
      if (hit) this.box_.setCenter(moved(hit.sub(drag.ground)));
      return;
    }
    const t = this.along_(map, e.pixel, drag);
    if (t === null) return;
    const offset = t - drag.from;
    if (handle.type === 'move') {
      this.box_.setCenter(moved(drag.direction.clone().multiplyScalar(offset)));
      return;
    }
    // resizing keeps the opposite face where it is
    const size = drag.size.slice();
    size[handle.axis] = Math.max(MIN_CUT_SIZE, size[handle.axis] + (handle.sign * offset) / drag.unit);
    const shift = (handle.sign * (size[handle.axis] - drag.size[handle.axis])) / 2;
    this.box_.setSize(size);
    this.box_.setCenter(moved(drag.direction.clone().multiplyScalar(shift * drag.unit)));
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length > 0) return true;
    this.drag_ = null;
    this.setCursor_(e.map, '');
    e.map.render();
    return false;
  }

  override handleMoveEvent(e: MapBrowserEvent<any>): void {
    if ((e.originalEvent as PointerEvent).pointerType === 'touch') return;
    const hover = this.pick_(e);
    this.setCursor_(e.map, hover ? (hover.type === 'center' ? 'move' : 'grab') : '');
    if (JSON.stringify(hover) === JSON.stringify(this.hover_)) return;
    this.hover_ = hover;
    e.map.render();
  }

  private pick_(e: MapBrowserEvent<any>): CutHandle | null {
    const touch = (e.originalEvent as PointerEvent).pointerType === 'touch';
    return this.gizmo_.pick(e.map, e.pixel, this.tolerance_ ?? (touch ? 16 : 6));
  }

  private draw_(): void {
    const map = this.getMap();
    if (!map) return;
    this.gizmo_.object.visible = this.getActive();
    if (this.getActive()) this.gizmo_.update(map, this.box_, this.drag_?.handle ?? this.hover_);
  }

  private ray_(map: SpvMap, pixel: number[]): THREE.Ray {
    const {origin, direction} = map.getView().getRayForPixel(pixel);
    const o = map.getOrigin();
    const us = map.getUnitScale();
    return new THREE.Ray(
      new THREE.Vector3((origin[0] - o[0]) * us, origin[2] * us, -(origin[1] - o[1]) * us),
      new THREE.Vector3(direction[0], direction[2], -direction[1]).normalize(),
    );
  }

  /** The point of the dragged axis closest to the pointer, as a distance from `drag.point`. */
  private along_(map: SpvMap, pixel: number[], drag: Drag): number | null {
    const ray = this.ray_(map, pixel);
    const w = ray.origin.clone().sub(drag.point);
    const b = ray.direction.dot(drag.direction);
    const denominator = 1 - b * b;
    if (denominator < 1e-3) return null;
    const t = (drag.direction.dot(w) - b * ray.direction.dot(w)) / denominator;
    // near the horizon a few pixels are kilometres
    return Math.abs(t) > 20 * map.getView().getCameraState().distance * map.getUnitScale() ? null : t;
  }

  /** The pointer on the level plane through the centre of the box. */
  private onLevel_(map: SpvMap, pixel: number[], drag: Drag): THREE.Vector3 | null {
    const ray = this.ray_(map, pixel);
    const hit = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -drag.point.y), new THREE.Vector3());
    return hit && hit.distanceTo(ray.origin) < 20 * map.getView().getCameraState().distance * map.getUnitScale() ? hit : null;
  }

  private setCursor_(map: SpvMap, cursor: string): void {
    const viewport = map.getViewport();
    // only take back a cursor that was set here
    if (!viewport || (!cursor && !this.cursor_)) return;
    viewport.style.cursor = cursor;
    this.cursor_ = !!cursor;
  }
}
