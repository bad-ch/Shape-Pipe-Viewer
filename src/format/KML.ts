import {Color, SRGBColorSpace} from 'three';
import Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {get as getProjection, type ProjectionLike} from '../proj';
import Style, {CircleStyle, createDefaultStyle, Fill, Stroke, type ColorLike} from '../style/Style';
import {getChild, getChildren, getChildText, getDescendants, getText, type XmlElement} from '../xml';
import {element, escapeXml, formatNumber, toData, transformGeometry, xmlRoot, type ReadOptions, type WriteOptions} from './common';

export type KMLOptions = {
  featureProjection?: ProjectionLike;
  /** The styles of the file become feature styles (default true); features without one get the layer style. */
  extractStyles?: boolean;
  /** Feature styles (not style functions) are written (default true). */
  writeStyles?: boolean;
};

type KMLStyle = {
  line?: {color?: number[]; width?: number};
  poly?: {color?: number[]; fill: boolean; outline: boolean};
  icon?: {color?: number[]; scale: number};
};

/** Radius in px of the circle drawn for a placemark with an `IconStyle` of scale 1 (icon images are not loaded). */
const ICON_RADIUS = 5;
const WHITE = [255, 255, 255, 1];
const TEXT_KEYS = ['name', 'visibility', 'open', 'address', 'phoneNumber', 'description'];
const GEOMETRIES = ['Point', 'LineString', 'LinearRing', 'Polygon', 'MultiGeometry', 'Track', 'MultiTrack'];

/**
 * `spv/format/KML` (read + write of KML 2.2 placemarks). The altitude is the third coordinate; `altitudeMode` and
 * `extrude` are properties of the geometry. `gx:Track` is a line string with the `times` of its vertices.
 * Network links, overlays, label and balloon styles and KMZ archives are not supported.
 */
export default class KML {
  dataProjection: ProjectionLike = getProjection('EPSG:4326') ?? undefined;
  defaultFeatureProjection: ProjectionLike;
  private extractStyles_: boolean;
  private writeStyles_: boolean;

  constructor(options: KMLOptions = {}) {
    this.defaultFeatureProjection = options.featureProjection ? (getProjection(options.featureProjection) ?? undefined) : undefined;
    this.extractStyles_ = options.extractStyles ?? true;
    this.writeStyles_ = options.writeStyles ?? true;
  }

  getType(): string {
    return 'xml';
  }

  readProjection(_source?: unknown): ProjectionLike {
    return this.dataProjection;
  }

  /** The name of the first `Document` (or folder) of the file. */
  readName(source: string | object): string | undefined {
    const root = xmlRoot(source, ['kml', 'Document', 'Folder', 'Placemark']);
    const container = root.localName === 'kml' ? (getChild(root, 'Document') ?? getChild(root, 'Folder') ?? getChild(root, 'Placemark')) : root;
    return container && getChildText(container, 'name');
  }

  /** The placemarks of all documents and folders. */
  readFeatures(source: string | object, options?: ReadOptions): Feature[] {
    const root = xmlRoot(source, ['kml', 'Document', 'Folder', 'Placemark']);
    const shared = this.extractStyles_ ? readSharedStyles(root) : new Map<string, KMLStyle>();
    const styles = new Map<string, Style>();
    const placemarks = root.localName === 'Placemark' ? [root] : getDescendants(root, 'Placemark');
    return placemarks.map((placemark) => {
      const feature = new Feature();
      const id = placemark.getAttribute('id');
      if (id) feature.setId(id);
      readProperties(placemark, feature);
      const el = getChildren(placemark).find((c) => GEOMETRIES.includes(c.localName));
      const geometry = el && readGeometry(el);
      if (geometry) feature.setGeometry(transformGeometry(geometry, this.dataProjection, options?.featureProjection ?? this.defaultFeatureProjection));
      if (this.extractStyles_) {
        const url = getChildText(placemark, 'styleUrl') ?? '';
        const inline = getChild(placemark, 'Style');
        const kml: KMLStyle = {...shared.get(url.slice(url.indexOf('#') + 1)), ...(inline && readStyle(inline))};
        if (kml.line || kml.poly || kml.icon) {
          const areal = geometry instanceof Polygon || geometry instanceof MultiPolygon;
          // features which share a style of the file share the style object
          const key = inline ? '' : `${url} ${areal}`;
          let style = styles.get(key);
          if (!style) {
            style = createStyle(kml, areal);
            if (key) styles.set(key, style);
          }
          feature.setStyle(style);
        }
      }
      return feature;
    });
  }

  readFeature(source: string | object, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  writeFeatures(features: Feature[], options?: WriteOptions): string {
    const placemarks = features.map((f) => this.writePlacemark(f, options)).join('');
    return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>${placemarks}</Document></kml>`;
  }

  private writePlacemark(feature: Feature, options?: WriteOptions): string {
    const id = feature.getId();
    const properties = feature.getProperties();
    delete properties[feature.getGeometryName()];
    let data = '';
    for (const [key, value] of Object.entries(properties)) {
      if (TEXT_KEYS.includes(key) || value === undefined || value === null || typeof value === 'function') continue;
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      data += `<Data name="${escapeXml(key)}"><value>${escapeXml(text)}</value></Data>`;
    }
    const geometry = feature.getGeometry();
    let style = '';
    const own = feature.getStyle();
    if (this.writeStyles_ && own && typeof own !== 'function') {
      const first = Array.isArray(own) ? own[0] : own;
      if (first) style = writeStyle(first);
    }
    return (
      `<Placemark${id === undefined ? '' : ` id="${escapeXml(id)}"`}>` +
      TEXT_KEYS.map((key) => element(key, properties[key])).join('') +
      style +
      (data && `<ExtendedData>${data}</ExtendedData>`) +
      (geometry ? writeGeometry(geometry, toData(geometry, options?.featureProjection ?? this.defaultFeatureProjection, this.dataProjection), options?.decimals) : '') +
      `</Placemark>`
    );
  }
}

function readProperties(placemark: XmlElement, feature: Feature): void {
  const set = (key: string | null | undefined, value: unknown) => {
    // data named like the geometry would replace it
    if (key && value !== undefined && key !== feature.getGeometryName()) feature.set(key, value, true);
  };
  for (const key of TEXT_KEYS) {
    const value = getChildText(placemark, key);
    set(key, key === 'visibility' || key === 'open' ? (value === undefined ? undefined : value === '1' || value === 'true') : value);
  }
  set('timestamp', getText(getChild(getChild(placemark, 'TimeStamp') ?? placemark, 'when')));
  const extended = getChild(placemark, 'ExtendedData');
  if (!extended) return;
  for (const data of getChildren(extended, 'Data')) set(data.getAttribute('name'), getChildText(data, 'value'));
  for (const data of getDescendants(extended, 'SimpleData')) set(data.getAttribute('name'), getText(data));
}

/** `lon,lat[,alt]` tuples separated by white space. */
function readCoordinates(el: XmlElement): Coordinate[] {
  const text = getChildText(el, 'coordinates') ?? '';
  const out: Coordinate[] = [];
  for (const tuple of text.replace(/\s*,\s*/g, ',').split(/\s+/)) {
    const c = tuple.split(',').map(parseFloat);
    if (c.length >= 2 && c.every(Number.isFinite)) out.push(c.slice(0, 3));
  }
  return out;
}

function readRings(polygon: XmlElement): Coordinate[][] {
  const rings = (boundary: string) => getChildren(polygon, boundary).flatMap((b) => getChildren(b, 'LinearRing').map(readCoordinates));
  const outer = rings('outerBoundaryIs')[0];
  return outer?.length ? [outer, ...rings('innerBoundaryIs').filter((r) => r.length)] : [];
}

function readTrack(track: XmlElement): {coordinates: Coordinate[]; times: Array<string | undefined>} {
  const when = getChildren(track, 'when').map(getText);
  const coordinates: Coordinate[] = [];
  const times: Array<string | undefined> = [];
  getChildren(track, 'coord').forEach((el, i) => {
    const c = (getText(el) ?? '').split(/\s+/).map(parseFloat);
    if (c.length < 2 || !c.every(Number.isFinite)) return;
    coordinates.push(c.slice(0, 3));
    times.push(when[i]);
  });
  return {coordinates, times};
}

function readGeometry(el: XmlElement): Geometry | null {
  let geometry: Geometry | null = null;
  switch (el.localName) {
    case 'Point': {
      const c = readCoordinates(el);
      if (c.length) geometry = new Point(c[0]);
      break;
    }
    case 'LineString': {
      const c = readCoordinates(el);
      if (c.length) geometry = new LineString(c);
      break;
    }
    case 'LinearRing': {
      const c = readCoordinates(el);
      if (c.length) geometry = new Polygon([c]);
      break;
    }
    case 'Polygon': {
      const rings = readRings(el);
      if (rings.length) geometry = new Polygon(rings);
      break;
    }
    case 'Track': {
      const {coordinates, times} = readTrack(el);
      if (coordinates.length) {
        geometry = new LineString(coordinates);
        geometry.set('times', times, true);
      }
      break;
    }
    case 'MultiTrack': {
      const tracks = getChildren(el, 'Track').map(readTrack).filter((t) => t.coordinates.length);
      if (tracks.length) {
        geometry = new MultiLineString(tracks.map((t) => t.coordinates));
        geometry.set('times', tracks.map((t) => t.times), true);
      }
      break;
    }
    case 'MultiGeometry': {
      const members = getChildren(el)
        .filter((c) => GEOMETRIES.includes(c.localName))
        .map(readGeometry)
        .filter((g): g is Geometry => !!g);
      if (!members.length) return null;
      if (members.every((g) => g instanceof Point)) geometry = new MultiPoint(members.map((g) => (g as Point).getCoordinates()));
      else if (members.every((g) => g instanceof LineString)) geometry = new MultiLineString(members.map((g) => (g as LineString).getCoordinates()));
      else if (members.every((g) => g instanceof Polygon)) geometry = new MultiPolygon(members.map((g) => (g as Polygon).getCoordinates()));
      else return new GeometryCollection(members);
      for (const key of ['altitudeMode', 'extrude']) {
        const value = members[0].get(key);
        if (value !== undefined) geometry.set(key, value, true);
      }
      return geometry;
    }
  }
  if (geometry) {
    const altitudeMode = getChildText(el, 'altitudeMode');
    if (altitudeMode) geometry.set('altitudeMode', altitudeMode, true);
    const extrude = getChildText(el, 'extrude');
    if (extrude !== undefined) geometry.set('extrude', extrude === '1' || extrude === 'true', true);
  }
  return geometry;
}

/** `aabbggrr` → `[r, g, b, a]`. */
function readColor(el: XmlElement): number[] | undefined {
  const hex = /^#?([0-9a-f]{8})$/i.exec(getChildText(el, 'color') ?? '')?.[1];
  if (!hex) return undefined;
  const byte = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  return [byte(6), byte(4), byte(2), Math.round((byte(0) / 255) * 1000) / 1000];
}

function readNumber(el: XmlElement, name: string): number | undefined {
  const value = parseFloat(getChildText(el, name) ?? '');
  return Number.isFinite(value) ? value : undefined;
}

function readStyle(el: XmlElement): KMLStyle {
  const out: KMLStyle = {};
  const line = getChild(el, 'LineStyle');
  if (line) out.line = {color: readColor(line), width: readNumber(line, 'width')};
  const poly = getChild(el, 'PolyStyle');
  if (poly) out.poly = {color: readColor(poly), fill: getChildText(poly, 'fill') !== '0', outline: getChildText(poly, 'outline') !== '0'};
  const icon = getChild(el, 'IconStyle');
  if (icon) out.icon = {color: readColor(icon), scale: readNumber(icon, 'scale') ?? 1};
  return out;
}

/** Styles and style maps (their `normal` style) by id. */
function readSharedStyles(root: XmlElement): Map<string, KMLStyle> {
  const styles = new Map<string, KMLStyle>();
  for (const el of getDescendants(root, 'Style')) {
    const id = el.getAttribute('id');
    if (id) styles.set(id, readStyle(el));
  }
  for (const map of getDescendants(root, 'StyleMap')) {
    const id = map.getAttribute('id');
    const normal = getChildren(map, 'Pair').find((pair) => getChildText(pair, 'key') === 'normal');
    if (!id || !normal) continue;
    const inline = getChild(normal, 'Style');
    const url = getChildText(normal, 'styleUrl') ?? '';
    const style = inline ? readStyle(inline) : styles.get(url.slice(url.indexOf('#') + 1));
    if (style) styles.set(id, style);
  }
  return styles;
}

/** What the file leaves out is taken from the default style. */
function createStyle(kml: KMLStyle, areal: boolean): Style {
  const fallback = createDefaultStyle()[0];
  const fill = kml.poly ? (kml.poly.fill ? new Fill({color: kml.poly.color ?? WHITE}) : undefined) : fallback.getFill()!;
  const stroke = kml.line ? new Stroke({color: kml.line.color ?? WHITE, width: kml.line.width ?? 1}) : fallback.getStroke()!;
  let image = fallback.getImage() ?? undefined;
  if (kml.icon) {
    const {color, scale} = kml.icon;
    image =
      scale > 0
        ? new CircleStyle({radius: ICON_RADIUS * scale, fill: color ? new Fill({color}) : fallback.getFill()!, stroke: fallback.getStroke()!})
        : undefined;
  }
  return new Style({fill, stroke: areal && kml.poly && !kml.poly.outline ? undefined : stroke, image});
}

/** CSS colour or `[r, g, b, a]` → `aabbggrr`; `undefined` for gradients and patterns. */
function writeColor(color: ColorLike): string | undefined {
  let rgba: number[];
  if (Array.isArray(color)) {
    rgba = [color[0], color[1], color[2], color[3] ?? 1];
  } else if (typeof color === 'string') {
    const s = color.trim();
    const functional = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(s);
    const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s)?.[1];
    if (functional) {
      const a = functional[4];
      rgba = [+functional[1], +functional[2], +functional[3], a === undefined ? 1 : a.endsWith('%') ? parseFloat(a) / 100 : +a];
    } else if (hex) {
      const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
      const byte = (i: number) => parseInt(full.slice(i, i + 2), 16);
      rgba = [byte(0), byte(2), byte(4), full.length === 8 ? byte(6) / 255 : 1];
    } else if (s === 'transparent') {
      rgba = [0, 0, 0, 0];
    } else {
      // named colours and hsl()
      const c = new Color().setStyle(s, SRGBColorSpace).getHex(SRGBColorSpace);
      rgba = [(c >> 16) & 255, (c >> 8) & 255, c & 255, 1];
    }
  } else {
    return undefined;
  }
  const [r, g, b, a] = rgba;
  return [a * 255, b, g, r].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function writeStyle(style: Style): string {
  const stroke = style.getStroke();
  const fill = style.getFill();
  const image = style.getImage();
  let out = '';
  if (image instanceof CircleStyle) {
    const color = image.getFill()?.getColor();
    out += `<IconStyle>${element('color', color && writeColor(color))}<scale>${image.getRadius() / ICON_RADIUS}</scale></IconStyle>`;
  }
  if (stroke) {
    const color = stroke.getColor();
    out += `<LineStyle>${element('color', color && writeColor(color))}<width>${stroke.getWidth() ?? 1}</width></LineStyle>`;
  }
  const color = fill?.getColor();
  out += `<PolyStyle>${element('color', color && writeColor(color))}<fill>${fill ? 1 : 0}</fill><outline>${stroke ? 1 : 0}</outline></PolyStyle>`;
  return `<Style>${out}</Style>`;
}

/** `source` holds the properties, `data` the coordinates in the data projection. */
function writeGeometry(source: Geometry, data: Geometry, decimals?: number): string {
  const extrude = source.get('extrude');
  const options = (extrude === undefined ? '' : `<extrude>${extrude ? 1 : 0}</extrude>`) + element('altitudeMode', source.get('altitudeMode'));
  const coordinates = (list: Coordinate[]) => `<coordinates>${list.map((c) => c.map((v) => formatNumber(v, decimals)).join(',')).join(' ')}</coordinates>`;
  const point = (c: Coordinate) => `<Point>${options}${coordinates([c])}</Point>`;
  const line = (c: Coordinate[]) => `<LineString>${options}${coordinates(c)}</LineString>`;
  const polygon = (rings: Coordinate[][]) =>
    `<Polygon>${options}` +
    rings
      .map((ring, i) => {
        const boundary = i === 0 ? 'outerBoundaryIs' : 'innerBoundaryIs';
        return `<${boundary}><LinearRing>${coordinates(ring)}</LinearRing></${boundary}>`;
      })
      .join('') +
    `</Polygon>`;
  const multi = (members: string[]) => `<MultiGeometry>${members.join('')}</MultiGeometry>`;

  if (data instanceof Point) return point(data.getCoordinates());
  // lines whose vertices all have a time are written as tracks
  const times = source.get('times');
  const timed = (c: Coordinate[], t: unknown): t is string[] => Array.isArray(t) && t.length === c.length && t.every((v) => typeof v === 'string');
  const track = (c: Coordinate[], t: string[]) =>
    `<gx:Track>${options}${t.map((v) => element('when', v)).join('')}` +
    c.map((p) => element('gx:coord', p.map((v) => formatNumber(v, decimals)).join(' '))).join('') +
    `</gx:Track>`;
  if (data instanceof LineString) {
    const c = data.getCoordinates();
    return timed(c, times) ? track(c, times) : line(c);
  }
  if (data instanceof MultiLineString) {
    const lines = data.getCoordinates();
    if (lines.every((c, i) => timed(c, times?.[i]))) return `<gx:MultiTrack>${lines.map((c, i) => track(c, times[i])).join('')}</gx:MultiTrack>`;
  }
  if (data instanceof Polygon) return polygon(data.getCoordinates());
  if (data instanceof MultiPoint) return multi(data.getCoordinates().map(point));
  if (data instanceof MultiLineString) return multi(data.getCoordinates().map(line));
  if (data instanceof MultiPolygon) return multi(data.getCoordinates().map(polygon));
  const sources = (source as GeometryCollection).getGeometries();
  return multi((data as GeometryCollection).getGeometries().map((g, i) => writeGeometry(sources[i], g, decimals)));
}
