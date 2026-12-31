import Feature from '../Feature';
import type {Coordinate} from '../extent';
import {CircularString, CompoundCurve, CurvePolygon, linearizeArcs, MAX_ARC_ANGLE, MultiCurve, MultiSurface} from '../geom/curves';
import Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {MultiPolyhedron, Polyhedron, type Shell} from '../geom/solids';
import {get as getProjection, type ProjectionLike} from '../proj';
import {getChild, getChildren, getText, parseXml, type XmlElement} from '../xml';
import {escapeXml, formatNumber, hasZ, horizontalCode, northFirst, toData, transformGeometry, type ReadOptions, type WriteOptions} from './common';

export type GMLOptions = {
  /** Projection of geometries without `srsName`, and of what is written (default `EPSG:4326`). */
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
  /**
   * Order of the coordinates, `'xy'` (easting / longitude first) or `'yx'`, instead of the one `srsName` implies: the
   * official order for `urn:ogc:def:crs:…` and `http://www.opengis.net/def/crs/…`, `'xy'` for `EPSG:…`.
   */
  axisOrder?: 'xy' | 'yx';
  /** Largest angle of an arc (radians) which one line segment stands for (default 4°). */
  maxArcAngle?: number;
  /** Element name of written features (default `feature`). */
  featureType?: string;
  /** Namespace and prefix of the written feature elements. */
  featureNS?: string;
  featurePrefix?: string;
};

const GML_NS = 'http://www.opengis.net/gml/3.2';

const GEOMETRIES = new Set([
  'Point', 'LineString', 'LinearRing', 'Curve', 'CompositeCurve', 'OrientableCurve', 'Polygon', 'Surface', 'PolyhedralSurface',
  'TriangulatedSurface', 'Tin', 'CompositeSurface', 'OrientableSurface', 'Solid', 'CompositeSolid', 'MultiPoint', 'MultiLineString',
  'MultiCurve', 'MultiPolygon', 'MultiSurface', 'MultiSolid', 'MultiGeometry',
]);

/** What a geometry element inherits from those around it. */
type Context = {
  srsName?: string;
  dimension?: number;
  /** Elements with a `gml:id`, for `xlink:href="#id"`; built when the first one is followed. */
  ids: () => Map<string, XmlElement>;
};

/** A geometry being read: coordinates of the file, x / longitude first. */
type Crs = {code: string | null; swap: boolean};

const gmlId = (el: XmlElement) => el.getAttribute('gml:id') ?? el.getAttribute('id') ?? el.getAttribute('fid');

const elements = (el: XmlElement) => getChildren(el);

function inherit(el: XmlElement, context: Context): Context {
  const srsName = el.getAttribute('srsName') ?? context.srsName;
  const dimension = Number(el.getAttribute('srsDimension') ?? el.getAttribute('dimension')) || context.dimension;
  return srsName === context.srsName && dimension === context.dimension ? context : {...context, srsName, dimension};
}

/** `srsName` in one of its many spellings → registered code and axis order. */
function readSrsName(srsName: string): Crs {
  if (/CRS:?84h?$/i.test(srsName)) return {code: 'EPSG:4326', swap: false};
  // of a compound (`crs,crs:EPSG::25832,crs:EPSG::7837`) the horizontal part comes first
  const official = /(?:crs:EPSG:(?:[\d.]*:)?|\/def\/crs\/EPSG\/[\d.]+\/)(\d+)/i.exec(srsName)?.[1];
  const short = /(?:^EPSG:|epsg\.xml#)(\d+)$/i.exec(srsName)?.[1];
  const epsg = official ?? short;
  const code = epsg ? horizontalCode(epsg) : srsName;
  if (!getProjection(code)) throw new Error(`GML: unknown srsName "${srsName}" (register it with proj4)`);
  return {code, swap: official !== undefined && northFirst(code)};
}

/** Full circle through three points, as five control points. */
function circleControl(points: Coordinate[]): Coordinate[] {
  const [p1, p2, p3] = points;
  const [bx, by, cx, cy] = [p2[0] - p1[0], p2[1] - p1[1], p3[0] - p1[0], p3[1] - p1[1]];
  const cross = bx * cy - by * cx;
  if (!cross) return [p1, p2, p3];
  const x = p1[0] + (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / (2 * cross);
  const y = p1[1] + (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / (2 * cross);
  const sign = Math.sign(cross);
  const a1 = Math.atan2(p1[1] - y, p1[0] - x);
  const a3 = Math.atan2(p3[1] - y, p3[0] - x);
  // a point half way from p3 back to p1
  const sweep = (((sign * (a1 - a3)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const radius = Math.hypot(p1[0] - x, p1[1] - y);
  const angle = a3 + (sign * sweep) / 2;
  const q = [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  if (p1.length > 2) q.push((p1[2] + p3[2]) / 2);
  return [p1, p2, p3, q, p1.slice()];
}

const isCurve = (line: LineString) => line instanceof CircularString || line instanceof CompoundCurve;

/** The same curve, run through the other way. */
function reversed(line: LineString): LineString {
  const coordinates = line.getCoordinates().slice().reverse();
  if (line instanceof CircularString) return new CircularString(line.getControlPoints()!.slice().reverse(), coordinates);
  const curves = line instanceof CompoundCurve && line.getCurves();
  return curves ? new CompoundCurve(curves.map(reversed).reverse()) : new LineString(coordinates);
}

/** One curve of connected parts. */
function combineCurves(parts: LineString[]): LineString | null {
  if (parts.length < 2) return parts[0] ?? null;
  if (parts.some(isCurve)) return new CompoundCurve(parts);
  return new LineString(
    parts.flatMap((part, i) => {
      const line = part.getCoordinates();
      const previous = i ? parts[i - 1].getCoordinates().at(-1) : undefined;
      // the connecting point once
      return previous && line[0].every((v, k) => v === previous[k]) ? line.slice(1) : line;
    }),
  );
}

function makePolygon(rings: LineString[]): Polygon {
  return rings.some(isCurve) ? new CurvePolygon(rings) : new Polygon(rings.map((r) => r.getCoordinates()));
}

function makeMultiSurface(surfaces: Polygon[]): MultiPolygon {
  return surfaces.some((s) => s instanceof CurvePolygon) ? new MultiSurface(surfaces) : new MultiPolygon(surfaces.map((s) => s.getCoordinates()));
}

/**
 * `spv/format/GML` – reads GML 2, 3.1 and 3.2 (WFS responses, feature collections or single geometries) and writes
 * GML 3.2. Arcs become the classes of `geom/curves`, solids polyhedra. The first geometry property of a feature is its
 * geometry, under the name of that property; other properties are text (nested elements are objects).
 */
export default class GML {
  dataProjection: ProjectionLike;
  defaultFeatureProjection: ProjectionLike;
  private axisOrder_: GMLOptions['axisOrder'];
  private maxArcAngle_: number;
  private featureType_: string;
  private featureNS_: string;
  private featurePrefix_: string;

  constructor(options: GMLOptions = {}) {
    this.dataProjection = options.dataProjection ? (getProjection(options.dataProjection) ?? undefined) : undefined;
    this.defaultFeatureProjection = options.featureProjection ? (getProjection(options.featureProjection) ?? undefined) : undefined;
    this.axisOrder_ = options.axisOrder;
    this.maxArcAngle_ = options.maxArcAngle ?? MAX_ARC_ANGLE;
    this.featureType_ = options.featureType ?? 'feature';
    this.featureNS_ = options.featureNS ?? 'urn:spv:features';
    this.featurePrefix_ = options.featurePrefix ?? 'spv';
  }

  getType(): string {
    return 'xml';
  }

  /** The `srsName` of the collection or of its bounds, else the `dataProjection`. */
  readProjection(source: string | object): ProjectionLike {
    const root = this.root(source);
    const srsName = this.collectionContext(root).srsName;
    return srsName ? (getProjection(readSrsName(srsName).code!) ?? undefined) : this.dataProjection;
  }

  // ---- reading -----------------------------------------------------------------------------------------------------

  readFeatures(source: string | object, options?: ReadOptions): Feature[] {
    const root = this.root(source);
    if (GEOMETRIES.has(root.localName)) {
      const geometry = this.readElement(root, this.collectionContext(root), options);
      return geometry ? [new Feature(geometry)] : [];
    }
    return this.readMembers(root, this.collectionContext(root), options);
  }

  readFeature(source: string | object, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  /** A geometry element, or the first geometry of a document. */
  readGeometry(source: string | object, options?: ReadOptions): Geometry | null {
    const root = this.root(source);
    if (GEOMETRIES.has(root.localName)) return this.readElement(root, this.collectionContext(root), options);
    return this.readFeatures(source, options)[0]?.getGeometry() ?? null;
  }

  private root(source: string | object): XmlElement {
    const root = typeof source === 'string' ? parseXml(source.replace(/^\uFEFF/, '').trimStart()) : (((source as any).documentElement ?? source) as XmlElement);
    if (root.localName === 'ExceptionReport' || root.localName === 'ServiceExceptionReport') {
      throw new Error('GML: the server reports ' + (root.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300));
    }
    return root;
  }

  private collectionContext(root: XmlElement): Context {
    let ids: Map<string, XmlElement> | undefined;
    const index = (el: XmlElement, map: Map<string, XmlElement>) => {
      const id = gmlId(el);
      if (id) map.set(id, el);
      for (const child of elements(el)) index(child, map);
      return map;
    };
    const bounds = getChild(root, 'boundedBy');
    const envelope = bounds && elements(bounds)[0];
    const context = inherit(root, {ids: () => (ids ??= index(root, new Map()))});
    return envelope ? inherit(envelope, context) : context;
  }

  /** The features of a collection (`featureMember`, `featureMembers`, `member`), else `el` is a feature itself. */
  private readMembers(el: XmlElement, context: Context, options?: ReadOptions): Feature[] {
    const members = elements(el).filter((c) => c.localName === 'featureMember' || c.localName === 'featureMembers' || c.localName === 'member');
    if (!members.length) return /Collection$/.test(el.localName) ? [] : [this.readFeatureElement(el, context, options)];
    // WFS 2.0 nests one collection per feature type
    return members.flatMap((m) => elements(m).flatMap((c) => (/Collection$/.test(c.localName) ? this.readMembers(c, context, options) : [this.readFeatureElement(c, context, options)])));
  }

  private readFeatureElement(el: XmlElement, context: Context, options?: ReadOptions): Feature {
    const feature = new Feature();
    const id = gmlId(el);
    if (id) feature.setId(id);
    const values = new Map<string, unknown>();
    let geometryName: string | undefined;
    for (const property of elements(el)) {
      const name = property.localName;
      if (name === 'boundedBy') continue;
      const child = elements(property)[0];
      let value: unknown;
      if (child && GEOMETRIES.has(child.localName)) {
        value = this.readElement(child, context, options) ?? null;
        if (value) geometryName ??= name;
      } else {
        value = readValue(property);
      }
      // repeated properties become a list
      const previous = values.get(name);
      values.set(name, previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value]);
    }
    if (geometryName) feature.setGeometryName(geometryName);
    for (const [name, value] of values) {
      // a text property must not take the place of the geometry
      if (name === feature.getGeometryName() && !(value instanceof Geometry)) continue;
      feature.set(name, value, true);
    }
    return feature;
  }

  private readElement(el: XmlElement, context: Context, options?: ReadOptions): Geometry | null {
    const inner = inherit(el, context);
    const crs: Crs = inner.srsName ? readSrsName(inner.srsName) : {code: null, swap: false};
    if (this.axisOrder_) crs.swap = this.axisOrder_ === 'yx';
    const geometry = this.decode(el, inner, crs);
    const data = crs.code ?? options?.dataProjection ?? this.dataProjection;
    return geometry && transformGeometry(geometry, data, options?.featureProjection ?? this.defaultFeatureProjection);
  }

  /** `pos`, `posList`, `coordinates`, `coord` or point members of `el`. */
  private positions(el: XmlElement, context: Context, crs: Crs): Coordinate[] {
    const out: Coordinate[] = [];
    const add = (values: number[]) => {
      if (values.length < 2 || !values.every(Number.isFinite)) throw new Error(`GML: bad coordinates in <${el.localName}>`);
      if (crs.swap) [values[0], values[1]] = [values[1], values[0]];
      out.push(values);
    };
    const numbers = (text: string | undefined) => (text ? text.split(/\s+/).map(Number) : []);
    for (const child of elements(el)) {
      const name = child.localName;
      if (name === 'pos') {
        add(numbers(getText(child)));
      } else if (name === 'posList') {
        const values = numbers(getText(child));
        const size = inherit(child, context).dimension ?? 2;
        if (values.length % size) throw new Error(`GML: posList of ${values.length} numbers with dimension ${size}`);
        for (let i = 0; i < values.length; i += size) add(values.slice(i, i + size));
      } else if (name === 'coordinates') {
        // GML 2: "x,y x,y"
        const cs = child.getAttribute('cs') ?? ',';
        const ts = child.getAttribute('ts') ?? ' ';
        const decimal = child.getAttribute('decimal') ?? '.';
        const text = getText(child) ?? '';
        const tuples = ts.trim() ? text.split(ts) : text.split(/\s+/);
        for (const tuple of tuples) if (tuple.trim()) add(tuple.trim().split(cs).map((v) => Number(decimal === '.' ? v : v.replace(decimal, '.'))));
      } else if (name === 'coord') {
        add(['X', 'Y', 'Z'].map((axis) => getText(getChild(child, axis))).filter((v) => v !== undefined).map(Number));
      } else if (name === 'pointProperty' || name === 'pointRep') {
        for (const point of elements(child)) out.push(...this.positions(point, inherit(point, context), crs));
      }
    }
    return out;
  }

  /** The content of the member elements of the given names; follows `xlink:href="#id"`. */
  private members(el: XmlElement, context: Context, ...names: string[]): XmlElement[] {
    return elements(el)
      .filter((c) => names.includes(c.localName))
      .flatMap((member) => {
        const href = member.getAttribute('xlink:href') ?? member.getAttribute('href');
        if (!href) return elements(member);
        const target = context.ids().get(href.replace(/^#/, ''));
        if (!target) throw new Error(`GML: cannot follow ${href}`);
        return [target];
      });
  }

  /** The segments and members a curve consists of, in order. */
  private curveParts(el: XmlElement, context: Context, crs: Crs): LineString[] {
    const inner = inherit(el, context);
    const arcs = (control: Coordinate[]) => new CircularString(control, linearizeArcs(control, this.maxArcAngle_));
    switch (el.localName) {
      case 'Curve':
        return elements(getChild(el, 'segments') ?? el).map((segment) => {
          const points = this.positions(segment, inherit(segment, inner), crs);
          switch (segment.localName) {
            case 'LineStringSegment':
            case 'Geodesic':
            case 'GeodesicString':
              return new LineString(points);
            case 'Arc':
            case 'ArcString':
              return arcs(points);
            case 'Circle':
              return arcs(circleControl(points));
            default:
              throw new Error(`GML: unsupported curve segment <${segment.localName}>`);
          }
        });
      case 'CompositeCurve':
      case 'Ring':
        return this.members(el, inner, 'curveMember').flatMap((c) => this.curveParts(c, inner, crs));
      case 'OrientableCurve': {
        const parts = this.members(el, inner, 'baseCurve').flatMap((c) => this.curveParts(c, inner, crs));
        return el.getAttribute('orientation') === '-' ? parts.map(reversed).reverse() : parts;
      }
      default:
        return [new LineString(this.positions(el, inner, crs))];
    }
  }

  private curve(el: XmlElement, context: Context, crs: Crs): LineString | null {
    return combineCurves(this.curveParts(el, context, crs));
  }

  /** The polygons of a surface element. */
  private surfaces(el: XmlElement, context: Context, crs: Crs): Polygon[] {
    const inner = inherit(el, context);
    const ring = (boundary: XmlElement) => elements(boundary).map((r) => this.curve(r, inner, crs)!);
    const polygon = (patch: XmlElement) => {
      const exterior = elements(patch).filter((c) => c.localName === 'exterior' || c.localName === 'outerBoundaryIs');
      const interior = elements(patch).filter((c) => c.localName === 'interior' || c.localName === 'innerBoundaryIs');
      return makePolygon([...exterior, ...interior].flatMap(ring));
    };
    const patches = (...names: string[]) => elements(el).filter((c) => names.includes(c.localName)).flatMap(elements);
    switch (el.localName) {
      case 'Polygon':
        return [polygon(el)];
      case 'Surface':
      case 'PolyhedralSurface':
      case 'TriangulatedSurface':
      case 'Tin':
        return patches('patches', 'polygonPatches', 'trianglePatches').map(polygon);
      case 'CompositeSurface':
      case 'Shell':
        return this.members(el, inner, 'surfaceMember', 'surfaceMembers').flatMap((s) => this.surfaces(s, inner, crs));
      case 'OrientableSurface': {
        const surfaces = this.members(el, inner, 'baseSurface').flatMap((s) => this.surfaces(s, inner, crs));
        if (el.getAttribute('orientation') !== '-') return surfaces;
        // the faces of a solid: normals the other way round
        return surfaces.map((s) => makePolygon((s instanceof CurvePolygon ? s.getCurveRings()! : s.getCoordinates().map((r) => new LineString(r))).map(reversed)));
      }
      default:
        throw new Error(`GML: unsupported surface <${el.localName}>`);
    }
  }

  private shells(solid: XmlElement, context: Context, crs: Crs): Shell[] {
    const inner = inherit(solid, context);
    const boundaries = ['exterior', 'interior'].flatMap((name) => this.members(solid, inner, name));
    return boundaries.map((shell) => this.surfaces(shell, inner, crs).map((p) => p.getCoordinates()));
  }

  private decode(el: XmlElement, context: Context, crs: Crs): Geometry | null {
    switch (el.localName) {
      case 'Point': {
        const points = this.positions(el, context, crs);
        return points.length ? new Point(points[0]) : null;
      }
      case 'LineString':
      case 'LinearRing':
      case 'Curve':
      case 'CompositeCurve':
      case 'OrientableCurve':
        return this.curve(el, context, crs);
      case 'Polygon':
      case 'Surface':
      case 'PolyhedralSurface':
      case 'TriangulatedSurface':
      case 'Tin':
      case 'CompositeSurface':
      case 'OrientableSurface': {
        const surfaces = this.surfaces(el, context, crs);
        return surfaces.length > 1 ? makeMultiSurface(surfaces) : (surfaces[0] ?? null);
      }
      case 'Solid':
        return new Polyhedron(this.shells(el, context, crs));
      case 'CompositeSolid':
      case 'MultiSolid':
        return new MultiPolyhedron(this.members(el, context, 'solidMember', 'solidMembers').map((s) => this.shells(s, context, crs)));
      case 'MultiPoint':
        return new MultiPoint(this.members(el, context, 'pointMember', 'pointMembers').flatMap((p) => this.positions(p, inherit(p, context), crs)));
      case 'MultiLineString':
      case 'MultiCurve': {
        const curves = this.members(el, context, 'lineStringMember', 'curveMember', 'curveMembers').map((c) => this.curve(c, context, crs)!);
        return curves.some(isCurve) ? new MultiCurve(curves) : new MultiLineString(curves.map((c) => c.getCoordinates()));
      }
      case 'MultiPolygon':
      case 'MultiSurface':
        return makeMultiSurface(this.members(el, context, 'polygonMember', 'surfaceMember', 'surfaceMembers').flatMap((s) => this.surfaces(s, context, crs)));
      case 'MultiGeometry':
        return new GeometryCollection(
          this.members(el, context, 'geometryMember', 'geometryMembers')
            .map((g) => this.decode(g, inherit(g, context), crs))
            .filter((g): g is Geometry => !!g),
        );
      default:
        return null;
    }
  }

  // ---- writing -----------------------------------------------------------------------------------------------------

  /** A GML 3.2 feature collection. */
  writeFeatures(features: Feature[], options?: WriteOptions): string {
    const writer = this.writer(options);
    const prefix = this.featurePrefix_;
    const type = `${prefix}:${xmlName(this.featureType_)}`;
    const members = features.map((feature, i) => {
      const id = feature.getId() ?? i + 1;
      const geometryName = feature.getGeometryName();
      let content = '';
      for (const [key, value] of Object.entries(feature.getProperties())) {
        if (key !== geometryName) content += this.writeProperty(`${prefix}:${xmlName(key)}`, value, writer, options);
      }
      const geometry = feature.getGeometry();
      if (geometry) content += this.writeProperty(`${prefix}:${xmlName(geometryName)}`, geometry, writer, options);
      const gml = String(id);
      // a `gml:id` has to be an XML name
      return `<${prefix}:featureMember><${type} gml:id="${escapeXml(/^[\p{L}_][\p{L}\p{N}_.-]*$/u.test(gml) ? gml : xmlName(`f.${gml}`))}">${content}</${type}></${prefix}:featureMember>`;
    });
    return (
      `<?xml version="1.0" encoding="UTF-8"?><${prefix}:FeatureCollection xmlns:${prefix}="${escapeXml(this.featureNS_)}" xmlns:gml="${GML_NS}"` +
      ` xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${members.join('')}</${prefix}:FeatureCollection>`
    );
  }

  /** One geometry element with its `srsName`. */
  writeGeometry(geometry: Geometry, options?: WriteOptions): string {
    const writer = this.writer(options);
    const data = toData(geometry, options?.featureProjection ?? this.defaultFeatureProjection, writer.projection);
    return writer.geometry(data, `xmlns:gml="${GML_NS}" srsName="${writer.srsName}" `);
  }

  private writeProperty(name: string, value: unknown, writer: Writer, options?: WriteOptions): string {
    if (value === undefined || typeof value === 'function') return '';
    if (value === null) return `<${name} xsi:nil="true"/>`;
    if (value instanceof Geometry) {
      const data = toData(value, options?.featureProjection ?? this.defaultFeatureProjection, writer.projection);
      return `<${name}>${writer.geometry(data, `srsName="${writer.srsName}" `)}</${name}>`;
    }
    if (Array.isArray(value)) return value.map((v) => this.writeProperty(name, v, writer, options)).join('');
    if (typeof value === 'object') {
      const content = Object.entries(value).map(([k, v]) => this.writeProperty(`${this.featurePrefix_}:${xmlName(k)}`, v, writer, options));
      return `<${name}>${content.join('')}</${name}>`;
    }
    return `<${name}>${escapeXml(value)}</${name}>`;
  }

  private writer(options?: WriteOptions): Writer {
    const projection = getProjection(options?.dataProjection ?? this.dataProjection ?? 'EPSG:4326')!.getCode();
    return new Writer(projection, this.axisOrder_, options?.decimals);
  }
}

/** Nested elements become objects, `xsi:nil` `null`, everything else is text. */
function readValue(el: XmlElement): unknown {
  if (el.getAttribute('xsi:nil') === 'true') return null;
  const children = elements(el);
  if (!children.length) return getText(el) || (el.getAttribute('xlink:href') ?? '');
  const out: Record<string, unknown> = {};
  for (const child of children) {
    const value = readValue(child);
    const previous = out[child.localName];
    out[child.localName] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
  }
  return out;
}

/** A valid XML element name for a property key. */
function xmlName(key: string): string {
  const name = key.replace(/[^\p{L}\p{N}_.-]/gu, '_');
  return /^[\p{L}_]/u.test(name) ? name : `_${name}`;
}

/** Geometry elements in the output projection, each with its own `gml:id`. */
class Writer {
  readonly srsName: string;
  private swap_: boolean;
  private id_ = 0;

  constructor(
    readonly projection: string,
    axisOrder: GMLOptions['axisOrder'],
    private decimals_?: number,
  ) {
    const epsg = /^EPSG:(\d+)$/.exec(projection)?.[1];
    if (!epsg) throw new Error(`GML: no srsName for ${projection}`);
    const crs84 = projection === 'EPSG:4326';
    this.srsName = crs84 ? 'urn:ogc:def:crs:OGC:1.3:CRS84' : `urn:ogc:def:crs:EPSG::${epsg}`;
    this.swap_ = axisOrder ? axisOrder === 'yx' : !crs84 && northFirst(projection);
  }

  private element(name: string, content: string, attributes = ''): string {
    return `<gml:${name} ${attributes}gml:id="_g${++this.id_}">${content}</gml:${name}>`;
  }

  private positions(list: Coordinate[], tag: 'pos' | 'posList' = 'posList'): string {
    const z = hasZ(list);
    const values = list.map((c) => {
      const p = z ? [c[0], c[1], c[2] ?? 0] : [c[0], c[1]];
      if (this.swap_) [p[0], p[1]] = [p[1], p[0]];
      return p.map((v) => formatNumber(v, this.decimals_)).join(' ');
    });
    return `<gml:${tag}${z ? ' srsDimension="3"' : ''}>${values.join(' ')}</gml:${tag}>`;
  }

  private segments(line: LineString): string {
    if (line instanceof CompoundCurve && line.getCurves()) return line.getCurves()!.map((c) => this.segments(c)).join('');
    if (line instanceof CircularString && line.getControlPoints()) return `<gml:ArcString>${this.positions(line.getControlPoints()!)}</gml:ArcString>`;
    return `<gml:LineStringSegment>${this.positions(line.getCoordinates())}</gml:LineStringSegment>`;
  }

  private curve(line: LineString, attributes = ''): string {
    const curved = (line instanceof CircularString && line.getControlPoints()) || (line instanceof CompoundCurve && line.getCurves());
    return curved
      ? this.element('Curve', `<gml:segments>${this.segments(line)}</gml:segments>`, attributes)
      : this.element('LineString', this.positions(line.getCoordinates()), attributes);
  }

  private polygon(polygon: Polygon, attributes = ''): string {
    const curves = polygon instanceof CurvePolygon ? polygon.getCurveRings() : null;
    const rings = curves
      ? curves.map((c) => `<gml:Ring><gml:curveMember>${this.curve(c)}</gml:curveMember></gml:Ring>`)
      : polygon.getCoordinates().map((r) => `<gml:LinearRing>${this.positions(r)}</gml:LinearRing>`);
    const boundaries = rings.map((r, i) => (i ? `<gml:interior>${r}</gml:interior>` : `<gml:exterior>${r}</gml:exterior>`));
    return this.element('Polygon', boundaries.join(''), attributes);
  }

  private solid(shells: Shell[], attributes = ''): string {
    const content = shells.map((faces, i) => {
      const members = faces.map((f) => `<gml:surfaceMember>${this.polygon(new Polygon(f))}</gml:surfaceMember>`).join('');
      const boundary = i ? 'interior' : 'exterior';
      return `<gml:${boundary}>${this.element('Shell', members)}</gml:${boundary}>`;
    });
    return this.element('Solid', content.join(''), attributes);
  }

  private multi(name: string, member: string, list: string[], attributes: string): string {
    return this.element(name, list.map((g) => `<gml:${member}>${g}</gml:${member}>`).join(''), attributes);
  }

  geometry(g: Geometry, attributes = ''): string {
    if (g instanceof Point) return this.element('Point', this.positions([g.getCoordinates()], 'pos'), attributes);
    if (g instanceof LineString) return this.curve(g, attributes);
    if (g instanceof Polygon) return this.polygon(g, attributes);
    if (g instanceof MultiPoint) {
      return this.multi('MultiPoint', 'pointMember', g.getCoordinates().map((c) => this.geometry(new Point(c))), attributes);
    }
    if (g instanceof MultiLineString) {
      const curves = (g instanceof MultiCurve && g.getCurves()) || g.getCoordinates().map((c) => new LineString(c));
      return this.multi('MultiCurve', 'curveMember', curves.map((c) => this.curve(c)), attributes);
    }
    if (g instanceof Polyhedron) return this.solid(g.getShells(), attributes);
    if (g instanceof MultiPolyhedron) return this.multi('MultiSolid', 'solidMember', g.getPolyhedra().map((s) => this.solid(s)), attributes);
    if (g instanceof MultiPolygon) {
      const surfaces = (g instanceof MultiSurface && g.getSurfaces()) || g.getPolygons();
      return this.multi('MultiSurface', 'surfaceMember', surfaces.map((s) => this.polygon(s)), attributes);
    }
    // prisms have no GML equivalent: they are written as the collection of their faces
    return this.multi('MultiGeometry', 'geometryMember', (g as GeometryCollection).getGeometries().map((m) => this.geometry(m)), attributes);
  }
}
