import Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {get as getProjection, type ProjectionLike} from '../proj';
import {formatNumber, hasZ, toData, transformGeometry, type ReadOptions, type WriteOptions} from './common';

export type WKTOptions = {
  /** WKT names no projection: without this the coordinates are taken as they are. */
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
  /** `readFeatures` gives one feature per member of a `GEOMETRYCOLLECTION`. */
  splitCollection?: boolean;
};

/**
 * `spv/format/WKT` (read + write of Well-Known Text). `Z` is kept as the third coordinate, `M` is dropped.
 * Beyond OpenLayers, `readFeatures` also takes a list of geometries (one per line or separated by `;`).
 */
export default class WKT {
  dataProjection: ProjectionLike;
  defaultFeatureProjection: ProjectionLike;
  private splitCollection_: boolean;

  constructor(options: WKTOptions = {}) {
    this.dataProjection = options.dataProjection ? (getProjection(options.dataProjection) ?? undefined) : undefined;
    this.defaultFeatureProjection = options.featureProjection ? (getProjection(options.featureProjection) ?? undefined) : undefined;
    this.splitCollection_ = !!options.splitCollection;
  }

  getType(): string {
    return 'text';
  }

  readProjection(_source?: unknown): ProjectionLike {
    return this.dataProjection;
  }

  readFeatures(source: string, options?: ReadOptions): Feature[] {
    let geometries = new Parser(source).readAll();
    if (this.splitCollection_) geometries = geometries.flatMap((g) => (g instanceof GeometryCollection ? g.getGeometries() : [g]));
    return geometries.map((g) => new Feature(this.adapt(g, options)));
  }

  readFeature(source: string, options?: ReadOptions): Feature | null {
    const geometry = this.readGeometry(source, options);
    return geometry ? new Feature(geometry) : null;
  }

  /** The first geometry of the text, `null` for an `EMPTY` one. */
  readGeometry(source: string, options?: ReadOptions): Geometry | null {
    const geometry = new Parser(source).readAll()[0];
    return geometry ? this.adapt(geometry, options) : null;
  }

  /** Several features are written as one `GEOMETRYCOLLECTION`. */
  writeFeatures(features: Feature[], options?: WriteOptions): string {
    if (features.length === 1) return this.writeFeature(features[0], options);
    const geometries = features.map((f) => f.getGeometry()).filter((g): g is Geometry => !!g);
    return this.writeGeometry(new GeometryCollection(geometries), options);
  }

  writeFeature(feature: Feature, options?: WriteOptions): string {
    const geometry = feature.getGeometry();
    return geometry ? this.writeGeometry(geometry, options) : 'GEOMETRYCOLLECTION EMPTY';
  }

  writeGeometry(geometry: Geometry, options?: WriteOptions): string {
    const data = toData(geometry, options?.featureProjection ?? this.defaultFeatureProjection, options?.dataProjection ?? this.dataProjection);
    return write(data, options?.decimals);
  }

  private adapt(geometry: Geometry, options?: ReadOptions): Geometry {
    return transformGeometry(geometry, options?.dataProjection ?? this.dataProjection, options?.featureProjection ?? this.defaultFeatureProjection);
  }
}

const TOKEN = /\s*(?:([A-Za-z]+)|([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)|([(),;])|(\S))/y;
const TYPE = /^(POINT|LINESTRING|POLYGON|MULTIPOINT|MULTILINESTRING|MULTIPOLYGON|GEOMETRYCOLLECTION)(ZM|Z|M)?$/;

type Token = {word?: string; number?: number; symbol?: string; at: number};

class Parser {
  private tokens_: Token[] = [];
  private i_ = 0;

  constructor(text: string) {
    TOKEN.lastIndex = 0;
    const source = text.replace(/^\uFEFF/, '').trimEnd();
    let m: RegExpExecArray | null;
    while (TOKEN.lastIndex < source.length && (m = TOKEN.exec(source))) {
      if (m[4] !== undefined) throw new Error(`WKT: unexpected '${m[4]}' at position ${TOKEN.lastIndex - 1}`);
      const at = TOKEN.lastIndex;
      if (m[1] !== undefined) this.tokens_.push({word: m[1].toUpperCase(), at});
      else if (m[2] !== undefined) this.tokens_.push({number: Number(m[2]), at});
      else this.tokens_.push({symbol: m[3], at});
    }
  }

  /** All geometries of the text; `EMPTY` ones are left out. */
  readAll(): Geometry[] {
    const out: Geometry[] = [];
    while (this.i_ < this.tokens_.length) {
      if (this.accept(';')) continue;
      const geometry = this.geometry();
      if (geometry) out.push(geometry);
    }
    return out;
  }

  private geometry(): Geometry | null {
    const token = this.tokens_[this.i_++];
    const match = token?.word ? TYPE.exec(token.word) : null;
    if (!match) this.fail('a geometry type', token);
    const type = match![1];
    let dimension = match![2] ?? '';
    const next = this.tokens_[this.i_]?.word;
    if (!dimension && (next === 'Z' || next === 'M' || next === 'ZM')) {
      dimension = next;
      this.i_++;
    }
    // M is not a height: only X and Y are kept
    const size = dimension === 'M' ? 2 : 3;
    const position = (): Coordinate => {
      const c: number[] = [];
      while (this.tokens_[this.i_]?.number !== undefined) c.push(this.tokens_[this.i_++].number!);
      if (c.length < 2) this.fail('a coordinate', this.tokens_[this.i_]);
      return c.slice(0, size);
    };
    const line = () => this.list(position);
    const rings = () => this.list(line);
    switch (type) {
      case 'POINT': {
        const c = this.list(position);
        return c.length ? new Point(c[0]) : null;
      }
      case 'LINESTRING': {
        const c = line();
        return c.length ? new LineString(c) : null;
      }
      case 'POLYGON': {
        const c = rings();
        return c.length ? new Polygon(c) : null;
      }
      case 'MULTIPOINT': {
        // both `(1 2, 3 4)` and `((1 2), (3 4))` are in use
        const c = this.list(() => (this.tokens_[this.i_]?.number !== undefined ? position() : this.list(position)[0])).filter(Boolean);
        return c.length ? new MultiPoint(c) : null;
      }
      case 'MULTILINESTRING': {
        const c = this.list(line).filter((l) => l.length);
        return c.length ? new MultiLineString(c) : null;
      }
      case 'MULTIPOLYGON': {
        const c = this.list(rings).filter((p) => p.length);
        return c.length ? new MultiPolygon(c) : null;
      }
      default: {
        const g = this.list(() => this.geometry()).filter((x): x is Geometry => !!x);
        return g.length ? new GeometryCollection(g) : null;
      }
    }
  }

  /** `EMPTY` or `(item, item, …)`. */
  private list<T>(item: () => T): T[] {
    if (this.tokens_[this.i_]?.word === 'EMPTY') {
      this.i_++;
      return [];
    }
    if (!this.accept('(')) this.fail("'('", this.tokens_[this.i_]);
    const out: T[] = [];
    do {
      out.push(item());
    } while (this.accept(','));
    if (!this.accept(')')) this.fail("')'", this.tokens_[this.i_]);
    return out;
  }

  private accept(symbol: string): boolean {
    if (this.tokens_[this.i_]?.symbol !== symbol) return false;
    this.i_++;
    return true;
  }

  private fail(expected: string, token: Token | undefined): never {
    throw new Error(`WKT: expected ${expected} ${token ? `before position ${token.at}` : 'at the end of the text'}`);
  }
}

function write(geometry: Geometry, decimals?: number): string {
  const type = geometry.getType().toUpperCase();
  if (geometry instanceof GeometryCollection) {
    const members = geometry.getGeometries();
    return members.length ? `${type}(${members.map((g) => write(g, decimals)).join(',')})` : `${type} EMPTY`;
  }
  const positions: Coordinate[] = [];
  geometry.forEachCoordinate((c) => positions.push(c));
  if (!positions.length || !positions[0].length) return `${type} EMPTY`;
  const z = hasZ(positions);
  const position = (c: Coordinate) => (z ? [c[0], c[1], c[2] ?? 0] : [c[0], c[1]]).map((v) => formatNumber(v, decimals)).join(' ');
  // nested arrays become nested parentheses
  const nest = (c: any): string => (typeof c[0] === 'number' ? position(c) : `(${c.map(nest).join(',')})`);
  let body: string;
  if (geometry instanceof Point) body = `(${position(geometry.getCoordinates())})`;
  else if (geometry instanceof MultiPoint) body = `(${geometry.getCoordinates().map((c) => `(${position(c)})`).join(',')})`;
  else body = nest(geometry.getCoordinates());
  return `${type}${z ? ' Z' : ''}${body}`;
}
