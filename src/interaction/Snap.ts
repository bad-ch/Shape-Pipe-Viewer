import type Collection from '../Collection';
import BaseEvent from '../events/Event';
import type Feature from '../Feature';
import {boundingExtent, intersects, type Coordinate, type Extent} from '../extent';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import type VectorSource from '../source/Vector';
import {GROUND, layerOf, lerp, nearestOnSegment, partsOf, pixelDistance, surfaceOf, toPixelOn, vectorLayers, type Surface} from './editing';
import Interaction from './Interaction';
import Modify from './Modify';

export type SnapOptions = {
  /** Snap to the features of a source … */
  source?: VectorSource;
  /** … or of a collection. */
  features?: Collection<Feature> | Feature[];
  filter?: (feature: Feature) => boolean;
  vertex?: boolean;
  edge?: boolean;
  /** Also snap to where edges cross (default false). */
  intersection?: boolean;
  /** Default 10 px. */
  pixelTolerance?: number;
};

export type SnapResult = {
  vertex: Coordinate;
  vertexPixel: number[];
  feature: Feature;
  /** The edge snapped to, `null` for a vertex. */
  segment: [Coordinate, Coordinate] | null;
};

export class SnapEvent extends BaseEvent implements SnapResult {
  readonly vertex: Coordinate;
  readonly vertexPixel: number[];
  readonly feature: Feature;
  readonly segment: [Coordinate, Coordinate] | null;

  constructor(type: 'snap' | 'unsnap', result: SnapResult) {
    super(type);
    this.vertex = result.vertex;
    this.vertexPixel = result.vertexPixel;
    this.feature = result.feature;
    this.segment = result.segment;
  }
}

const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerdrag', 'pointerup', 'click', 'singleclick', 'dblclick'];

/**
 * `spv/interaction/Snap`: moves the pointer of the following interactions to vertices and edges nearby, measured on the
 * screen at the heights the layers show them. Add it after `Draw` and `Modify`: interactions added later come first.
 */
export default class Snap extends Interaction {
  private source_: VectorSource | null;
  private features_: Collection<Feature> | Feature[] | null;
  private added_ = new Set<Feature>();
  private filter_: (feature: Feature) => boolean;
  private vertex_: boolean;
  private edge_: boolean;
  private intersection_: boolean;
  private tolerance_: number;
  private snapped_: SnapResult | null = null;

  constructor(options: SnapOptions = {}) {
    super();
    this.source_ = options.source ?? null;
    this.features_ = options.features ?? null;
    this.filter_ = options.filter ?? (() => true);
    this.vertex_ = options.vertex !== false;
    this.edge_ = options.edge !== false;
    this.intersection_ = !!options.intersection;
    this.tolerance_ = options.pixelTolerance ?? 10;
  }

  /** Also snaps to `feature`. */
  addFeature(feature: Feature): void {
    this.added_.add(feature);
  }

  removeFeature(feature: Feature): void {
    this.added_.delete(feature);
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (!POINTER_EVENTS.includes(e.type)) return true;
    const {button, buttons, altKey, shiftKey} = e.originalEvent as PointerEvent;
    // rotating and tilting the map is not snapped
    if ((e.type === 'pointerdown' && button > 0) || (buttons ?? 0) & 6 || (altKey && shiftKey)) return true;
    const result = this.snapTo(e.pixel, e.map);
    if (result) {
      // panning uses the ground under the real pointer: read it before the event is moved
      void e.coordinate3D;
      e.coordinate = result.vertex.slice();
      e.pixel = result.vertexPixel;
      this.snapped_ = result;
      this.dispatchEvent(new SnapEvent('snap', result));
    } else if (this.snapped_) {
      this.dispatchEvent(new SnapEvent('unsnap', this.snapped_));
      this.snapped_ = null;
    }
    return true;
  }

  /** The vertex or edge within the tolerance of `pixel`, or `null`. Vertices come before crossings and edges. */
  snapTo(pixel: number[], map: SpvMap): SnapResult | null {
    const layers = vectorLayers(map);
    const sourceLayer = this.source_ ? layers.find((l) => l.getSource() === this.source_) : undefined;
    // the ground near the pointer: features lying on it and farther away need no test
    const t = this.tolerance_;
    const corners = [[-t, -t], [t, -t], [t, t], [-t, t]].map(([x, y]) => map.getCoordinateFromPixel([pixel[0] + x, pixel[1] + y]));
    const near: Extent | null = corners.every((c): c is Coordinate => !!c) ? boundingExtent(corners as Coordinate[]) : null;
    const modifies = map.getInteractions().getArray().filter((i): i is Modify => i instanceof Modify);
    const dragged = (c: Coordinate) => modifies.some((m) => m.isDragging(c));

    const features = new Set<Feature>(this.added_);
    if (this.source_) for (const f of this.source_.getFeatures()) features.add(f);
    if (this.features_) for (const f of Array.isArray(this.features_) ? this.features_ : this.features_.getArray()) features.add(f);

    type Found = SnapResult & {distance: number};
    let vertex: Found | null = null;
    let edge: Found | null = null;
    const edges: Array<{a: Coordinate; b: Coordinate; feature: Feature; surface: Surface}> = [];
    for (const feature of features) {
      const geometry = feature.getGeometry();
      if (!geometry || !this.filter_(feature)) continue;
      const surface = this.source_?.hasFeature(feature) ? surfaceOf(sourceLayer) : surfaceOf(layerOf(layers, feature));
      const onGround = surface.altitudeMode === 'clampToGround';
      if (onGround && near && !intersects(geometry.getExtent(), near)) continue;
      const toPixel = toPixelOn(map, surface);
      // the coordinate keeps its height only where the layer shows it
      const out = (c: Coordinate) => (onGround && surface === GROUND ? [c[0], c[1]] : c.slice());
      for (const part of partsOf(geometry)) {
        if (this.vertex_) {
          for (const c of part.coords) {
            const at = dragged(c) ? null : toPixel(c);
            const distance = at ? pixelDistance(at, pixel) : Infinity;
            if (distance <= t && (!vertex || distance < vertex.distance)) vertex = {vertex: out(c), vertexPixel: at!, feature, segment: null, distance};
          }
        }
        if (part.kind === 'point' || (!this.edge_ && !this.intersection_)) continue;
        for (let i = 0; i + 1 < part.coords.length; i++) {
          const [a, b] = [part.coords[i], part.coords[i + 1]];
          if (modifies.some((m) => m.isDraggingSegment(a, b))) continue;
          if (onGround && near && !intersects(boundingExtent([a, b]), near)) continue;
          const nearest = nearestOnSegment(pixel, a, b, toPixel);
          if (!nearest || nearest.distance > t) continue;
          edges.push({a, b, feature, surface});
          if (this.edge_ && (!edge || nearest.distance < edge.distance)) {
            const c = out(lerp(a, b, nearest.t));
            edge = {vertex: c, vertexPixel: toPixel(c) ?? nearest.pixel, feature, segment: [a, b], distance: nearest.distance};
          }
        }
      }
    }

    if (!vertex && this.intersection_) {
      for (let i = 0; i < edges.length; i++) {
        for (let j = i + 1; j < edges.length; j++) {
          const u = crossing(edges[i].a, edges[i].b, edges[j].a, edges[j].b);
          if (u === null) continue;
          const {a, b, feature, surface} = edges[i];
          const c = surface === GROUND ? lerp(a, b, u).slice(0, 2) : lerp(a, b, u);
          const at = toPixelOn(map, surface)(c);
          const distance = at ? pixelDistance(at, pixel) : Infinity;
          if (distance <= t && (!vertex || distance < vertex.distance)) vertex = {vertex: c, vertexPixel: at!, feature, segment: [a, b], distance};
        }
      }
    }
    const best = vertex ?? edge;
    if (!best) return null;
    const {distance: _, ...result} = best;
    return result;
  }
}

/** Fraction of `a`–`b` at which it crosses `c`–`d` in the plane; `null` if the segments only touch or miss. */
function crossing(a: Coordinate, b: Coordinate, c: Coordinate, d: Coordinate): number | null {
  const [rx, ry] = [b[0] - a[0], b[1] - a[1]];
  const [sx, sy] = [d[0] - c[0], d[1] - c[1]];
  const denominator = rx * sy - ry * sx;
  if (!denominator) return null;
  const u = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / denominator;
  const v = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / denominator;
  return u > 0 && u < 1 && v > 0 && v < 1 ? u : null;
}
