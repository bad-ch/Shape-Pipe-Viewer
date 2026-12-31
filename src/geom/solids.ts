/*
 * 3D geometries of JSON-FG. A polyhedron *is* the multi polygon of its faces, a prism the collection of the shapes its
 * extrusion makes, so that everything which draws geometries draws them. The third coordinate is the height.
 */
import type {Coordinate} from '../extent';
import type Geometry from './Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from './geometries';

type Tf = Parameters<LineString['applyTransform']>[0];

/** The rings of a face. */
type Face = Coordinate[][];
/** A closed surface; the first one of a polyhedron is the outside, the others are voids. */
export type Shell = Face[];

const copyFace = (face: Face): Face => face.map((r) => r.map((c) => c.slice()));

/** Splits `list` into pieces of the given sizes. */
function split<T>(list: T[], sizes: number[]): T[][] {
  let i = 0;
  return sizes.map((n) => list.slice(i, (i += n)));
}

export class Polyhedron extends MultiPolygon {
  private sizes_: number[];

  constructor(shells: Shell[]) {
    super(shells.flat());
    this.sizes_ = shells.map((s) => s.length);
  }

  getShells(): Shell[] {
    return split(this.getCoordinates(), this.sizes_);
  }
  override setCoordinates(faces: Face[]): void {
    this.sizes_ = [faces.length];
    super.setCoordinates(faces);
  }
  override clone(): Polyhedron {
    return new Polyhedron(this.getShells().map((s) => s.map(copyFace)));
  }
}

export class MultiPolyhedron extends MultiPolygon {
  private sizes_: number[][];

  constructor(polyhedra: Shell[][]) {
    super(polyhedra.flat(2));
    this.sizes_ = polyhedra.map((p) => p.map((s) => s.length));
  }

  getPolyhedra(): Shell[][] {
    const shells = split(this.getCoordinates(), this.sizes_.flat());
    return split(
      shells,
      this.sizes_.map((p) => p.length),
    );
  }
  override setCoordinates(faces: Face[]): void {
    this.sizes_ = [[faces.length]];
    super.setCoordinates(faces);
  }
  override clone(): MultiPolyhedron {
    return new MultiPolyhedron(this.getPolyhedra().map((p) => p.map((s) => s.map(copyFace))));
  }
}

/** The base of a prism: points, lines or polygons. */
export type PrismBase = Point | MultiPoint | LineString | MultiLineString | Polygon | MultiPolygon;

/** A point extrudes to a vertical line, a line to walls, a polygon to a closed solid. */
function extrude(base: PrismBase, lower: number, upper: number): Geometry {
  const at = (c: Coordinate, h: number): Coordinate => [c[0], c[1], h];
  const upright = (c: Coordinate): Coordinate[] => [at(c, lower), at(c, upper)];
  const walls = (line: Coordinate[]): Face[] => line.slice(1).map((b, i) => [[at(line[i], lower), at(b, lower), at(b, upper), at(line[i], upper), at(line[i], lower)]]);
  const solid = (rings: Coordinate[][]): Face[] => {
    const closed = rings.map((r) => {
      const first = r[0];
      const last = r[r.length - 1];
      return first[0] === last[0] && first[1] === last[1] ? r : [...r, first];
    });
    return [closed.map((r) => r.map((c) => at(c, lower))), closed.map((r) => r.map((c) => at(c, upper))), ...closed.flatMap(walls)];
  };
  if (base instanceof Point) return new LineString(upright(base.getCoordinates()));
  if (base instanceof MultiPoint) return new MultiLineString(base.getCoordinates().map(upright));
  if (base instanceof LineString) return new MultiPolygon(walls(base.getCoordinates()));
  if (base instanceof MultiLineString) return new MultiPolygon(base.getCoordinates().flatMap(walls));
  if (base instanceof Polygon) return new MultiPolygon(solid(base.getCoordinates()));
  return new MultiPolygon((base as MultiPolygon).getCoordinates().flatMap(solid));
}

export class Prism extends GeometryCollection {
  private base_: PrismBase;
  readonly lower: number;
  readonly upper: number;

  constructor(base: PrismBase, lower: number, upper: number) {
    super([extrude(base, lower, upper)]);
    this.base_ = base;
    this.lower = lower;
    this.upper = upper;
  }

  getBase(): PrismBase {
    return this.base_;
  }
  override applyTransform(t: Tf): void {
    super.applyTransform(t);
    this.base_.applyTransform(t);
  }
  override clone(): Prism {
    return new Prism(this.base_.clone() as PrismBase, this.lower, this.upper);
  }
}

export class MultiPrism extends GeometryCollection {
  constructor(prisms: Prism[]) {
    super(prisms);
  }

  getPrisms(): Prism[] {
    return this.getGeometries() as Prism[];
  }
  override clone(): MultiPrism {
    return new MultiPrism(this.getPrisms().map((p) => p.clone()));
  }
}
