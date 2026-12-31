// Geometry side of the vector editing example: vertex operations, screen space hit tests, GeoJSON in/out and undo history.
import Feature from 'spv/Feature';
import GeoJSON from 'spv/format/GeoJSON';
import type {Coordinate} from 'spv/extent';
import type Geometry from 'spv/geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from 'spv/geom/geometries';
import {containsCoordinate} from './selection';

/** A run of vertices of a geometry. `coords` are the live arrays of the geometry: editing them edits the geometry. */
export type Part = {kind: 'point' | 'line' | 'ring'; coords: Coordinate[]};

/** Screen position of a map coordinate, `null` if it is behind the camera. */
export type ToPixel = (coordinate: Coordinate) => number[] | null;

export function partsOf(geometry: Geometry | undefined): Part[] {
  const part = (kind: Part['kind']) => (coords: Coordinate[]) => ({kind, coords});
  if (geometry instanceof Point) return [part('point')([geometry.getCoordinates()])];
  if (geometry instanceof MultiPoint) return [part('point')(geometry.getCoordinates())];
  if (geometry instanceof LineString) return [part('line')(geometry.getCoordinates())];
  if (geometry instanceof MultiLineString) return geometry.getCoordinates().map(part('line'));
  if (geometry instanceof Polygon) return geometry.getCoordinates().map(part('ring'));
  if (geometry instanceof MultiPolygon) return geometry.getCoordinates().flat().map(part('ring'));
  if (geometry instanceof GeometryCollection) return geometry.getGeometries().flatMap(partsOf);
  return [];
}

/** GeoJSON rings repeat their first position at the end. */
function isClosed({kind, coords}: Part): boolean {
  const first = coords[0];
  const last = coords[coords.length - 1];
  return kind === 'ring' && coords.length > 1 && first[0] === last[0] && first[1] === last[1];
}

/** Number of distinct vertices (without the closing position of a ring). */
export function vertexCount(part: Part): number {
  return part.coords.length - (isClosed(part) ? 1 : 0);
}

/** Moves a vertex in the plane; a height (Z) is kept. */
export function moveVertex(part: Part, index: number, [x, y]: Coordinate): void {
  const moved = isClosed(part) && index === 0 ? [part.coords[0], part.coords[part.coords.length - 1]] : [part.coords[index]];
  for (const c of moved) {
    c[0] = x;
    c[1] = y;
  }
}

/** Inserts a vertex at the fraction `t` of the segment starting at vertex `segment`; returns its index. */
export function insertVertex(part: Part, segment: number, t: number): number {
  const a = part.coords[segment];
  const b = part.coords[segment + 1];
  part.coords.splice(segment + 1, 0, a.map((v, i) => v + ((b[i] ?? v) - v) * t));
  return segment + 1;
}

/** Removes a vertex unless the part would become invalid (line: 2, ring: 3, multi point: 1 vertices). */
export function removeVertex(part: Part, index: number): boolean {
  if (vertexCount(part) <= {point: 1, line: 2, ring: 3}[part.kind]) return false;
  const closed = isClosed(part);
  part.coords.splice(index, 1);
  if (closed && index === 0) part.coords[part.coords.length - 1] = part.coords[0].slice();
  return true;
}

export function translate(geometry: Geometry, dx: number, dy: number): void {
  geometry.forEachCoordinate((c) => {
    c[0] += dx;
    c[1] += dy;
  });
}

/** Closed exterior ring of a drawn polygon, counterclockwise as GeoJSON (RFC 7946) wants it. */
export function closedRing(vertices: Coordinate[]): Coordinate[] {
  const ring = vertices.map((c) => c.slice());
  const area = ring.reduce((sum, [x, y], i) => sum + (x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y), 0);
  if (area < 0) ring.reverse();
  ring.push(ring[0].slice());
  return ring;
}

export function pixelDistance(a: number[], b: number[]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/**
 * A segment on screen. It is sampled because a straight line on the map is bent by the terrain; `t` is the fraction of
 * the segment on the map.
 */
export function sampleSegment(a: Coordinate, b: Coordinate, toPixel: ToPixel): Array<{t: number; pixel: number[] | null}> {
  const pa = toPixel(a);
  const pb = toPixel(b);
  const steps = pa && pb ? Math.min(16, Math.max(1, Math.ceil(pixelDistance(pa, pb) / 24))) : 1;
  return Array.from({length: steps + 1}, (_, i) => {
    const t = i / steps;
    return {t, pixel: i === 0 ? pa : i === steps ? pb : toPixel([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])};
  });
}

/** The point of a line or ring nearest to `pixel`. */
export function nearestOnPath(pixel: number[], coords: Coordinate[], toPixel: ToPixel): {distance: number; segment: number; t: number} | null {
  let best: {distance: number; segment: number; t: number} | null = null;
  for (let segment = 0; segment + 1 < coords.length; segment++) {
    const samples = sampleSegment(coords[segment], coords[segment + 1], toPixel);
    for (let i = 0; i + 1 < samples.length; i++) {
      const {pixel: p, t: t0} = samples[i];
      const {pixel: q, t: t1} = samples[i + 1];
      if (!p || !q) continue;
      const dx = q[0] - p[0];
      const dy = q[1] - p[1];
      const u = Math.max(0, Math.min(1, ((pixel[0] - p[0]) * dx + (pixel[1] - p[1]) * dy) / (dx * dx + dy * dy || 1)));
      const distance = pixelDistance(pixel, [p[0] + dx * u, p[1] + dy * u]);
      if (!best || distance < best.distance) best = {distance, segment, t: t0 + (t1 - t0) * u};
    }
  }
  return best;
}

/** The feature at a pixel: points before lines and outlines before polygon interiors (the smallest first). */
export function featureAt(features: Feature[], pixel: number[], coordinate: Coordinate | null, toPixel: ToPixel, tolerance: number): Feature | null {
  let best: {feature: Feature; rank: number; value: number} | null = null;
  const offer = (feature: Feature, rank: number, value: number) => {
    // later features are drawn on top, they win ties
    if (!best || rank < best.rank || (rank === best.rank && value <= best.value)) best = {feature, rank, value};
  };
  for (const feature of features) {
    for (const part of partsOf(feature.getGeometry())) {
      if (part.kind === 'point') {
        for (const c of part.coords) {
          const p = toPixel(c);
          if (p && pixelDistance(p, pixel) <= tolerance + 2) offer(feature, 0, pixelDistance(p, pixel));
        }
      } else {
        const hit = nearestOnPath(pixel, part.coords, toPixel);
        if (hit && hit.distance <= tolerance) offer(feature, part.kind === 'line' ? 1 : 2, hit.distance);
      }
    }
    if (coordinate && containsCoordinate(feature, coordinate)) {
      const [minX, minY, maxX, maxY] = feature.getGeometry()!.getExtent();
      offer(feature, 3, (maxX - minX) * (maxY - minY));
    }
  }
  return (best as {feature: Feature} | null)?.feature ?? null;
}

const GEOJSON_TYPES = ['FeatureCollection', 'Feature', 'Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'];

/** Parses a GeoJSON text into features in EPSG:3857; throws an `Error` with a readable message. */
export function readGeoJSON(text: string): Feature[] {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('not valid JSON');
  }
  if (!GEOJSON_TYPES.includes(json?.type)) throw new Error('not a GeoJSON object');
  const format = new GeoJSON();
  const projection = format.readProjection(json);
  let features: Feature[];
  try {
    features = format.readFeatures(json);
    for (const feature of features) {
      const geometry = feature.getGeometry();
      if (!geometry) continue;
      geometry.transform(projection, 'EPSG:4326');
      geometry.forEachCoordinate(([x, y]) => {
        if (!(Math.abs(x) <= 180 && Math.abs(y) < 90)) throw new RangeError();
      });
      geometry.transform('EPSG:4326', 'EPSG:3857');
    }
  } catch (error) {
    throw new Error(error instanceof RangeError ? 'coordinates are not longitude/latitude (WGS 84)' : 'invalid geometry');
  }
  // a source skips features with an id it already has
  const ids = new Set<string | number>();
  for (const feature of features) {
    const id = feature.getId();
    if (id === undefined) continue;
    if (ids.has(id)) feature.setId(undefined);
    else ids.add(id);
  }
  return features;
}

/** Features as a GeoJSON FeatureCollection in longitude/latitude, rounded to 7 decimals (about 1 cm). */
export function writeGeoJSON(features: Feature[]): string {
  const json = new GeoJSON().writeFeaturesObject(features, {featureProjection: 'EPSG:3857', dataProjection: 'EPSG:4326'});
  return JSON.stringify(json, (key, value) => (key === 'coordinates' ? round(value) : value), 2);
}

function round(value: any): any {
  return Array.isArray(value) ? value.map(round) : Math.round(value * 1e7) / 1e7;
}

export function cloneFeatures(features: Feature[]): Feature[] {
  return features.map((f) => f.clone());
}

/** Undo and redo stacks of states. `push` the state before a change. */
export class History<T> {
  private undo_: T[] = [];
  private redo_: T[] = [];
  private limit_: number;

  constructor(limit = 50) {
    this.limit_ = limit;
  }

  get canUndo(): boolean {
    return this.undo_.length > 0;
  }
  get canRedo(): boolean {
    return this.redo_.length > 0;
  }

  push(state: T): void {
    this.undo_.push(state);
    if (this.undo_.length > this.limit_) this.undo_.shift();
    this.redo_ = [];
  }

  /** The previous state; `current` can be redone. */
  undo(current: T): T | undefined {
    const state = this.undo_.pop();
    if (state !== undefined) this.redo_.push(current);
    return state;
  }

  redo(current: T): T | undefined {
    const state = this.redo_.pop();
    if (state !== undefined) this.undo_.push(current);
    return state;
  }
}
