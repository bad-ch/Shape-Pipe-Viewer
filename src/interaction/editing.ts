// Shared by the Draw, Modify, Select and Snap interactions: the vertices of geometries, the heights the layers show them
// at and hit tests on the screen, where a straight line on the map is bent by the terrain.
import type Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {MultiPolyhedron, MultiPrism, Polyhedron, Prism} from '../geom/solids';
import VectorLayer from '../layer/Vector';
import Vector3DLayer, {type AltitudeMode} from '../layer/Vector3D';
import type SpvMap from '../Map';

/** A run of vertices of a geometry. `coords` are the live arrays of the geometry. */
export type Part = {kind: 'point' | 'line' | 'ring'; coords: Coordinate[]};

/** Solids (polyhedra, prisms) have no parts: their faces cannot be edited one vertex at a time. */
export function partsOf(geometry: Geometry | undefined): Part[] {
  const part = (kind: Part['kind']) => (coords: Coordinate[]): Part => ({kind, coords});
  if (geometry instanceof Polyhedron || geometry instanceof MultiPolyhedron || geometry instanceof Prism || geometry instanceof MultiPrism) return [];
  if (geometry instanceof Point) return [part('point')([geometry.getCoordinates()])];
  if (geometry instanceof MultiPoint) return [part('point')(geometry.getCoordinates())];
  if (geometry instanceof LineString) return [part('line')(geometry.getCoordinates())];
  if (geometry instanceof MultiLineString) return geometry.getCoordinates().map(part('line'));
  if (geometry instanceof Polygon) return geometry.getCoordinates().map(part('ring'));
  if (geometry instanceof MultiPolygon) return geometry.getCoordinates().flat().map(part('ring'));
  if (geometry instanceof GeometryCollection) return geometry.getGeometries().flatMap(partsOf);
  return [];
}

export const samePosition = (a: Coordinate, b: Coordinate): boolean => a[0] === b[0] && a[1] === b[1] && (a[2] ?? 0) === (b[2] ?? 0);

/** Whether the last position of a ring repeats the first one. */
export function isClosed({kind, coords}: Part): boolean {
  return kind === 'ring' && coords.length > 1 && samePosition(coords[0], coords[coords.length - 1]);
}

export const lerp = (a: Coordinate, b: Coordinate, t: number): Coordinate => a.map((v, i) => v + ((b[i] ?? v) - v) * t);

export const pixelDistance = (a: number[], b: number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---- editing state -------------------------------------------------------------------------------------------------

/** Features whose shape is being dragged: their geometry is the old one until the pointer is released. */
const edited = new WeakSet<Feature>();

export const isEdited = (feature: Feature): boolean => edited.has(feature);

/** Marks features as being dragged and tells the map (`editchange`), so that highlights of the old shape are hidden. */
export function setEdited(map: SpvMap | null, features: Iterable<Feature>, on: boolean): void {
  for (const feature of features) {
    if (on) edited.add(feature);
    else edited.delete(feature);
  }
  map?.dispatchEvent('editchange');
}

// ---- heights -------------------------------------------------------------------------------------------------------

export type VectorLayerLike = VectorLayer<any> | Vector3DLayer<any>;

/** How a layer reads the heights of its features; draped layers lie on the ground. */
export type Surface = {altitudeMode: AltitudeMode; heightOffset: number};

export const GROUND: Surface = {altitudeMode: 'clampToGround', heightOffset: 0};

export function surfaceOf(layer: VectorLayerLike | null | undefined): Surface {
  return layer instanceof Vector3DLayer ? {altitudeMode: layer.getAltitudeMode(), heightOffset: layer.getHeightOffset()} : GROUND;
}

/** Height (m) at which `coordinate` is shown. */
export function heightAt(map: SpvMap, coordinate: Coordinate, {altitudeMode, heightOffset}: Surface): number {
  const ground = altitudeMode === 'absolute' ? 0 : (map.getElevation(coordinate) ?? map.getView().getCenterElevation());
  return ground + (altitudeMode === 'clampToGround' ? 0 : (coordinate[2] ?? 0)) + heightOffset;
}

/** Screen position of a map coordinate, `null` if it is behind the camera. */
export type ToPixel = (coordinate: Coordinate) => number[] | null;

export function toPixelOn(map: SpvMap, surface: Surface): ToPixel {
  return (c) => map.getPixelFromCoordinate([c[0], c[1], heightAt(map, c, surface)]);
}

export function vectorLayers(map: SpvMap): VectorLayerLike[] {
  return map.getAllLayers().filter((l): l is VectorLayerLike => l instanceof VectorLayer || l instanceof Vector3DLayer);
}

/** The layer which shows a feature (a visible one if there are several). */
export function layerOf(layers: VectorLayerLike[], feature: Feature): VectorLayerLike | undefined {
  const holding = layers.filter((l) => l.getSource()?.hasFeature(feature));
  return holding.find((l) => l.getVisible()) ?? holding[0];
}

// ---- hit tests -----------------------------------------------------------------------------------------------------

/** A segment on screen; `t` is the fraction of the segment on the map. */
export function sampleSegment(a: Coordinate, b: Coordinate, toPixel: ToPixel): Array<{t: number; pixel: number[] | null}> {
  const pa = toPixel(a);
  const pb = toPixel(b);
  const steps = pa && pb ? Math.min(16, Math.max(1, Math.ceil(pixelDistance(pa, pb) / 24))) : 1;
  return Array.from({length: steps + 1}, (_, i) => {
    const t = i / steps;
    return {t, pixel: i === 0 ? pa : i === steps ? pb : toPixel(lerp(a, b, t))};
  });
}

/** The point of the segment `a`–`b` nearest to `pixel`. */
export function nearestOnSegment(pixel: number[], a: Coordinate, b: Coordinate, toPixel: ToPixel): {distance: number; t: number; pixel: number[]} | null {
  let best: {distance: number; t: number; pixel: number[]} | null = null;
  const samples = sampleSegment(a, b, toPixel);
  for (let i = 0; i + 1 < samples.length; i++) {
    const {pixel: p, t: t0} = samples[i];
    const {pixel: q, t: t1} = samples[i + 1];
    if (!p || !q) continue;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const u = Math.max(0, Math.min(1, ((pixel[0] - p[0]) * dx + (pixel[1] - p[1]) * dy) / (dx * dx + dy * dy || 1)));
    const at = [p[0] + dx * u, p[1] + dy * u];
    const distance = pixelDistance(pixel, at);
    if (!best || distance < best.distance) best = {distance, t: t0 + (t1 - t0) * u, pixel: at};
  }
  return best;
}

/** Even-odd rule over all rings, so that holes are outside. */
export function inRings(rings: number[][][], [x, y]: number[]): boolean {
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
