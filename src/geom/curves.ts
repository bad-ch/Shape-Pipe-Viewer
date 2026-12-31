/*
 * Curve geometries (circular arcs, as in SQL/MM and JSON-FG). Each one *is* the line string, polygon, … which
 * approximates it, so everything that draws, measures or writes geometries works with it, and it keeps its definition
 * so that it can be written as a curve again. Arcs are circles in the plane of the coordinates they were read in; a
 * transform moves the definition and the approximation, `setCoordinates` drops the definition.
 */
import type {Coordinate} from '../extent';
import {LineString, MultiLineString, MultiPolygon, Polygon} from './geometries';

type Tf = Parameters<LineString['applyTransform']>[0];

/** Largest angle of an arc which one line segment stands for (4°). */
export const MAX_ARC_ANGLE = Math.PI / 45;

const copy = (line: Coordinate[]): Coordinate[] => line.map((c) => c.slice());

const TAU = 2 * Math.PI;

/** Line through the arcs `p0 p1 p2`, `p2 p3 p4`, …; the control points are vertices of it, Z is interpolated. */
export function linearizeArcs(control: Coordinate[], maxAngle: number = MAX_ARC_ANGLE): Coordinate[] {
  if (control.length < 3) return copy(control);
  const out: Coordinate[] = [control[0].slice()];
  for (let i = 0; i + 2 < control.length; i += 2) addArc(control[i], control[i + 1], control[i + 2], maxAngle, out);
  return out;
}

/** Appends the arc from `p1` through `p2` to `p3`, without `p1`. */
function addArc(p1: Coordinate, p2: Coordinate, p3: Coordinate, maxAngle: number, out: Coordinate[]): void {
  // relative to p1: projected coordinates are large numbers
  const bx = p2[0] - p1[0];
  const by = p2[1] - p1[1];
  const cx = p3[0] - p1[0];
  const cy = p3[1] - p1[1];
  const cross = bx * cy - by * cx;
  // start = end: a full circle with p2 opposite, counterclockwise
  const full = cx === 0 && cy === 0 && (bx !== 0 || by !== 0);
  if (!full && Math.abs(cross) <= 1e-10 * Math.hypot(bx, by) * Math.hypot(cx, cy)) {
    out.push(p2.slice(), p3.slice());
    return;
  }
  const ux = full ? bx / 2 : (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / (2 * cross);
  const uy = full ? by / 2 : (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / (2 * cross);
  const radius = Math.hypot(ux, uy);
  const sign = full || cross > 0 ? 1 : -1;
  const start = Math.atan2(-uy, -ux);
  /** Angle from the start to `(x, y)` in the direction of the arc, in (0, 2π]. */
  const sweepTo = (x: number, y: number) => (((sign * (Math.atan2(y - uy, x - ux) - start)) % TAU) + TAU) % TAU || TAU;
  const middle = sweepTo(bx, by);
  const end = full ? TAU : sweepTo(cx, cy);
  const half = (from: number, to: number, a: Coordinate, b: Coordinate) => {
    const n = Math.max(1, Math.ceil((to - from) / maxAngle - 1e-9));
    for (let k = 1; k < n; k++) {
      const angle = start + sign * (from + ((to - from) * k) / n);
      const c = [p1[0] + ux + radius * Math.cos(angle), p1[1] + uy + radius * Math.sin(angle)];
      if (a.length > 2 && b.length > 2) c.push(a[2] + ((b[2] - a[2]) * k) / n);
      out.push(c);
    }
    out.push(b.slice());
  };
  half(0, middle, p1, p2);
  half(middle, end, p2, p3);
}

/** A sequence of circular arcs through 3, 5, 7, … control points; five points of which the ends meet make a circle. */
export class CircularString extends LineString {
  private control_: Coordinate[] | null;

  constructor(controlPoints: Coordinate[], coordinates: Coordinate[] = linearizeArcs(controlPoints)) {
    super(coordinates);
    this.control_ = controlPoints;
  }

  /** `null` once the coordinates were set. */
  getControlPoints(): Coordinate[] | null {
    return this.control_;
  }
  override setCoordinates(c: Coordinate[]): void {
    this.control_ = null;
    super.setCoordinates(c);
  }
  override applyTransform(t: Tf): void {
    super.applyTransform(t);
    if (this.control_) new LineString(this.control_).applyTransform(t);
  }
  override clone(): LineString {
    return this.control_ ? new CircularString(copy(this.control_), copy(this.getCoordinates())) : super.clone();
  }
}

/** Joins the lines of connected curves. */
function join(curves: LineString[]): Coordinate[] {
  return curves.flatMap((curve, i) => copy(curve.getCoordinates().slice(i ? 1 : 0)));
}

/** Line strings and circular strings, each starting where the one before ends. */
export class CompoundCurve extends LineString {
  private curves_: LineString[] | null;

  constructor(curves: LineString[], coordinates: Coordinate[] = join(curves)) {
    super(coordinates);
    this.curves_ = curves;
  }

  getCurves(): LineString[] | null {
    return this.curves_;
  }
  override setCoordinates(c: Coordinate[]): void {
    this.curves_ = null;
    super.setCoordinates(c);
  }
  override applyTransform(t: Tf): void {
    super.applyTransform(t);
    this.curves_?.forEach((c) => c.applyTransform(t));
  }
  override clone(): LineString {
    return this.curves_ ? new CompoundCurve(this.curves_.map((c) => c.clone()), copy(this.getCoordinates())) : super.clone();
  }
}

/** A polygon whose rings (the first is the exterior) are closed curves. */
export class CurvePolygon extends Polygon {
  private rings_: LineString[] | null;

  constructor(rings: LineString[], coordinates: Coordinate[][] = rings.map((r) => copy(r.getCoordinates()))) {
    super(coordinates);
    this.rings_ = rings;
  }

  getCurveRings(): LineString[] | null {
    return this.rings_;
  }
  override setCoordinates(c: Coordinate[][]): void {
    this.rings_ = null;
    super.setCoordinates(c);
  }
  override applyTransform(t: Tf): void {
    super.applyTransform(t);
    this.rings_?.forEach((r) => r.applyTransform(t));
  }
  override clone(): Polygon {
    return this.rings_ ? new CurvePolygon(this.rings_.map((r) => r.clone()), this.getCoordinates().map(copy)) : super.clone();
  }
}

/** Several curves (line strings, circular strings, compound curves). */
export class MultiCurve extends MultiLineString {
  private curves_: LineString[] | null;

  constructor(curves: LineString[], coordinates: Coordinate[][] = curves.map((c) => copy(c.getCoordinates()))) {
    super(coordinates);
    this.curves_ = curves;
  }

  getCurves(): LineString[] | null {
    return this.curves_;
  }
  override setCoordinates(c: Coordinate[][]): void {
    this.curves_ = null;
    super.setCoordinates(c);
  }
  override applyTransform(t: Tf): void {
    super.applyTransform(t);
    this.curves_?.forEach((c) => c.applyTransform(t));
  }
  override clone(): MultiLineString {
    return this.curves_ ? new MultiCurve(this.curves_.map((c) => c.clone()), this.getCoordinates().map(copy)) : super.clone();
  }
}

/** Several surfaces (polygons, curve polygons). */
export class MultiSurface extends MultiPolygon {
  private surfaces_: Polygon[] | null;

  constructor(surfaces: Polygon[], coordinates: Coordinate[][][] = surfaces.map((s) => s.getCoordinates().map(copy))) {
    super(coordinates);
    this.surfaces_ = surfaces;
  }

  getSurfaces(): Polygon[] | null {
    return this.surfaces_;
  }
  override setCoordinates(c: Coordinate[][][]): void {
    this.surfaces_ = null;
    super.setCoordinates(c);
  }
  override applyTransform(t: Tf): void {
    super.applyTransform(t);
    this.surfaces_?.forEach((s) => s.applyTransform(t));
  }
  override clone(): MultiPolygon {
    return this.surfaces_ ? new MultiSurface(this.surfaces_.map((s) => s.clone()), this.getCoordinates().map((p) => p.map(copy))) : super.clone();
  }
}
