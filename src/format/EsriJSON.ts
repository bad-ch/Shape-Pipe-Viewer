// Esri JSON, the feature format of the ArcGIS REST API (read only).
import Feature from '../Feature';
import type {Coordinate} from '../extent';
import type Geometry from '../geom/Geometry';
import {LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {get as getProjection, type ProjectionLike} from '../proj';
import {projectionCode} from '../source/arcgis';
import {transformGeometry, type ReadOptions} from './common';

export type EsriJSONOptions = {
  /** Default: the `spatialReference` of the data, else EPSG:4326. */
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
  /** Attribute used as feature id; default: `objectIdFieldName` of the response. */
  idField?: string;
};

/** `spv/format/EsriJSON` */
export default class EsriJSON {
  private dataProjection_: ProjectionLike;
  private featureProjection_: ProjectionLike;
  private idField_: string | undefined;

  constructor(options: EsriJSONOptions = {}) {
    this.dataProjection_ = options.dataProjection;
    this.featureProjection_ = options.featureProjection;
    this.idField_ = options.idField;
  }

  getType(): string {
    return 'json';
  }

  readProjection(source: any): ProjectionLike {
    const code = projectionCode(source?.spatialReference);
    return (code && getProjection(code)) || this.dataProjection_ || 'EPSG:4326';
  }

  /** A query response (`features`) or a single feature. */
  readFeatures(source: string | object, options: ReadOptions = {}): Feature[] {
    const json: any = typeof source === 'string' ? JSON.parse(source) : source;
    const dataProjection = options.dataProjection ?? this.readProjection(json);
    const featureProjection = options.featureProjection ?? this.featureProjection_;
    const idField = this.idField_ ?? json.objectIdFieldName;
    const list: any[] = json.features ?? (json.attributes || json.geometry ? [json] : []);
    return list.map((f) => {
      const feature = new Feature();
      if (f.attributes) {
        feature.setProperties(f.attributes, true);
        const id = idField === undefined ? undefined : f.attributes[idField];
        if (id !== undefined && id !== null) feature.setId(id);
      }
      const geometry = f.geometry ? createGeometry(f.geometry, json.hasZ ?? f.geometry.hasZ) : null;
      if (geometry) feature.setGeometry(transformGeometry(geometry, dataProjection, featureProjection));
      return feature;
    });
  }

  readFeature(source: string | object, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  readGeometry(source: string | object, options: ReadOptions = {}): Geometry | null {
    const json: any = typeof source === 'string' ? JSON.parse(source) : source;
    const geometry = createGeometry(json, json.hasZ);
    return geometry && transformGeometry(geometry, options.dataProjection ?? this.readProjection(json), options.featureProjection ?? this.featureProjection_);
  }
}

/** Twice the signed area; negative for clockwise rings. */
function area(ring: Coordinate[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; ++i) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += (a[0] - ring[0][0]) * (b[1] - ring[0][1]) - (b[0] - ring[0][0]) * (a[1] - ring[0][1]);
  }
  return sum;
}

function contains(ring: Coordinate[], [x, y]: Coordinate): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Esri lists the rings of all parts: outer rings are clockwise, holes counterclockwise. */
function groupRings(rings: Coordinate[][]): Coordinate[][][] {
  const polygons: Coordinate[][][] = [];
  const holes: Coordinate[][] = [];
  for (const ring of rings) {
    if (area(ring) < 0) polygons.push([ring]);
    else holes.push(ring);
  }
  for (const hole of holes) {
    const polygon = polygons.find((p) => contains(p[0], hole[0]));
    if (polygon) polygon.push(hole);
    else polygons.push([hole]);
  }
  return polygons;
}

function createGeometry(json: any, hasZ: boolean | undefined): Geometry | null {
  // measures (m) are dropped
  const xy = (c: number[]): Coordinate => (hasZ && c.length > 2 ? [c[0], c[1], c[2]] : [c[0], c[1]]);
  if (typeof json.x === 'number' && typeof json.y === 'number') {
    return new Point(typeof json.z === 'number' ? [json.x, json.y, json.z] : [json.x, json.y]);
  }
  if (json.points?.length) return new MultiPoint(json.points.map(xy));
  if (json.paths?.length) {
    const paths: Coordinate[][] = json.paths.map((p: number[][]) => p.map(xy));
    return paths.length === 1 ? new LineString(paths[0]) : new MultiLineString(paths);
  }
  if (json.rings?.length) {
    const polygons = groupRings(json.rings.map((r: number[][]) => r.map(xy)));
    return polygons.length === 1 ? new Polygon(polygons[0]) : new MultiPolygon(polygons);
  }
  if (typeof json.xmin === 'number') {
    const {xmin, ymin, xmax, ymax} = json;
    return new Polygon([[[xmin, ymin], [xmin, ymax], [xmax, ymax], [xmax, ymin], [xmin, ymin]]]);
  }
  return null;
}
