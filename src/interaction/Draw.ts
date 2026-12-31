import Collection from '../Collection';
import BaseEvent from '../events/Event';
import {noModifierKeys, primaryAction, shiftKeyOnly, type Condition} from '../events/condition';
import Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {SketchOverlay, type SketchItem} from '../layer/Sketch';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import type Projection from '../proj/Projection';
import type VectorSource from '../source/Vector';
import type {StyleLike} from '../style/Style';
import {GROUND, pixelDistance, toPixelOn, type Surface} from './editing';
import PointerInteraction from './Pointer';

export type DrawType = 'Point' | 'LineString' | 'Polygon' | 'MultiPoint' | 'MultiLineString' | 'MultiPolygon' | 'Circle';

/**
 * Builds or updates the geometry of the feature being drawn. `coordinates` is a position (points), a list of positions
 * (lines), a list with one open ring (polygons) or `[centre, end]` (circles).
 */
export type GeometryFunction = (coordinates: any, geometry: any, projection: Projection) => Geometry;

export type DrawOptions = {
  type: DrawType;
  /** Source the drawn features are added to. */
  source?: VectorSource;
  /** Collection the drawn features are added to. */
  features?: Collection<Feature>;
  /** Style of the sketch. */
  style?: StyleLike | null;
  /** Which pointer events add vertices (default: without modifier keys). */
  condition?: Condition;
  finishCondition?: Condition;
  /** A pointer which moved farther (px) while down was panning, not clicking (default 6). */
  clickTolerance?: number;
  /** A click this close (px) to the last or (polygons) first vertex finishes the shape (default 12). */
  snapTolerance?: number;
  minPoints?: number;
  maxPoints?: number;
  /** Draw lines, polygons and circles by dragging. */
  freehand?: boolean;
  /** Draw by dragging while this holds (default: Shift). */
  freehandCondition?: Condition;
  /** For `'Circle'` the default makes a polygon of 64 corners; see also {@link createBox}. */
  geometryFunction?: GeometryFunction;
  geometryName?: string;
  /** `'XYZ'` stores the height of the ground as Z, for `Vector3DLayer`s with `altitudeMode: 'absolute'`. */
  geometryLayout?: 'XY' | 'XYZ';
  /** Keep `click` and `singleclick` events from the other interactions. */
  stopClick?: boolean;
};

export class DrawEvent extends BaseEvent {
  constructor(type: 'drawstart' | 'drawend' | 'drawabort', readonly feature: Feature) {
    super(type);
  }
}

const closed = (ring: Coordinate[]): Coordinate[] => (ring.length ? [...ring, ring[0].slice()] : ring);

/** A regular polygon around the first position which goes through the second one (a circle with many sides). */
export function createRegularPolygon(sides = 64, angle?: number): GeometryFunction {
  return ([center, end]: Coordinate[], geometry: Polygon | undefined) => {
    const radius = Math.hypot(end[0] - center[0], end[1] - center[1]);
    const start = angle ?? Math.atan2(end[1] - center[1], end[0] - center[0]);
    const ring = Array.from({length: sides}, (_, i) => {
      const a = start + (2 * Math.PI * i) / sides;
      const c = [center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)];
      if (center.length > 2) c.push(center[2]);
      return c;
    });
    if (!geometry) return new Polygon([closed(ring)]);
    geometry.setCoordinates([closed(ring)]);
    return geometry;
  };
}

/** A rectangle along the axes of the projection, from corner to corner (draw with `type: 'Circle'`). */
export function createBox(): GeometryFunction {
  return ([a, b]: Coordinate[], geometry: Polygon | undefined) => {
    const at = (x: number, y: number) => (a.length > 2 ? [x, y, a[2]] : [x, y]);
    const x = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
    const y = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    const ring = closed([at(x[0], y[0]), at(x[1], y[0]), at(x[1], y[1]), at(x[0], y[1])]);
    if (!geometry) return new Polygon([ring]);
    geometry.setCoordinates([ring]);
    return geometry;
  };
}

/**
 * `spv/interaction/Draw`: click to add vertices; click the last vertex (or double click) to finish a line, the first one
 * to close a polygon. Dragging still pans. The sketch is three.js geometry on the terrain.
 */
export default class Draw extends PointerInteraction {
  private type_: DrawType;
  private source_: VectorSource | null;
  private features_: Collection<Feature> | null;
  private condition_: Condition;
  private finishCondition_: Condition;
  private freehandCondition_: Condition;
  private freehandAlways_: boolean;
  private clickTolerance_: number;
  private snapTolerance_: number;
  private minPoints_: number;
  private maxPoints_: number;
  private geometryFunction_: GeometryFunction | undefined;
  private geometryName_: string | undefined;
  private withZ_: boolean;
  private stopClick_: boolean;
  private overlay_: SketchOverlay;
  /** The fixed vertices of the shape being drawn. */
  private vertices_: Coordinate[] = [];
  private cursor_: Coordinate | null = null;
  private feature_: Feature | null = null;
  private downPixel_: number[] | null = null;
  private freehand_ = false;

  constructor(options: DrawOptions) {
    super();
    this.type_ = options.type;
    this.source_ = options.source ?? null;
    this.features_ = options.features ?? null;
    this.condition_ = options.condition ?? noModifierKeys;
    this.finishCondition_ = options.finishCondition ?? (() => true);
    this.freehandAlways_ = !!options.freehand;
    this.freehandCondition_ = options.freehandCondition ?? shiftKeyOnly;
    this.clickTolerance_ = options.clickTolerance ?? 6;
    this.snapTolerance_ = options.snapTolerance ?? 12;
    const polygon = this.type_ === 'Polygon' || this.type_ === 'MultiPolygon';
    this.minPoints_ = Math.max(options.minPoints ?? 0, polygon ? 3 : 2);
    this.maxPoints_ = options.maxPoints ?? Infinity;
    this.geometryFunction_ = options.geometryFunction ?? (this.type_ === 'Circle' ? createRegularPolygon() : undefined);
    this.geometryName_ = options.geometryName;
    this.withZ_ = options.geometryLayout === 'XYZ';
    this.stopClick_ = !!options.stopClick;
    this.overlay_ = new SketchOverlay(options.style);
    this.addChangeListener('active', () => {
      if (!this.getActive()) {
        this.abortDrawing();
        this.handlingDownUpSequence = false;
      }
    });
  }

  override setMap(map: SpvMap | null): void {
    if (!map) this.abortDrawing();
    super.setMap(map);
    this.overlay_.setMap(map);
  }

  getOverlay(): SketchOverlay {
    return this.overlay_;
  }

  /** The feature being drawn, or `null`. */
  getSketchFeature(): Feature | null {
    return this.feature_;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (e.type === 'dblclick') {
      e.preventDefault(); // no zoom while drawing
      return false;
    }
    if (this.stopClick_ && (e.type === 'click' || e.type === 'singleclick')) return false;
    return super.handleEvent(e);
  }

  override stopDown(handled: boolean): boolean {
    // else the pointer also goes to the navigation, so that dragging pans
    return handled && this.freehand_;
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    const lines = this.type_ !== 'Point' && this.type_ !== 'MultiPoint';
    const freehand = lines && (this.freehandCondition_(e) || (this.freehandAlways_ && this.condition_(e)));
    if (!primaryAction(e) || this.getPointerCount() > 1 || !(freehand || this.condition_(e))) return false;
    this.downPixel_ = e.originalPixel;
    this.freehand_ = freehand && !this.vertices_.length;
    if (this.freehand_) {
      const c = this.coordinateOf_(e);
      if (!c) return false;
      this.start_(c);
    }
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    if (this.getPointerCount() > 1) {
      this.downPixel_ = null; // a pinch, not a click
      return;
    }
    const c = this.coordinateOf_(e);
    if (!c) return;
    if (this.freehand_) {
      const last = this.pixelOf_(this.vertices_[this.vertices_.length - 1]);
      if (this.type_ !== 'Circle' && (!last || pixelDistance(last, e.pixel) >= 4)) this.vertices_.push(c);
    }
    this.cursor_ = c;
    this.update_();
  }

  override handleMoveEvent(e: MapBrowserEvent<any>): void {
    if ((e.originalEvent as PointerEvent).pointerType === 'touch') return;
    this.cursor_ = this.coordinateOf_(e);
    this.update_();
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    const down = this.downPixel_;
    this.downPixel_ = null;
    if (this.freehand_) {
      this.freehand_ = false;
      const end = this.coordinateOf_(e);
      if (this.type_ === 'Circle' && end) this.vertices_.push(end);
      this.cursor_ = null;
      if (e.type === 'pointerup' && this.vertices_.length >= (this.type_ === 'Circle' ? 2 : this.minPoints_)) this.finishDrawing();
      else this.abortDrawing();
    } else if (down && e.type === 'pointerup' && pixelDistance(down, e.originalPixel) <= this.clickTolerance_) {
      this.click_(e);
    }
    return false;
  }

  /** Adds vertices as if they were clicked. */
  appendCoordinates(coordinates: Coordinate[]): void {
    for (const c of coordinates) {
      if (this.vertices_.length) this.vertices_.push(c.slice());
      else this.start_(c.slice());
    }
    this.update_();
  }

  removeLastPoint(): void {
    this.vertices_.pop();
    if (!this.vertices_.length) this.abortDrawing();
    else this.update_();
  }

  /** Stops drawing and drops the sketch. */
  abortDrawing(): void {
    const feature = this.feature_;
    this.reset_();
    if (feature) this.dispatchEvent(new DrawEvent('drawabort', feature));
  }

  /** Ends the shape with the vertices clicked so far; without enough of them it is dropped. */
  finishDrawing(): void {
    const feature = this.feature_;
    if (!feature) return;
    const needed = this.type_ === 'Point' || this.type_ === 'MultiPoint' ? 1 : this.type_ === 'Circle' ? 2 : this.minPoints_;
    if (this.vertices_.length < needed) {
      this.abortDrawing();
      return;
    }
    this.setGeometry_(feature, this.vertices_);
    this.reset_();
    // as in OpenLayers: listeners of `drawend` see the feature before it is in the source
    this.dispatchEvent(new DrawEvent('drawend', feature));
    this.features_?.push(feature);
    this.source_?.addFeature(feature);
  }

  private click_(e: MapBrowserEvent<any>): void {
    const c = this.coordinateOf_(e);
    if (!c) return;
    const near = (vertex: Coordinate) => {
      const pixel = this.pixelOf_(vertex);
      return !!pixel && pixelDistance(pixel, e.pixel) <= this.snapTolerance_;
    };
    const n = this.vertices_.length;
    if (this.type_ === 'Point' || this.type_ === 'MultiPoint') {
      this.start_(c);
      if (this.finishCondition_(e)) this.finishDrawing();
      return;
    }
    if (!n) {
      this.start_(c);
      this.update_();
      return;
    }
    if (this.type_ === 'Circle') {
      this.vertices_.push(c);
      if (this.finishCondition_(e)) this.finishDrawing();
      else this.vertices_.pop();
      return;
    }
    const polygon = this.type_ === 'Polygon' || this.type_ === 'MultiPolygon';
    // a click on the last vertex (the second of a double click) or on the first corner ends the shape
    if (near(this.vertices_[n - 1]) || (polygon && n >= this.minPoints_ && near(this.vertices_[0]))) {
      if (n >= this.minPoints_ && this.finishCondition_(e)) this.finishDrawing();
      return;
    }
    this.vertices_.push(c);
    if (this.vertices_.length >= this.maxPoints_) this.finishDrawing();
    else this.update_();
  }

  private start_(c: Coordinate): void {
    this.vertices_ = [c];
    this.cursor_ = null;
    this.feature_ = new Feature();
    if (this.geometryName_) this.feature_.setGeometryName(this.geometryName_);
    this.setGeometry_(this.feature_, this.vertices_);
    this.dispatchEvent(new DrawEvent('drawstart', this.feature_));
  }

  private reset_(): void {
    this.vertices_ = [];
    this.feature_ = null;
    this.freehand_ = false;
    this.overlay_.clear();
  }

  private coordinateOf_(e: MapBrowserEvent<any>): Coordinate | null {
    const c = e.coordinate;
    if (!c) return null;
    if (!this.withZ_) return [c[0], c[1]];
    return [c[0], c[1], c[2] ?? e.map.getElevation(c) ?? e.coordinate3D?.[2] ?? 0];
  }

  private surface_(): Surface {
    return this.withZ_ ? {altitudeMode: 'absolute', heightOffset: 0} : GROUND;
  }

  private pixelOf_(c: Coordinate): number[] | null {
    return toPixelOn(this.getMap()!, this.surface_())(c);
  }

  /** Gives the sketch feature the geometry of `vertices` (at least one). */
  private setGeometry_(feature: Feature, vertices: Coordinate[]): void {
    const v = vertices.map((c) => c.slice());
    let coordinates: any;
    if (this.type_ === 'Point' || this.type_ === 'MultiPoint') coordinates = v[0];
    else if (this.type_ === 'Circle') coordinates = [v[0], v[v.length - 1]];
    else if (this.type_ === 'Polygon' || this.type_ === 'MultiPolygon') coordinates = [v];
    else coordinates = v;

    let geometry = feature.getGeometry() as any;
    if (this.geometryFunction_) {
      const next = this.geometryFunction_(coordinates, geometry, this.getMap()!.getView().getProjection());
      if (next !== geometry) feature.setGeometry(next);
      return;
    }
    const value =
      this.type_ === 'Polygon' ? [closed(v)]
      : this.type_ === 'MultiPolygon' ? [[closed(v)]]
      : this.type_ === 'MultiPoint' ? [v[0]]
      : this.type_ === 'MultiLineString' ? [v]
      : coordinates;
    if (geometry) {
      geometry.setCoordinates(value);
      return;
    }
    const Type = {Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon}[this.type_ as Exclude<DrawType, 'Circle'>];
    geometry = new (Type as new (coordinates: any) => Geometry)(value);
    feature.setGeometry(geometry);
  }

  /** Shows the shape up to the pointer. */
  private update_(): void {
    const feature = this.feature_;
    const cursor = this.cursor_;
    const surface = this.surface_();
    const items: SketchItem[] = [];
    if (feature) {
      const vertices = cursor && this.type_ !== 'Point' && this.type_ !== 'MultiPoint' ? [...this.vertices_, cursor] : this.vertices_;
      if (vertices.length > 1) {
        this.setGeometry_(feature, vertices);
        items.push({geometry: feature.getGeometry()!, ...surface});
      }
      // the clicked vertices; freehand shapes have too many of them to mark
      if (!this.freehand_) for (const v of this.vertices_) items.push({geometry: new Point(v.slice()), ...surface});
    }
    if (cursor) items.push({geometry: new Point(cursor.slice()), ...surface});
    this.overlay_.show(items);
  }
}
