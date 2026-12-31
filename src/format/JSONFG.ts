import Feature from '../Feature';
import type {Coordinate} from '../extent';
import {CircularString, CompoundCurve, CurvePolygon, linearizeArcs, MAX_ARC_ANGLE, MultiCurve, MultiSurface} from '../geom/curves';
import type Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {MultiPolyhedron, MultiPrism, Polyhedron, Prism, type PrismBase} from '../geom/solids';
import {get as getProjection, type ProjectionLike} from '../proj';
import {horizontalCode, northFirst, toData, transformGeometry, type ReadOptions, type WriteOptions} from './common';
import {createGeometry, geometryToObject} from './GeoJSON';

export type JSONFGOptions = {
  /** Projection of what is written to `place` (default `EPSG:4326`, i.e. CRS84). Reading uses `coordRefSys`. */
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
  /** Largest angle of an arc (radians) which one line segment stands for (default 4°). */
  maxArcAngle?: number;
  /** Writes a WGS 84 `geometry` next to every `place`, for readers which only know GeoJSON (default true). */
  fallback?: boolean;
};

const CONFORMANCE = 'http://www.opengis.net/spec/json-fg-1/1.0/conf/';
const FALLBACK_PROFILE = 'http://www.opengis.net/def/profile/OGC/0/jsonfg-plus';
const CRS84 = 'EPSG:4326';

/** How the positions of the file are laid out. */
type Layout = {projection: string | null; swap: boolean; measured: boolean};

/** A URI, safe CURIE, reference object or compound of those → projection code and axis order. */
function readCrs(ref: any): {projection: string | null; swap: boolean} {
  // of a compound the horizontal part comes first
  const first = Array.isArray(ref) ? ref[0] : ref;
  const uri = String(typeof first === 'object' ? first?.href : first);
  if (/\/OGC\/[\d.]+\/CRS84h?$|^\[?OGC:CRS84h?\]?$/.test(uri)) return {projection: CRS84, swap: false};
  const epsg = /(?:\/EPSG\/[\d.]+\/|^\[?EPSG:)(\d+)\]?$/.exec(uri)?.[1];
  const code = epsg && horizontalCode(epsg);
  const projection = code ? getProjection(code) : null;
  if (!projection) return {projection: null, swap: false};
  return {projection: code!, swap: northFirst(code!)};
}

/** `coordRefSys` and `measures` of an object replace those it inherits. */
function layoutOf(object: any, inherited: Layout): Layout {
  return {
    ...inherited,
    ...(object.coordRefSys !== undefined ? readCrs(object.coordRefSys) : undefined),
    ...(object.measures !== undefined ? {measured: !!object.measures?.enabled} : undefined),
  };
}

/**
 * `spv/format/JSONFG` – OGC Features and Geometries JSON 1.0, which extends GeoJSON: `place` holds geometries in any
 * projection (`coordRefSys`), circular arcs and solids. Plain GeoJSON is read too. Curves become the classes of
 * `geom/curves`, prisms and polyhedra those of `geom/solids`. Measures are dropped. `featureType` and `time` are
 * feature properties.
 */
export default class JSONFG {
  dataProjection: ProjectionLike;
  defaultFeatureProjection: ProjectionLike;
  private maxArcAngle_: number;
  private fallback_: boolean;

  constructor(options: JSONFGOptions = {}) {
    this.dataProjection = getProjection(options.dataProjection ?? CRS84) ?? undefined;
    this.defaultFeatureProjection = options.featureProjection ? (getProjection(options.featureProjection) ?? undefined) : undefined;
    this.maxArcAngle_ = options.maxArcAngle ?? MAX_ARC_ANGLE;
    this.fallback_ = options.fallback ?? true;
  }

  getType(): string {
    return 'json';
  }

  /** The projection of `place` geometries without their own `coordRefSys`. */
  readProjection(source: string | object): ProjectionLike {
    const obj: any = typeof source === 'string' ? JSON.parse(source) : source;
    const code = obj.coordRefSys === undefined ? CRS84 : readCrs(obj.coordRefSys).projection;
    return code ? (getProjection(code) ?? undefined) : undefined;
  }

  // ---- reading -----------------------------------------------------------------------------------------------------

  /** A feature collection, a feature or a geometry. */
  readFeatures(source: string | object, options?: ReadOptions): Feature[] {
    const obj: any = typeof source === 'string' ? JSON.parse(source) : source;
    const root = layoutOf(obj, {projection: CRS84, swap: false, measured: false});
    if (obj.type === 'FeatureCollection') return (obj.features as any[]).map((f) => this.readFeatureObject(f, layoutOf(f, root), obj.featureType, options));
    if (obj.type === 'Feature') return [this.readFeatureObject(obj, root, undefined, options)];
    const geometry = this.place(obj, root, options);
    return geometry ? [new Feature(geometry)] : [];
  }

  readFeature(source: string | object, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  readGeometry(source: string | object, options?: ReadOptions): Geometry | null {
    const obj: any = typeof source === 'string' ? JSON.parse(source) : source;
    return this.place(obj, layoutOf(obj, {projection: CRS84, swap: false, measured: false}), options);
  }

  private readFeatureObject(obj: any, layout: Layout, featureType: unknown, options?: ReadOptions): Feature {
    const feature = new Feature();
    if (obj.id !== undefined) feature.setId(obj.id);
    const properties = obj.properties ?? {};
    feature.setProperties(properties, true);
    const type = obj.featureType ?? featureType;
    if (type !== undefined && !('featureType' in properties)) feature.set('featureType', type, true);
    if (obj.time && !('time' in properties)) feature.set('time', obj.time, true);
    let geometry = obj.place ? this.place(obj.place, layout, options) : null;
    // `geometry` is always GeoJSON in WGS 84; it also stands in for a `place` which cannot be read
    if (!geometry && obj.geometry) geometry = this.adapt(createGeometry(obj.geometry), CRS84, options);
    else if (!geometry && obj.place && layoutOf(obj.place, layout).projection === null) {
      throw new Error(`JSON-FG: unknown coordRefSys ${JSON.stringify(obj.place.coordRefSys ?? obj.coordRefSys ?? '(of the collection)')}`);
    }
    if (geometry) feature.setGeometry(geometry);
    return feature;
  }

  private place(obj: any, inherited: Layout, options?: ReadOptions): Geometry | null {
    const layout = layoutOf(obj, inherited);
    if (layout.projection === null) return null;
    return this.adapt(this.decode(obj, layout), layout.projection, options);
  }

  private adapt(geometry: Geometry | null, dataProjection: string, options?: ReadOptions): Geometry | null {
    return geometry && transformGeometry(geometry, dataProjection, options?.featureProjection ?? this.defaultFeatureProjection);
  }

  /** A geometry object in its own projection; `null` for unknown types. */
  private decode(obj: any, inherited: Layout): Geometry | null {
    if (!obj) return null;
    const layout = layoutOf(obj, inherited);
    /** Positions in any depth of arrays: without the measure, x / longitude first. */
    const positions = (value: any): any => {
      if (typeof value[0] !== 'number') return value.map(positions);
      const c = layout.measured ? value.slice(0, -1) : value.slice();
      if (layout.swap) [c[0], c[1]] = [c[1], c[0]];
      return c;
    };
    const members = <G extends Geometry>(list: any[]): G[] => list.map((g) => this.decode(g, layout)).filter((g): g is G => !!g);
    switch (obj.type) {
      case 'CircularString': {
        const control: Coordinate[] = positions(obj.coordinates);
        return new CircularString(control, linearizeArcs(control, this.maxArcAngle_));
      }
      case 'CompoundCurve':
        return new CompoundCurve(members<LineString>(obj.geometries));
      case 'CurvePolygon':
        return new CurvePolygon(members<LineString>(obj.geometries));
      case 'MultiCurve':
        return new MultiCurve(members<LineString>(obj.geometries));
      case 'MultiSurface':
        return new MultiSurface(members<Polygon>(obj.geometries));
      case 'Polyhedron':
        return new Polyhedron(positions(obj.coordinates));
      case 'MultiPolyhedron':
        return new MultiPolyhedron(positions(obj.coordinates));
      case 'Prism': {
        const base = this.decode(obj.base, layout) as PrismBase | null;
        return base && new Prism(base, obj.lower ?? 0, obj.upper);
      }
      case 'MultiPrism':
        return new MultiPrism(members<Prism>(obj.prisms.map((p: any) => ({...p, type: 'Prism'}))));
      case 'GeometryCollection':
        return new GeometryCollection(members(obj.geometries));
      default:
        return obj.coordinates ? createGeometry({type: obj.type, coordinates: positions(obj.coordinates)}) : null;
    }
  }

  // ---- writing -----------------------------------------------------------------------------------------------------

  writeFeatures(features: Feature[], options?: WriteOptions): string {
    return JSON.stringify(this.writeFeaturesObject(features, options));
  }

  writeFeaturesObject(features: Feature[], options?: WriteOptions): any {
    const writer = new Writer(this.outputProjection(options), options?.decimals);
    const objects = features.map((f) => this.writeMembers(f, writer, options));
    return {type: 'FeatureCollection', ...writer.header(), features: objects};
  }

  writeFeatureObject(feature: Feature, options?: WriteOptions): any {
    const writer = new Writer(this.outputProjection(options), options?.decimals);
    const members = this.writeMembers(feature, writer, options);
    return {type: 'Feature', ...writer.header(), ...members};
  }

  private outputProjection(options?: WriteOptions): string {
    return getProjection(options?.dataProjection ?? this.dataProjection)!.getCode();
  }

  private writeMembers(feature: Feature, writer: Writer, options?: WriteOptions): any {
    const properties = feature.getProperties();
    delete properties[feature.getGeometryName()];
    const out: any = {type: 'Feature'};
    if (feature.getId() !== undefined) out.id = feature.getId();
    if (typeof properties.featureType === 'string') {
      out.featureType = properties.featureType;
      delete properties.featureType;
      writer.classes.add('types-schemas');
    }
    const time = properties.time;
    if (time && typeof time === 'object' && ('date' in time || 'timestamp' in time || 'interval' in time)) {
      out.time = time;
      delete properties.time;
    }
    const geometry = feature.getGeometry();
    out.geometry = null;
    if (geometry) {
      const source = options?.featureProjection ?? this.defaultFeatureProjection;
      const wgs84 = () => toData(geometry, source, CRS84);
      // only what GeoJSON can say goes into `geometry`
      if (writer.projection === CRS84 && isSimple(geometry)) {
        out.geometry = writer.encode(wgs84());
      } else {
        out.place = writer.encode(toData(geometry, source, writer.projection));
        if (this.fallback_) {
          out.geometry = geometryToObject(linear(wgs84()));
          writer.hasFallback = true;
        }
      }
    }
    out.properties = properties;
    return out;
  }
}

/** Whether GeoJSON can describe the geometry. */
function isSimple(g: Geometry): boolean {
  if (g instanceof CircularString) return !g.getControlPoints();
  if (g instanceof CompoundCurve || g instanceof MultiCurve) return !g.getCurves();
  if (g instanceof CurvePolygon) return !g.getCurveRings();
  if (g instanceof MultiSurface) return !g.getSurfaces();
  if (g instanceof Polyhedron || g instanceof MultiPolyhedron || g instanceof Prism || g instanceof MultiPrism) return false;
  if (g instanceof GeometryCollection) return g.getGeometries().every(isSimple);
  return true;
}

/** The GeoJSON stand-in of a geometry: curves as lines, a prism as its footprint, collections without nesting. */
function linear(g: Geometry): Geometry {
  if (g instanceof Prism) return g.getBase();
  if (!(g instanceof GeometryCollection)) return g;
  const flat = g.getGeometries().flatMap((m) => {
    const l = linear(m);
    return l instanceof GeometryCollection ? l.getGeometries() : [l];
  });
  return new GeometryCollection(flat);
}

/** Geometry objects in the output projection; collects the conformance classes they need. */
class Writer {
  readonly classes = new Set<string>(['core']);
  hasFallback = false;
  private swap_: boolean;

  constructor(
    readonly projection: string,
    private decimals_?: number,
  ) {
    if (projection !== CRS84 && !/^EPSG:\d+$/.test(projection)) throw new Error(`JSON-FG: no coordRefSys URI for ${projection}`);
    this.swap_ = projection !== CRS84 && northFirst(projection);
  }

  header(): any {
    return {
      conformsTo: [...this.classes].map((c) => CONFORMANCE + c),
      ...(this.projection === CRS84 ? undefined : {coordRefSys: `http://www.opengis.net/def/crs/EPSG/0/${this.projection.slice(5)}`}),
      ...(this.hasFallback ? {links: [{rel: 'profile', href: FALLBACK_PROFILE}]} : undefined),
    };
  }

  private positions(value: any): any {
    if (typeof value[0] !== 'number') return value.map((v: any) => this.positions(v));
    const f = this.decimals_ === undefined ? 0 : 10 ** this.decimals_;
    const c = f ? value.map((v: number) => Math.round(v * f) / f) : value.slice();
    if (this.swap_) [c[0], c[1]] = [c[1], c[0]];
    return c;
  }

  private simple(type: string, coordinates: unknown): any {
    return {type, coordinates: this.positions(coordinates)};
  }

  private curves(type: string, list: Geometry[]): any {
    this.classes.add('circular-arcs');
    return {type, geometries: list.map((g) => this.encode(g))};
  }

  encode(g: Geometry): any {
    if (g instanceof CircularString && g.getControlPoints()) {
      this.classes.add('circular-arcs');
      return this.simple('CircularString', g.getControlPoints());
    }
    if (g instanceof CompoundCurve && g.getCurves()) return this.curves('CompoundCurve', g.getCurves()!);
    if (g instanceof CurvePolygon && g.getCurveRings()) return this.curves('CurvePolygon', g.getCurveRings()!);
    if (g instanceof MultiCurve && g.getCurves()) return this.curves('MultiCurve', g.getCurves()!);
    if (g instanceof MultiSurface && g.getSurfaces()) return this.curves('MultiSurface', g.getSurfaces()!);
    if (g instanceof Polyhedron || g instanceof MultiPolyhedron) {
      this.classes.add('polyhedra');
      return g instanceof Polyhedron ? this.simple('Polyhedron', g.getShells()) : this.simple('MultiPolyhedron', g.getPolyhedra());
    }
    if (g instanceof Prism) {
      this.classes.add('prisms');
      return {type: 'Prism', base: this.encode(g.getBase()), lower: g.lower, upper: g.upper};
    }
    if (g instanceof MultiPrism) return {type: 'MultiPrism', prisms: g.getPrisms().map((p) => this.encode(p))};
    if (g instanceof GeometryCollection) {
      // the members of a collection are plain GeoJSON types
      const members = (linear(g) as GeometryCollection).getGeometries();
      return {type: 'GeometryCollection', geometries: members.map((m) => this.simple(m.getType(), m.getCoordinates()))};
    }
    const type = g instanceof Point ? 'Point' : g instanceof MultiPoint ? 'MultiPoint' : g instanceof LineString ? 'LineString' : null;
    if (type) return this.simple(type, (g as Point).getCoordinates());
    if (g instanceof MultiLineString) return this.simple('MultiLineString', g.getCoordinates());
    if (g instanceof Polygon) return this.simple('Polygon', g.getCoordinates());
    return this.simple('MultiPolygon', (g as MultiPolygon).getCoordinates());
  }
}
