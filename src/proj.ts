import type {Coordinate, Extent} from './extent';
import {applyTransform} from './extent';
import {METERS_PER_UNIT} from './proj/Units';
import Projection from './proj/Projection';
import {PROJECTIONS as EPSG3857_PROJECTIONS, fromEPSG4326, toEPSG4326, RADIUS} from './proj/epsg3857';
import {PROJECTIONS as EPSG4326_PROJECTIONS} from './proj/epsg4326';

export {Projection};
export type ProjectionLike = Projection | string | undefined;
export type TransformFunction = (input: number[], output?: number[], dimension?: number, stride?: number) => number[];

const projections = new Map<string, Projection>();
const transforms = new Map<string, Map<string, TransformFunction>>();

/** Hook used by `spv/proj/proj4` to resolve unknown codes lazily. */
let projectionLookup: ((code: string) => Projection | null) | null = null;
export function setProjectionLookup(fn: ((code: string) => Projection | null) | null): void {
  projectionLookup = fn;
}

export function cloneTransform(input: number[], output?: number[]): number[] {
  if (output !== undefined) {
    for (let i = 0; i < input.length; ++i) output[i] = input[i];
    return output;
  }
  return input.slice();
}

export function identityTransform(input: number[], output?: number[]): number[] {
  if (output !== undefined && input !== output) {
    for (let i = 0; i < input.length; ++i) output[i] = input[i];
    return output;
  }
  return input;
}

export function normalizeCode(code: string): string {
  let m = /^urn:(?:x-)?ogc:def:crs:EPSG:(?:[\d.]*:)?:?(\d+)$/i.exec(code);
  if (m) return 'EPSG:' + m[1];
  m = /^http:\/\/www\.opengis\.net\/def\/crs\/EPSG\/0\/(\d+)$/i.exec(code);
  if (m) return 'EPSG:' + m[1];
  m = /^(?:epsg:)(\d+)$/i.exec(code);
  if (m) return 'EPSG:' + m[1];
  return code;
}

export function addProjection(projection: Projection): void {
  projections.set(projection.getCode(), projection);
  addTransformInternal(projection, projection, cloneTransform);
}

export function addProjections(list: Projection[]): void {
  list.forEach(addProjection);
}

export function get(projectionLike: ProjectionLike): Projection | null {
  if (projectionLike === undefined) {
    return null;
  }
  if (typeof projectionLike !== 'string') {
    return projectionLike;
  }
  const direct = projections.get(projectionLike);
  if (direct) return direct;
  const code = normalizeCode(projectionLike);
  const projection = projections.get(code);
  if (projection) return projection;
  return projectionLookup ? projectionLookup(code) : null;
}

export function clearAllProjections(): void {
  projections.clear();
  transforms.clear();
}

export function addEquivalentProjections(list: Projection[]): void {
  addProjections(list);
  list.forEach((source) => {
    list.forEach((destination) => {
      if (source !== destination) {
        addTransformInternal(source, destination, cloneTransform);
      }
    });
  });
}

export function addEquivalentTransforms(list1: Projection[], list2: Projection[], forward: TransformFunction, inverse: TransformFunction): void {
  list1.forEach((p1) => {
    list2.forEach((p2) => {
      addTransformInternal(p1, p2, forward);
      addTransformInternal(p2, p1, inverse);
    });
  });
}

function addTransformInternal(source: Projection, destination: Projection, transformFn: TransformFunction): void {
  const s = source.getCode();
  let m = transforms.get(s);
  if (!m) transforms.set(s, (m = new Map()));
  m.set(destination.getCode(), transformFn);
}

export function addCoordinateTransforms(
  source: ProjectionLike,
  destination: ProjectionLike,
  forward: (c: Coordinate) => Coordinate,
  inverse: (c: Coordinate) => Coordinate,
): void {
  const src = get(source)!;
  const dst = get(destination)!;
  addTransformInternal(src, dst, createTransformFromCoordinateTransform(forward));
  addTransformInternal(dst, src, createTransformFromCoordinateTransform(inverse));
}

export function createTransformFromCoordinateTransform(coordTransform: (c: Coordinate) => Coordinate): TransformFunction {
  return (input, output, dimension, stride) => {
    const length = input.length;
    const step = stride ?? dimension ?? 2;
    output = output ?? new Array(length);
    for (let i = 0; i < length; i += step) {
      const p = coordTransform([input[i], input[i + 1]]);
      output[i] = p[0];
      output[i + 1] = p[1];
      for (let j = 2; j < step; ++j) output[i + j] = input[i + j];
    }
    return output;
  };
}

export function getTransformFromProjections(source: Projection, destination: Projection): TransformFunction {
  const direct = transforms.get(source.getCode())?.get(destination.getCode());
  if (direct) return direct;
  if (source === destination) return identityTransform;
  // compose through EPSG:4326
  const wgs = get('EPSG:4326')!;
  const a = transforms.get(source.getCode())?.get(wgs.getCode());
  const b = transforms.get(wgs.getCode())?.get(destination.getCode());
  if (a && b) {
    const composed: TransformFunction = (input, output, dimension, stride) => b(a(input, undefined, dimension, stride), output, dimension, stride);
    addTransformInternal(source, destination, composed);
    return composed;
  }
  throw new Error(`No transform available between ${source.getCode()} and ${destination.getCode()}`);
}

export function getTransform(source: ProjectionLike, destination: ProjectionLike): TransformFunction {
  const src = get(source);
  const dst = get(destination);
  if (!src) throw new Error(`Unknown projection: ${String(source)}`);
  if (!dst) throw new Error(`Unknown projection: ${String(destination)}`);
  return getTransformFromProjections(src, dst);
}

export function equivalent(projection1: Projection, projection2: Projection): boolean {
  if (projection1 === projection2) return true;
  if (projection1.getUnits() !== projection2.getUnits()) return false;
  try {
    const t = getTransformFromProjections(projection1, projection2);
    if (t === cloneTransform || t === identityTransform) return true;
  } catch {
    return false;
  }
  return false;
}

export function transform(coordinate: Coordinate, source: ProjectionLike, destination: ProjectionLike): Coordinate {
  const t = getTransform(source, destination);
  return t(coordinate, undefined, coordinate.length);
}

export function transformExtent(extent: Extent, source: ProjectionLike, destination: ProjectionLike, stops?: number): Extent {
  const t = getTransform(source, destination);
  return applyTransform(extent, t, undefined, stops);
}

export function fromLonLat(coordinate: Coordinate, projection: ProjectionLike = 'EPSG:3857'): Coordinate {
  return transform(coordinate, 'EPSG:4326', projection);
}

export function toLonLat(coordinate: Coordinate, projection: ProjectionLike = 'EPSG:3857'): Coordinate {
  const lonLat = transform(coordinate, projection, 'EPSG:4326');
  const lon = lonLat[0];
  if (lon < -180 || lon > 180) {
    lonLat[0] = ((((lon + 180) % 360) + 360) % 360) - 180;
  }
  return lonLat;
}

export function isEqual(a: ProjectionLike, b: ProjectionLike): boolean {
  const pa = get(a);
  const pb = get(b);
  return !!pa && !!pb && (pa === pb || pa.getCode() === pb.getCode());
}

const WGS84_RADIUS = 6371008.8;

export function haversineMeters(c1: Coordinate, c2: Coordinate): number {
  const toRad = Math.PI / 180;
  const lat1 = c1[1] * toRad;
  const lat2 = c2[1] * toRad;
  const dLat = lat2 - lat1;
  const dLon = (c2[0] - c1[0]) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * WGS84_RADIUS * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Returns the resolution at `point` in `units` (default: projection units), like `spv/proj.getPointResolution`.
 */
export function getPointResolution(projection: ProjectionLike, resolution: number, point: Coordinate, units?: string): number {
  const proj = get(projection)!;
  let pointResolution: number;
  const fn = proj.getPointResolutionFunc();
  if (fn) {
    pointResolution = fn(resolution, point);
    if (units && units !== proj.getUnits()) {
      const mpu = proj.getMetersPerUnit();
      if (mpu) pointResolution = (pointResolution * mpu) / METERS_PER_UNIT[units];
    }
  } else {
    const projUnits = proj.getUnits();
    if ((projUnits === 'degrees' && !units) || units === 'degrees') {
      pointResolution = resolution;
    } else {
      const toWgs = getTransformFromProjections(proj, get('EPSG:4326')!);
      const vertices = [point[0] - resolution / 2, point[1], point[0] + resolution / 2, point[1], point[0], point[1] - resolution / 2, point[0], point[1] + resolution / 2];
      const v = toWgs(vertices, undefined, 2);
      const width = haversineMeters([v[0], v[1]], [v[2], v[3]]);
      const height = haversineMeters([v[4], v[5]], [v[6], v[7]]);
      const meters = (width + height) / 2;
      const mpu = units ? METERS_PER_UNIT[units] : proj.getMetersPerUnit();
      pointResolution = mpu ? meters / mpu : resolution;
    }
  }
  return pointResolution;
}

/** 3D extra: projection units per true meter (north-south) at `coordinate`; used for the vertical scale. */
export function getUnitsPerMeter(projection: ProjectionLike, coordinate: Coordinate): number {
  const proj = get(projection)!;
  if (proj.getCode() === 'EPSG:3857') {
    return 1 / Math.cos(toEPSG4326([coordinate[0], coordinate[1]])[1] * (Math.PI / 180));
  }
  const toWgs = getTransformFromProjections(proj, get('EPSG:4326')!);
  const fromWgs = getTransformFromProjections(get('EPSG:4326')!, proj);
  const ll = toWgs([coordinate[0], coordinate[1]], undefined, 2);
  const dLat = 1e-4;
  const north = fromWgs([ll[0], ll[1] + dLat], undefined, 2);
  const dProj = Math.hypot(north[0] - coordinate[0], north[1] - coordinate[1]);
  const dMeters = haversineMeters(ll, [ll[0], ll[1] + dLat]);
  return dMeters > 0 && dProj > 0 ? dProj / dMeters : 1;
}

export function getUserProjection(): Projection | null {
  return null;
}

export {fromEPSG4326, toEPSG4326, RADIUS};

addEquivalentProjections(EPSG3857_PROJECTIONS);
addEquivalentProjections(EPSG4326_PROJECTIONS);
addEquivalentTransforms(EPSG4326_PROJECTIONS, EPSG3857_PROJECTIONS, fromEPSG4326, toEPSG4326);
