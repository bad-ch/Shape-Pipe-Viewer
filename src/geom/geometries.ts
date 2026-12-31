import type {Coordinate} from '../extent';
import Geometry, {type GeometryType} from './Geometry';

type Tf = (input: number[], output?: number[], dimension?: number) => number[];

function tfCoord(c: Coordinate, t: Tf): void {
  const out = t([c[0], c[1]], undefined, 2);
  c[0] = out[0];
  c[1] = out[1];
}

export class Point extends Geometry {
  private c_: Coordinate;
  constructor(coordinates: Coordinate) {
    super();
    this.c_ = coordinates;
  }
  getType(): GeometryType {
    return 'Point';
  }
  getCoordinates(): Coordinate {
    return this.c_;
  }
  setCoordinates(c: Coordinate): void {
    this.c_ = c;
    this.changed();
  }
  clone(): Point {
    return new Point(this.c_.slice());
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    fn(this.c_);
  }
  applyTransform(t: Tf): void {
    tfCoord(this.c_, t);
  }
}

export class MultiPoint extends Geometry {
  private c_: Coordinate[];
  constructor(coordinates: Coordinate[]) {
    super();
    this.c_ = coordinates;
  }
  getType(): GeometryType {
    return 'MultiPoint';
  }
  getCoordinates(): Coordinate[] {
    return this.c_;
  }
  setCoordinates(c: Coordinate[]): void {
    this.c_ = c;
    this.changed();
  }
  getPoints(): Point[] {
    return this.c_.map((c) => new Point(c));
  }
  clone(): MultiPoint {
    return new MultiPoint(this.c_.map((c) => c.slice()));
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    this.c_.forEach(fn);
  }
  applyTransform(t: Tf): void {
    this.c_.forEach((c) => tfCoord(c, t));
  }
}

export class LineString extends Geometry {
  private c_: Coordinate[];
  constructor(coordinates: Coordinate[]) {
    super();
    this.c_ = coordinates;
  }
  getType(): GeometryType {
    return 'LineString';
  }
  getCoordinates(): Coordinate[] {
    return this.c_;
  }
  setCoordinates(c: Coordinate[]): void {
    this.c_ = c;
    this.changed();
  }
  clone(): LineString {
    return new LineString(this.c_.map((c) => c.slice()));
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    this.c_.forEach(fn);
  }
  applyTransform(t: Tf): void {
    this.c_.forEach((c) => tfCoord(c, t));
  }
}

export class MultiLineString extends Geometry {
  private c_: Coordinate[][];
  constructor(coordinates: Coordinate[][]) {
    super();
    this.c_ = coordinates;
  }
  getType(): GeometryType {
    return 'MultiLineString';
  }
  getCoordinates(): Coordinate[][] {
    return this.c_;
  }
  setCoordinates(c: Coordinate[][]): void {
    this.c_ = c;
    this.changed();
  }
  getLineStrings(): LineString[] {
    return this.c_.map((c) => new LineString(c));
  }
  clone(): MultiLineString {
    return new MultiLineString(this.c_.map((l) => l.map((c) => c.slice())));
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    this.c_.forEach((l) => l.forEach(fn));
  }
  applyTransform(t: Tf): void {
    this.c_.forEach((l) => l.forEach((c) => tfCoord(c, t)));
  }
}

/** Polygon: array of linear rings (first = exterior). */
export class Polygon extends Geometry {
  private c_: Coordinate[][];
  constructor(coordinates: Coordinate[][]) {
    super();
    this.c_ = coordinates;
  }
  getType(): GeometryType {
    return 'Polygon';
  }
  getCoordinates(): Coordinate[][] {
    return this.c_;
  }
  setCoordinates(c: Coordinate[][]): void {
    this.c_ = c;
    this.changed();
  }
  getLinearRings(): Coordinate[][] {
    return this.c_;
  }
  clone(): Polygon {
    return new Polygon(this.c_.map((l) => l.map((c) => c.slice())));
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    this.c_.forEach((l) => l.forEach(fn));
  }
  applyTransform(t: Tf): void {
    this.c_.forEach((l) => l.forEach((c) => tfCoord(c, t)));
  }
}

export class MultiPolygon extends Geometry {
  private c_: Coordinate[][][];
  constructor(coordinates: Coordinate[][][]) {
    super();
    this.c_ = coordinates;
  }
  getType(): GeometryType {
    return 'MultiPolygon';
  }
  getCoordinates(): Coordinate[][][] {
    return this.c_;
  }
  setCoordinates(c: Coordinate[][][]): void {
    this.c_ = c;
    this.changed();
  }
  getPolygons(): Polygon[] {
    return this.c_.map((c) => new Polygon(c));
  }
  clone(): MultiPolygon {
    return new MultiPolygon(this.c_.map((p) => p.map((l) => l.map((c) => c.slice()))));
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    this.c_.forEach((p) => p.forEach((l) => l.forEach(fn)));
  }
  applyTransform(t: Tf): void {
    this.c_.forEach((p) => p.forEach((l) => l.forEach((c) => tfCoord(c, t))));
  }
}

export class GeometryCollection extends Geometry {
  private g_: Geometry[];
  constructor(geometries: Geometry[]) {
    super();
    this.g_ = geometries;
  }
  getType(): GeometryType {
    return 'GeometryCollection';
  }
  getGeometries(): Geometry[] {
    return this.g_;
  }
  getCoordinates(): any {
    return this.g_.map((g) => g.getCoordinates());
  }
  setCoordinates(): void {
    throw new Error('not supported');
  }
  clone(): GeometryCollection {
    return new GeometryCollection(this.g_.map((g) => g.clone()));
  }
  forEachCoordinate(fn: (c: Coordinate) => void): void {
    this.g_.forEach((g) => g.forEachCoordinate(fn));
  }
  applyTransform(t: Tf): void {
    this.g_.forEach((g) => g.applyTransform(t));
  }
}
