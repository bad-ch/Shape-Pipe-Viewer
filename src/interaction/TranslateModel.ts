import * as THREE from 'three';
import BaseEvent from '../events/Event';
import {primaryAction, shiftKeyOnly, type Condition} from '../events/condition';
import BaseLayer from '../layer/Base';
import ModelLayer from '../layer/Model';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import PointerInteraction from './Pointer';

export type TranslateModelOptions = {
  /** Model layers that can be moved (default: all model layers of the map). */
  layers?: ModelLayer[] | ((layer: ModelLayer) => boolean);
  /** Which pointer down starts a move (default: left button / touch, Shift allowed). */
  condition?: Condition;
  /** While true, the model moves up and down instead of horizontally (default: Shift is held). */
  verticalCondition?: Condition;
  /** Also grab models that are hidden below the ground (default false). */
  throughTerrain?: boolean;
};

/** `translatestart`, `translating` and `translateend` */
export class TranslateModelEvent extends BaseEvent {
  constructor(
    type: string,
    public layer: ModelLayer,
    public position: number[],
  ) {
    super(type);
  }
}

const defaultCondition: Condition = (e) => primaryAction(e) && !e.originalEvent.altKey && !e.originalEvent.ctrlKey && !e.originalEvent.metaKey;

/** Below this tilt (radians) the camera looks too steeply down to judge heights on a vertical plane. */
const MIN_TILT_FOR_VERTICAL = 0.25;

/**
 * Moves 3D models with the pointer (3D specific): drag moves them horizontally, Shift+drag up and down.
 * Add it after the default interactions, so that it comes before panning.
 */
export default class TranslateModel extends PointerInteraction {
  private layers_: TranslateModelOptions['layers'];
  private condition_: Condition;
  private vertical_: Condition;
  private throughTerrain_: boolean;
  private layer_: ModelLayer | null = null;
  /** Grabbed point (scene coordinates); moves along with the model. */
  private grab_ = new THREE.Vector3();
  private pixel_: number[] = [0, 0];
  private cursor_ = false;
  private raycaster_ = new THREE.Raycaster();

  constructor(options: TranslateModelOptions = {}) {
    super();
    this.layers_ = options.layers;
    this.condition_ = options.condition ?? defaultCondition;
    this.vertical_ = options.verticalCondition ?? shiftKeyOnly;
    this.throughTerrain_ = !!options.throughTerrain;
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

  /** The model under a pixel and the point hit, or `null`. */
  private pick_(map: SpvMap, pixel: number[]): {layer: ModelLayer; point: THREE.Vector3} | null {
    const filter = this.layers_;
    const layers = map
      .getAllLayers()
      .filter((l: BaseLayer): l is ModelLayer => l instanceof ModelLayer && l.getVisible())
      .filter((l) => (Array.isArray(filter) ? filter.includes(l) : !filter || filter(l)));
    const ray = this.ray_(map, pixel);
    this.raycaster_.ray.copy(ray);
    this.raycaster_.camera = map.getCamera();
    const cut = map.getCutBox();
    let best: {layer: ModelLayer; point: THREE.Vector3; distance: number} | null = null;
    for (const layer of layers) {
      const hit = this.raycaster_.intersectObject(layer.getObject(), true).find((h) => (h.object as THREE.Mesh).isMesh && isShown(h.object) && !cut?.contains(map, h.point));
      if (hit && (!best || hit.distance < best.distance)) best = {layer, point: hit.point, distance: hit.distance};
    }
    if (best && !this.throughTerrain_) {
      const {origin, direction} = map.getView().getRayForPixel(pixel);
      const ground = map.getTerrain()?.intersectRay(origin, direction, map);
      if (ground && map.toScene(ground).distanceTo(ray.origin) < best.distance * 0.999) return null;
    }
    return best;
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length !== 1 || !this.condition_(e)) return false;
    const hit = this.pick_(e.map, e.pixel);
    if (!hit) return false;
    this.layer_ = hit.layer;
    this.grab_.copy(hit.point);
    this.pixel_ = e.pixel;
    e.map.getView().cancelAnimations();
    this.setCursor_(e.map, 'grabbing');
    this.dispatchEvent(new TranslateModelEvent('translatestart', hit.layer, hit.layer.getPosition()));
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    const layer = this.layer_;
    if (!layer || this.targetPointers.length !== 1) return;
    const map = e.map;
    const view = map.getView();
    const unitScale = map.getUnitScale();
    const heightScale = map.getVerticalScale() * unitScale;
    const vertical = this.vertical_(e);
    const move = new THREE.Vector3();
    if (vertical && view.getTilt() < MIN_TILT_FOR_VERTICAL) {
      move.y = (this.pixel_[1] - e.pixel[1]) * view.getResolution()! * unitScale;
    } else {
      // horizontal: on the level plane through the grabbed point; vertical: on the upright plane facing the camera
      const normal = new THREE.Vector3(0, 1, 0);
      if (vertical) {
        const {forward} = view.getCameraState();
        normal.set(forward[0], 0, -forward[1]).normalize();
      }
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, this.grab_);
      const from = this.ray_(map, this.pixel_).intersectPlane(plane, new THREE.Vector3());
      const to = this.ray_(map, e.pixel).intersectPlane(plane, new THREE.Vector3());
      if (!from || !to) return;
      move.subVectors(to, from);
      if (vertical) move.set(0, move.y, 0);
      // close to the horizon a few pixels are kilometres
      if (move.length() > view.getCameraState().distance * unitScale) return;
    }
    this.pixel_ = e.pixel;
    this.grab_.add(move);
    const [x, y, h = 0] = layer.getPosition();
    layer.setPosition([x + move.x / unitScale, y - move.z / unitScale, h + move.y / heightScale]);
    this.dispatchEvent(new TranslateModelEvent('translating', layer, layer.getPosition()));
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length > 0) return true;
    const layer = this.layer_;
    this.layer_ = null;
    this.setCursor_(e.map, '');
    if (layer) this.dispatchEvent(new TranslateModelEvent('translateend', layer, layer.getPosition()));
    return false;
  }

  override handleMoveEvent(e: MapBrowserEvent<any>): void {
    if ((e.originalEvent as PointerEvent).pointerType !== 'touch') this.setCursor_(e.map, this.pick_(e.map, e.pixel) ? 'grab' : '');
  }

  private setCursor_(map: SpvMap, cursor: string): void {
    const viewport = map.getViewport();
    // only take back a cursor that was set here
    if (!viewport || (!cursor && !this.cursor_)) return;
    viewport.style.cursor = cursor;
    this.cursor_ = !!cursor;
  }
}

function isShown(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}
