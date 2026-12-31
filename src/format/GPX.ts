import Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, Point} from '../geom/geometries';
import {get as getProjection, type ProjectionLike} from '../proj';
import {getChild, getChildren, getChildText, type XmlElement} from '../xml';
import {element, escapeXml, formatNumber, toData, transformGeometry, xmlRoot, type ReadOptions, type WriteOptions} from './common';

export type GPXOptions = {featureProjection?: ProjectionLike};

/** Text children of `wpt`, `rte` and `trk` which become feature properties, in the order of the schema. */
const POINT_KEYS = ['name', 'cmt', 'desc', 'src', 'link', 'sym', 'type'];
const LINE_KEYS = ['name', 'cmt', 'desc', 'src', 'link', 'number', 'type'];

type Times = Array<string | undefined>;

/**
 * `spv/format/GPX` (read + write of GPX 1.1, reads 1.0 too): waypoints are points, routes line strings and tracks
 * multi line strings (one line per segment). The elevation is the third coordinate. The time of a waypoint is the
 * `time` property; the times of the vertices of a route or track are the `times` property of the geometry.
 */
export default class GPX {
  dataProjection: ProjectionLike = getProjection('EPSG:4326') ?? undefined;
  defaultFeatureProjection: ProjectionLike;

  constructor(options: GPXOptions = {}) {
    this.defaultFeatureProjection = options.featureProjection ? (getProjection(options.featureProjection) ?? undefined) : undefined;
  }

  getType(): string {
    return 'xml';
  }

  readProjection(_source?: unknown): ProjectionLike {
    return this.dataProjection;
  }

  readFeatures(source: string | object, options?: ReadOptions): Feature[] {
    const root = xmlRoot(source, ['gpx']);
    const out: Feature[] = [];
    for (const el of getChildren(root)) {
      let geometry: Geometry | undefined;
      const feature = new Feature();
      if (el.localName === 'wpt') {
        const point = readPosition(el);
        if (!point) continue;
        geometry = new Point(point);
        const time = getChildText(el, 'time');
        if (time) feature.set('time', time, true);
      } else if (el.localName === 'rte') {
        const {coordinates, times} = readPoints(el, 'rtept');
        if (coordinates.length) {
          geometry = new LineString(coordinates);
          if (times.some(Boolean)) geometry.set('times', times, true);
        }
      } else if (el.localName === 'trk') {
        const segments = getChildren(el, 'trkseg')
          .map((segment) => readPoints(segment, 'trkpt'))
          .filter((s) => s.coordinates.length);
        if (segments.length) {
          geometry = new MultiLineString(segments.map((s) => s.coordinates));
          if (segments.some((s) => s.times.some(Boolean))) geometry.set('times', segments.map((s) => s.times), true);
        }
      } else {
        continue;
      }
      for (const key of el.localName === 'wpt' ? POINT_KEYS : LINE_KEYS) {
        const value = key === 'link' ? getChild(el, key)?.getAttribute('href') : getChildText(el, key);
        if (value) feature.set(key, value, true);
      }
      if (geometry) feature.setGeometry(transformGeometry(geometry, this.dataProjection, options?.featureProjection ?? this.defaultFeatureProjection));
      out.push(feature);
    }
    return out;
  }

  readFeature(source: string | object, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  /** Points are written as waypoints, line strings as routes, multi line strings as tracks; polygons are left out. */
  writeFeatures(features: Feature[], options?: WriteOptions): string {
    const out = {wpt: '', rte: '', trk: ''};
    const featureProjection = options?.featureProjection ?? this.defaultFeatureProjection;
    const decimals = options?.decimals;
    const point = (tag: string, c: Coordinate, time: unknown, rest = '') =>
      `<${tag} lat="${formatNumber(c[1], decimals)}" lon="${formatNumber(c[0], decimals)}">` +
      (c.length > 2 ? element('ele', formatNumber(c[2], decimals)) : '') +
      element('time', time) +
      rest +
      `</${tag}>`;
    const points = (tag: string, line: Coordinate[], times?: Times) => line.map((c, i) => point(tag, c, times?.[i])).join('');

    for (const feature of features) {
      const geometry = feature.getGeometry();
      if (!geometry) continue;
      const details = (keys: string[]) =>
        keys
          .map((key) => {
            const value = feature.get(key);
            if (key !== 'link') return element(key, value);
            return value ? `<link href="${escapeXml(value)}"/>` : '';
          })
          .join('');
      const add = (source: Geometry, data: Geometry) => {
        // read from the original: the transformed copy has no properties
        const times = source.get('times');
        if (data instanceof Point) {
          out.wpt += point('wpt', data.getCoordinates(), feature.get('time'), details(POINT_KEYS));
        } else if (data instanceof MultiPoint) {
          for (const c of data.getCoordinates()) out.wpt += point('wpt', c, feature.get('time'), details(POINT_KEYS));
        } else if (data instanceof LineString) {
          out.rte += `<rte>${details(LINE_KEYS)}${points('rtept', data.getCoordinates(), times)}</rte>`;
        } else if (data instanceof MultiLineString) {
          const segments = data.getCoordinates().map((line, i) => `<trkseg>${points('trkpt', line, times?.[i])}</trkseg>`);
          out.trk += `<trk>${details(LINE_KEYS)}${segments.join('')}</trk>`;
        } else if (data instanceof GeometryCollection) {
          data.getGeometries().forEach((g, i) => add((source as GeometryCollection).getGeometries()[i], g));
        }
      };
      add(geometry, toData(geometry, featureProjection, this.dataProjection));
    }
    return `<?xml version="1.0" encoding="UTF-8"?><gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="spv">${out.wpt}${out.rte}${out.trk}</gpx>`;
  }
}

/** `[lon, lat]` or `[lon, lat, ele]` of a `wpt`, `rtept` or `trkpt`. */
function readPosition(el: XmlElement): Coordinate | null {
  const lon = parseFloat(el.getAttribute('lon') ?? '');
  const lat = parseFloat(el.getAttribute('lat') ?? '');
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  const ele = parseFloat(getChildText(el, 'ele') ?? '');
  return Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat];
}

function readPoints(parent: XmlElement, tag: string): {coordinates: Coordinate[]; times: Times} {
  const coordinates: Coordinate[] = [];
  const times: Times = [];
  for (const el of getChildren(parent, tag)) {
    const c = readPosition(el);
    if (!c) continue;
    coordinates.push(c);
    times.push(getChildText(el, 'time'));
  }
  return {coordinates, times};
}
