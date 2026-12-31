// Selecting vector features: a selection model and the geometric hit tests behind clicking and box selection.
import type Feature from 'spv/Feature';
import type {Coordinate, Extent} from 'spv/extent';
import {boundingExtent} from 'spv/extent';
import type Geometry from 'spv/geom/Geometry';
import {GeometryCollection, MultiPolygon, Polygon} from 'spv/geom/geometries';
import {getTransform} from 'spv/proj';

/** Ordered set of selected features. Every change notifies the listeners once, however many features it affects. */
export class FeatureSelection {
  private features_ = new Set<Feature>();
  private listeners_: Array<() => void> = [];

  onChange(listener: () => void): void {
    this.listeners_.push(listener);
  }

  getArray(): Feature[] {
    return [...this.features_];
  }

  get size(): number {
    return this.features_.size;
  }

  has(feature: Feature): boolean {
    return this.features_.has(feature);
  }

  set(features: Feature[]): void {
    if (features.length === this.size && features.every((f) => this.has(f))) return;
    this.features_ = new Set(features);
    this.changed_();
  }

  add(features: Feature[]): void {
    const before = this.size;
    for (const f of features) this.features_.add(f);
    if (this.size !== before) this.changed_();
  }

  remove(feature: Feature): void {
    if (this.features_.delete(feature)) this.changed_();
  }

  toggle(feature: Feature): void {
    if (!this.features_.delete(feature)) this.features_.add(feature);
    this.changed_();
  }

  clear(): void {
    this.set([]);
  }

  private changed_(): void {
    for (const l of this.listeners_) l();
  }
}

/** Polygons (arrays of rings, the first one is the exterior) of a geometry. */
function polygonsOf(geometry: Geometry | undefined): Coordinate[][][] {
  if (geometry instanceof Polygon) return [geometry.getCoordinates()];
  if (geometry instanceof MultiPolygon) return geometry.getCoordinates();
  if (geometry instanceof GeometryCollection) return geometry.getGeometries().flatMap(polygonsOf);
  return [];
}

/** Even-odd rule over all rings, so that holes are outside. */
function inRings(rings: Coordinate[][], [x, y]: Coordinate): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function segmentsCross(a: Coordinate, b: Coordinate, c: Coordinate, d: Coordinate): boolean {
  const side = (p: Coordinate, q: Coordinate, r: Coordinate) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

export function containsCoordinate(feature: Feature, coordinate: Coordinate): boolean {
  return polygonsOf(feature.getGeometry()).some((rings) => inRings(rings, coordinate));
}

/** Whether the feature overlaps the closed `ring` (the ground footprint of a selection box). */
export function intersectsRing(feature: Feature, ring: Coordinate[]): boolean {
  const box: Extent = boundingExtent(ring);
  const extent = feature.getGeometry()?.getExtent();
  if (!extent || extent[0] > box[2] || extent[2] < box[0] || extent[1] > box[3] || extent[3] < box[1]) return false;
  return polygonsOf(feature.getGeometry()).some(
    (rings) =>
      // the box lies (partly) inside the polygon, the polygon inside the box, or their outlines cross
      ring.some((c) => inRings(rings, c)) ||
      rings[0].some((c) => inRings([ring], c)) ||
      rings.some((r) => r.some((a, i) => i > 0 && ring.some((c, k) => segmentsCross(r[i - 1], a, c, ring[(k + 1) % ring.length])))),
  );
}

const areas = new WeakMap<Feature, number>();

/** Area in m² of a feature in EPSG:3857, measured in the equal-scale Swiss projection LV95. */
export function areaOf(feature: Feature): number {
  let area = areas.get(feature);
  if (area === undefined) {
    const toLV95 = getTransform('EPSG:3857', 'EPSG:2056');
    const ringArea = (ring: Coordinate[]) => {
      const p = ring.map((c) => toLV95([c[0], c[1]]));
      return Math.abs(p.reduce((sum, [x, y], i) => sum + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0)) / 2;
    };
    area = polygonsOf(feature.getGeometry()).reduce((sum, [outer, ...holes]) => sum + ringArea(outer) - holes.reduce((s, h) => s + ringArea(h), 0), 0);
    areas.set(feature, area);
  }
  return area;
}
