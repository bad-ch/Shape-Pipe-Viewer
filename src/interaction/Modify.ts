import Collection from '../Collection';
import BaseEvent from '../events/Event';
import {altKeyOnly, always, primaryAction, shiftKeyOnly, type Condition} from '../events/condition';
import type Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, Point} from '../geom/geometries';
import {MultiPrism, Prism} from '../geom/solids';
import {SketchOverlay, type SketchItem} from '../layer/Sketch';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import type VectorSource from '../source/Vector';
import type {StyleLike} from '../style/Style';
import {isClosed, layerOf, lerp, nearestOnSegment, partsOf, pixelDistance, samePosition, surfaceOf, toPixelOn, vectorLayers, heightAt, setEdited, type Surface} from './editing';
import HeightHandle from './HeightHandle';
import PointerInteraction from './Pointer';

export type ModifyOptions = {
  /** Features to edit: those of a source … */
  source?: VectorSource;
  /** … or of a collection, such as `select.getFeatures()`. */
  features?: Collection<Feature> | Feature[];
  filter?: (feature: Feature) => boolean;
  /** Which pointer events start dragging (default: the primary button or a touch). */
  condition?: Condition;
  /** Removes the vertex under the pointer (default: Alt + single click). */
  deleteCondition?: Condition;
  insertVertexCondition?: Condition;
  /** While this holds, dragging changes the height of a vertex of a `Vector3DLayer` (default: Shift). */
  verticalCondition?: Condition;
  /** Default 10 px. */
  pixelTolerance?: number;
  /** Shows a height control beside the clicked vertex of a `Vector3DLayer` feature (default true). */
  heightHandle?: boolean;
  /** Style of the handle and of the shapes being dragged. */
  style?: StyleLike | null;
};

export class ModifyEvent extends BaseEvent {
  constructor(type: 'modifystart' | 'modifyend', readonly features: Collection<Feature>, readonly mapBrowserEvent: MapBrowserEvent<any> | null) {
    super(type);
  }
}

/** A vertex (`segment: false`) or the segment after it, of part `part` of a feature. */
type Hit = {feature: Feature; surface: Surface; part: number; index: number; segment: boolean; t: number; coordinate: Coordinate; distance: number};

type Target = {feature: Feature; part: number; index: number};

/** The vertex whose height can be set: the one clicked or dragged last. */
type Active = Target & {surface: Surface};

/** Vertices marked at most, of the 3D features being edited. */
const MAX_MARKS = 500;

type Drag = {
  grabbed: Hit;
  targets: Target[];
  /** Copies of the geometries being edited; they replace the originals when the pointer is released. */
  copies: Map<Feature, Geometry>;
  /** Screen position of the pointer at the last event. */
  pixel: number[];
  /** Screen position and height of the vertex when a vertical drag started. */
  vertical: {pixel: number[]; z: number} | null;
  changed: boolean;
};

/**
 * `spv/interaction/Modify`: drag vertices, drag an edge to add one, Alt+click to remove one. Vertices shared by several
 * features move together. The new shape is written to the features when the pointer is released, so that draped layers
 * are painted once; until then it is shown as three.js geometry.
 *
 * For features of a `Vector3DLayer` which keeps heights, the parts hidden by the terrain show while they are edited, and
 * the clicked vertex gets a height control (`setVertexHeight`).
 */
export default class Modify extends PointerInteraction {
  private source_: VectorSource | null;
  private features_: Collection<Feature> | null;
  private filter_: (feature: Feature) => boolean;
  private condition_: Condition;
  private deleteCondition_: Condition;
  private insertVertexCondition_: Condition;
  private verticalCondition_: Condition;
  private tolerance_: number;
  private overlay_: SketchOverlay;
  private drag_: Drag | null = null;
  private hovered_: Hit | null = null;
  private draggedVertices_ = new Set<Coordinate>();
  private splitSegments_: Array<[Coordinate, Coordinate]> = [];
  private active_: Active | null = null;
  private handle_: HeightHandle | null;
  private refresh_ = () => {
    if (this.drag_) return;
    this.show_();
    // at once, not only with the next frame: its vertex may be gone
    this.updateHandle_();
  };
  private placeHandle_ = () => this.updateHandle_();

  constructor(options: ModifyOptions) {
    super();
    if (!options.source && !options.features) throw new Error('Modify needs a `source` or `features`');
    this.source_ = options.source ?? null;
    this.features_ = !options.features ? null : Array.isArray(options.features) ? new Collection(options.features) : options.features;
    this.filter_ = options.filter ?? (() => true);
    this.condition_ = options.condition ?? primaryAction;
    this.deleteCondition_ = options.deleteCondition ?? ((e) => altKeyOnly(e) && e.type === 'singleclick');
    this.insertVertexCondition_ = options.insertVertexCondition ?? always;
    this.verticalCondition_ = options.verticalCondition ?? shiftKeyOnly;
    this.tolerance_ = options.pixelTolerance ?? 10;
    this.overlay_ = new SketchOverlay(options.style);
    this.handle_ =
      options.heightHandle === false
        ? null
        : new HeightHandle({
            start: () => this.startLift_(),
            drag: (dx, dy) => this.lift_(dx, dy),
            end: (cancelled) => (cancelled ? this.cancel_() : this.finish_(null)),
            set: (height) => this.setVertexHeight(height),
          });
    this.addChangeListener('active', () => {
      if (this.getActive()) return this.show_();
      this.active_ = null;
      this.cancel_();
      this.updateHandle_();
    });
  }

  override setMap(map: SpvMap | null): void {
    const previous = this.getMap();
    if (previous) {
      this.cancel_();
      previous.un('postrender', this.placeHandle_);
      this.features_?.un(['add', 'remove'], this.refresh_);
      this.source_?.un('change', this.refresh_);
    }
    super.setMap(map);
    this.overlay_.setMap(map);
    this.handle_?.setMap(map);
    if (map) {
      map.on('postrender', this.placeHandle_);
      this.features_?.on(['add', 'remove'], this.refresh_);
      this.source_?.on('change', this.refresh_);
      this.show_();
    }
  }

  getOverlay(): SketchOverlay {
    return this.overlay_;
  }

  /** Whether `coordinate` (an array of an edited geometry) is being dragged. `Snap` leaves those out. */
  isDragging(coordinate: Coordinate): boolean {
    return this.draggedVertices_.has(coordinate);
  }

  /** Whether the segment `a`–`b` of an edited geometry is being changed. */
  isDraggingSegment(a: Coordinate, b: Coordinate): boolean {
    return this.draggedVertices_.has(a) || this.draggedVertices_.has(b) || this.splitSegments_.some(([p, q]) => p === a && q === b);
  }

  /** The vertex clicked or dragged last, or `null`. */
  getActiveVertex(): {feature: Feature; coordinate: Coordinate} | null {
    const coordinate = this.activeCoordinate_();
    return coordinate ? {feature: this.active_!.feature, coordinate: coordinate.slice()} : null;
  }

  clearActiveVertex(): void {
    this.active_ = null;
    this.refresh_();
    this.updateHandle_();
  }

  /**
   * Sets the height (Z, as the layer reads it) of the active vertex and of those which share its position. `false` if
   * there is none on a layer which keeps heights.
   */
  setVertexHeight(height: number): boolean {
    if (!Number.isFinite(height) || !this.startLift_()) return false;
    this.apply_(null, (next) => (next[2] = height));
    this.finish_(null);
    return true;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (!this.drag_ && this.active_ && e.type === 'singleclick' && !this.hit_(e.pixel)) this.clearActiveVertex();
    if (!this.drag_ && this.deleteCondition_(e)) {
      const hit = this.hit_(e.pixel);
      if (hit && !hit.segment && this.remove_(hit, e)) return false;
      return true;
    }
    return super.handleEvent(e);
  }

  override handleMoveEvent(e: MapBrowserEvent<any>): void {
    if ((e.originalEvent as PointerEvent).pointerType === 'touch') return;
    const hovered = this.hit_(e.pixel);
    const unchanged = hovered?.coordinate.join() === this.hovered_?.coordinate.join();
    this.hovered_ = hovered;
    if (!unchanged) this.show_();
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (!this.condition_(e) || this.getPointerCount() > 1) return false;
    const hit = this.hit_(e.pixel);
    if (!hit) return false;
    this.hovered_ = hit;
    const insert = hit.segment && this.insertVertexCondition_(e) && !e.originalEvent.altKey;
    if (hit.segment && !insert) return false;

    this.grab_(hit, e.originalPixel);
    if (hit.segment) this.start_(e);
    this.show_();
    return true;
  }

  /** Starts a drag of the vertex or edge hit: copies the geometries it is part of. */
  private grab_(hit: Hit, pixel: number[]): void {
    const drag: Drag = {grabbed: hit, targets: [], copies: new Map(), pixel, vertical: null, changed: false};
    this.drag_ = drag;
    const copyOf = (feature: Feature) => {
      let copy = drag.copies.get(feature);
      if (!copy) drag.copies.set(feature, (copy = feature.getGeometry()!.clone()));
      return copy;
    };
    const original = partsOf(hit.feature.getGeometry())[hit.part].coords;
    const a = original[hit.index];
    const b = hit.segment ? original[hit.index + 1] : null;

    // the same vertex or edge of other features moves too, so that neighbours stay neighbours
    for (const feature of this.getFeatures_()) {
      partsOf(feature.getGeometry()).forEach((part, p) => {
        const {coords} = part;
        if (b) {
          for (let i = coords.length - 2; i >= 0; i--) {
            const [c, d] = [coords[i], coords[i + 1]];
            const forward = samePosition(c, a) && samePosition(d, b);
            if (part.kind === 'point' || !(forward || (samePosition(c, b) && samePosition(d, a)))) continue;
            const copy = partsOf(copyOf(feature))[p].coords;
            copy.splice(i + 1, 0, lerp(copy[i], copy[i + 1], forward ? hit.t : 1 - hit.t));
            drag.targets.push({feature, part: p, index: i + 1});
            this.splitSegments_.push([c, d]);
          }
        } else {
          coords.forEach((c, i) => {
            if (!samePosition(c, a)) return;
            copyOf(feature);
            drag.targets.push({feature, part: p, index: i});
            this.draggedVertices_.add(c);
          });
        }
      });
    }
  }

  override stopDown(handled: boolean): boolean {
    return handled;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    const drag = this.drag_;
    if (!drag) return;
    const map = e.map;
    const {surface} = drag.grabbed;
    const last = drag.pixel;
    drag.pixel = e.originalPixel;
    this.apply_(e, (next, vertex) => {
      if (surface.altitudeMode !== 'clampToGround' && this.verticalCondition_(e)) {
        drag.vertical ??= {pixel: last, z: vertex[2] ?? 0};
        next[2] = this.heightFor_(vertex, surface, drag.vertical.z, e.originalPixel[0] - drag.vertical.pixel[0], e.originalPixel[1] - drag.vertical.pixel[1]);
        return;
      }
      drag.vertical = null;
      let to: number[] | null = e.coordinate;
      // a vertex above the ground moves in the horizontal plane at its own height, unless it was snapped
      if (surface.altitudeMode !== 'clampToGround' && e.pixel === e.originalPixel) {
        to = map.getView().getGroundPointForPixel(e.pixel, heightAt(map, vertex, surface));
      }
      if (!to) return false;
      next[0] = to[0];
      next[1] = to[1];
    });
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    if (e.type === 'pointercancel') this.cancel_();
    else this.finish_(e);
    return false;
  }

  /** The grabbed vertex in its copy. */
  private grabbed_(): Target | undefined {
    const {targets, grabbed} = this.drag_!;
    return targets.find((t) => t.feature === grabbed.feature) ?? targets[0];
  }

  /** Changes the grabbed vertex (`change` returns false to leave it) and the vertices which move with it. */
  private apply_(e: MapBrowserEvent<any> | null, change: (next: Coordinate, vertex: Coordinate) => unknown): void {
    const drag = this.drag_!;
    const {feature, part, index} = this.grabbed_()!;
    const vertex = partsOf(drag.copies.get(feature)!)[part].coords[index];
    const next = vertex.slice();
    if (change(next, vertex) === false) return;
    this.start_(e);
    for (const t of drag.targets) {
      const coords = partsOf(drag.copies.get(t.feature)!)[t.part].coords;
      for (let i = 0; i < next.length; i++) coords[t.index][i] = next[i];
    }
    this.show_();
  }

  /** Writes the copies to the features. */
  private finish_(e: MapBrowserEvent<any> | null): void {
    const drag = this.drag_;
    if (!drag) return;
    const target = this.grabbed_();
    this.active_ = target ? {...target, surface: drag.grabbed.surface} : null;
    this.drag_ = null;
    this.draggedVertices_.clear();
    this.splitSegments_ = [];
    this.hovered_ = null;
    if (drag.changed) {
      setEdited(this.getMap(), drag.copies.keys(), false);
      for (const [feature, copy] of drag.copies) {
        write(feature.getGeometry()!, copy);
        feature.changed();
      }
      this.dispatchEvent(new ModifyEvent('modifyend', new Collection([...drag.copies.keys()]), e));
    }
    this.show_();
    this.updateHandle_();
  }

  // ---- height of the active vertex ---------------------------------------------------------------------------------

  private activeCoordinate_(): Coordinate | null {
    const active = this.active_;
    if (!active) return null;
    const {feature, part, index} = active;
    const editable = this.features_ ? this.features_.getArray().includes(feature) : this.source_!.hasFeature(feature);
    return (editable && partsOf(feature.getGeometry())[part]?.coords[index]) || null;
  }

  /** Grabs the active vertex to change its height. */
  private startLift_(): boolean {
    const coordinate = this.activeCoordinate_();
    const active = this.active_;
    const map = this.getMap();
    if (!coordinate || !map || this.drag_ || active!.surface.altitudeMode === 'clampToGround') return false;
    const {feature, surface, part, index} = active!;
    const pixel = toPixelOn(map, surface)(coordinate) ?? [0, 0];
    this.grab_({feature, surface, part, index, segment: false, t: 0, coordinate, distance: 0}, pixel);
    this.drag_!.vertical = {pixel, z: coordinate[2] ?? 0};
    return true;
  }

  /** Moves the grabbed vertex `dx`, `dy` px on the screen from where the height drag began. */
  private lift_(dx: number, dy: number): void {
    const drag = this.drag_;
    if (!drag?.vertical) return;
    const {z} = drag.vertical;
    this.apply_(null, (next, vertex) => (next[2] = this.heightFor_(vertex, drag.grabbed.surface, z, dx, dy)));
  }

  /** The height at which `vertex` is shown `dx`, `dy` px away from where it is shown at `start`. */
  private heightFor_(vertex: Coordinate, surface: Surface, start: number, dx: number, dy: number): number {
    const map = this.getMap()!;
    const toPixel = toPixelOn(map, surface);
    const at = (z: number) => toPixel([vertex[0], vertex[1], z]);
    // metres per pixel of a horizontal line at the view centre
    const metres = map.getView().getResolution()! * map.getUnitScale();
    const from = at(start);
    const above = at(start + 1);
    // seen from (nearly) straight above, a height hardly moves on the screen: then up is up
    if (!from || !above || pixelDistance(from, above) < 0.25 / metres) return start - dy * metres;
    const target = [from[0] + dx, from[1] + dy];
    let z = start;
    // a few Newton steps: in perspective, pixels per metre change with the height
    for (let i = 0; i < 4; i++) {
      const low = at(z);
      const high = at(z + 1);
      if (!low || !high) break;
      const up = [high[0] - low[0], high[1] - low[1]];
      z += ((target[0] - low[0]) * up[0] + (target[1] - low[1]) * up[1]) / (up[0] * up[0] + up[1] * up[1] || 1);
    }
    return z;
  }

  private updateHandle_(): void {
    const handle = this.handle_;
    if (!handle) return;
    const map = this.getMap();
    const drag = this.drag_;
    let vertex: Coordinate | null = null;
    let surface: Surface | null = null;
    if (drag) {
      const target = this.grabbed_();
      if (target) vertex = partsOf(drag.copies.get(target.feature)!)[target.part].coords[target.index];
      surface = drag.grabbed.surface;
    } else if ((vertex = this.activeCoordinate_())) {
      surface = this.active_!.surface;
    }
    const pixel = map && vertex && surface && surface.altitudeMode !== 'clampToGround' ? toPixelOn(map, surface)(vertex) : null;
    if (!pixel) return handle.hide();
    const height = vertex![2] ?? 0;
    const ground = map!.getElevation(vertex!);
    const above = surface!.altitudeMode === 'relativeToGround' ? height : ground === undefined ? undefined : height + surface!.heightOffset - ground;
    handle.show(pixel, height, above);
  }

  /** Removes the vertex under the pointer (or the one last pointed at); `false` if there is none or it has to stay. */
  removePoint(): boolean {
    const hit = this.hovered_;
    return !!hit && !hit.segment && !this.drag_ && this.remove_(hit, null);
  }

  // ---- internal ----------------------------------------------------------------------------------------------------

  private getFeatures_(): Feature[] {
    const all = this.features_ ? this.features_.getArray() : this.source_!.getFeatures();
    return all.filter((f) => f.getGeometry() && this.filter_(f));
  }

  /** The nearest vertex within the tolerance, else the nearest edge. */
  private hit_(pixel: number[]): Hit | null {
    const map = this.getMap();
    if (!map) return null;
    const layers = vectorLayers(map);
    let vertex: Hit | null = null;
    let edge: Hit | null = null;
    for (const feature of this.getFeatures_()) {
      const layer = layerOf(layers, feature);
      if (layer && !layer.getVisible()) continue;
      const surface = surfaceOf(layer);
      const toPixel = toPixelOn(map, surface);
      partsOf(feature.getGeometry()).forEach((part, p) => {
        const {coords} = part;
        coords.forEach((c, index) => {
          const at = toPixel(c);
          const distance = at ? pixelDistance(at, pixel) : Infinity;
          // later features are drawn on top: they win ties
          if (distance <= this.tolerance_ && (!vertex || distance <= vertex.distance)) {
            vertex = {feature, surface, part: p, index, segment: false, t: 0, coordinate: c, distance};
          }
        });
        if (part.kind === 'point') return;
        for (let index = 0; index + 1 < coords.length; index++) {
          const nearest = nearestOnSegment(pixel, coords[index], coords[index + 1], toPixel);
          if (nearest && nearest.distance <= this.tolerance_ && (!edge || nearest.distance <= edge.distance)) {
            edge = {feature, surface, part: p, index, segment: true, t: nearest.t, coordinate: lerp(coords[index], coords[index + 1], nearest.t), distance: nearest.distance};
          }
        }
      });
    }
    return vertex ?? edge;
  }

  private remove_(hit: Hit, e: MapBrowserEvent<any> | null): boolean {
    const position = hit.coordinate;
    const changes: Array<[Feature, Geometry]> = [];
    for (const feature of this.getFeatures_()) {
      const copy = feature.getGeometry()!.clone();
      let removed = false;
      for (const part of partsOf(copy)) {
        const {coords} = part;
        const closed = isClosed(part);
        const index = coords.findIndex((c) => samePosition(c, position));
        // a line keeps 2 vertices, a ring 3, points stay
        if (part.kind === 'point' || index < 0 || coords.length - (closed ? 1 : 0) <= (part.kind === 'line' ? 2 : 3)) continue;
        coords.splice(index, 1);
        if (closed && index === 0) coords[coords.length - 1] = coords[0].slice();
        removed = true;
      }
      if (removed) changes.push([feature, copy]);
    }
    if (!changes.length) return false;
    const features = new Collection(changes.map(([f]) => f));
    this.dispatchEvent(new ModifyEvent('modifystart', features, e));
    for (const [feature, copy] of changes) {
      write(feature.getGeometry()!, copy);
      feature.changed();
    }
    this.hovered_ = null;
    this.overlay_.clear();
    this.dispatchEvent(new ModifyEvent('modifyend', features, e));
    return true;
  }

  private start_(e: MapBrowserEvent<any> | null): void {
    const drag = this.drag_!;
    if (drag.changed) return;
    drag.changed = true;
    setEdited(this.getMap(), drag.copies.keys(), true);
    this.dispatchEvent(new ModifyEvent('modifystart', new Collection([...drag.copies.keys()]), e));
  }

  private cancel_(): void {
    if (this.drag_?.changed) setEdited(this.getMap(), this.drag_.copies.keys(), false);
    this.drag_ = null;
    this.hovered_ = null;
    this.handlingDownUpSequence = false;
    this.draggedVertices_.clear();
    this.splitSegments_ = [];
    this.overlay_.clear();
  }

  private show_(): void {
    const map = this.getMap();
    if (!map || !this.getActive()) return this.overlay_.clear();
    const layers = vectorLayers(map);
    const items: SketchItem[] = [];
    const drag = this.drag_;
    if (drag) {
      for (const [feature, geometry] of drag.copies) items.push({geometry, ...surfaceOf(layerOf(layers, feature))});
      const target = this.grabbed_();
      if (target) {
        const vertex = partsOf(drag.copies.get(target.feature)!)[target.part].coords[target.index];
        items.push(...this.marks_(vertex, drag.grabbed.surface));
      }
    } else {
      const active = this.activeCoordinate_();
      // the features being edited which keep heights: their vertices are marked, also the ones underground
      const edited = this.features_ ? this.getFeatures_() : active ? [this.active_!.feature] : [];
      let marks = 0;
      for (const feature of edited) {
        const layer = layerOf(layers, feature);
        const surface = surfaceOf(layer);
        if (surface.altitudeMode === 'clampToGround' || (layer && !layer.getVisible())) continue;
        const geometry = feature.getGeometry()!;
        items.push({geometry, ...surface});
        for (const {coords} of partsOf(geometry)) {
          for (const c of coords) if (marks++ < MAX_MARKS) items.push({geometry: new Point(c.slice()), ...surface});
        }
      }
      if (active) items.push(...this.marks_(active, this.active_!.surface));
      if (this.hovered_) items.push({geometry: new Point(this.hovered_.coordinate.slice()), ...this.hovered_.surface});
    }
    this.overlay_.show(items);
  }

  /** A vertex and, above or below the ground, a line down or up to it. */
  private marks_(vertex: Coordinate, surface: Surface): SketchItem[] {
    const items: SketchItem[] = [{geometry: new Point(vertex.slice()), ...surface}];
    if (surface.altitudeMode === 'clampToGround') return items;
    const ground = surface.altitudeMode === 'relativeToGround' ? 0 : this.getMap()!.getElevation(vertex);
    if (ground !== undefined) items.push({geometry: new LineString([vertex.slice(0, 3), [vertex[0], vertex[1], ground]]), ...surface});
    return items;
  }
}

/** Gives `geometry` the coordinates of its edited copy. */
function write(geometry: Geometry, copy: Geometry): void {
  if (geometry instanceof GeometryCollection && !(geometry instanceof Prism || geometry instanceof MultiPrism)) {
    geometry.getGeometries().forEach((g, i) => write(g, (copy as GeometryCollection).getGeometries()[i]));
    geometry.changed();
  } else if (partsOf(geometry).length) {
    geometry.setCoordinates(copy.getCoordinates());
  }
}
