import Feature from '../Feature';
import type {ReadOptions} from './common';
import Geometry from '../geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {get as getProjection, getTransform, type ProjectionLike} from '../proj';

export type {ReadOptions};

export type GeoJSONOptions = {
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
  geometryName?: string;
  extractGeometryName?: boolean;
};

/** `spv/format/GeoJSON` (read + write of features/geometries). */
export default class GeoJSON {
  dataProjection: ProjectionLike;
  defaultFeatureProjection: ProjectionLike;
  private geometryName_?: string;
  private extractGeometryName_: boolean;

  constructor(options: GeoJSONOptions = {}) {
    this.dataProjection = getProjection(options.dataProjection ?? 'EPSG:4326') ?? undefined;
    this.defaultFeatureProjection = options.featureProjection ? (getProjection(options.featureProjection) ?? undefined) : undefined;
    this.geometryName_ = options.geometryName;
    this.extractGeometryName_ = !!options.extractGeometryName;
  }

  getType(): string {
    return 'json';
  }

  readProjection(source: any): any {
    const crs = typeof source === 'string' ? undefined : source?.crs;
    if (crs?.type === 'name' && crs.properties?.name) {
      return getProjection(crs.properties.name) ?? this.dataProjection;
    }
    return this.dataProjection;
  }

  readFeatures(source: string | object, options?: ReadOptions): Feature[] {
    const obj: any = typeof source === 'string' ? JSON.parse(source) : source;
    const opts = this.adaptOptions(obj, options);
    let features: Feature[] = [];
    if (obj.type === 'FeatureCollection') {
      features = (obj.features as any[]).map((f) => this.readFeatureFromObject(f, opts));
    } else if (obj.type === 'Feature') {
      features = [this.readFeatureFromObject(obj, opts)];
    } else if (obj.type) {
      features = [this.readFeatureFromObject({type: 'Feature', geometry: obj, properties: {}}, opts)];
    }
    return features;
  }

  readFeature(source: string | object, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  readGeometry(source: string | object, options?: ReadOptions): Geometry | null {
    const obj: any = typeof source === 'string' ? JSON.parse(source) : source;
    return this.readGeometryFromObject(obj, this.adaptOptions(obj, options));
  }

  writeFeatures(features: Feature[], options?: ReadOptions): string {
    return JSON.stringify(this.writeFeaturesObject(features, options));
  }

  writeFeaturesObject(features: Feature[], options?: ReadOptions): any {
    return {
      type: 'FeatureCollection',
      features: features.map((f) => this.writeFeatureObject(f, options)),
    };
  }

  writeFeatureObject(feature: Feature, options?: ReadOptions): any {
    const props = feature.getProperties();
    delete props[feature.getGeometryName()];
    const g = feature.getGeometry();
    return {
      type: 'Feature',
      id: feature.getId(),
      geometry: g ? this.writeGeometryObject(g, options) : null,
      properties: props,
    };
  }

  writeGeometryObject(geometry: Geometry, options?: ReadOptions): any {
    let g = geometry;
    const src = options?.featureProjection ?? this.defaultFeatureProjection;
    const dst = options?.dataProjection ?? this.dataProjection;
    if (src && dst) {
      g = geometry.clone();
      g.transform(src, dst);
    }
    return geometryToObject(g);
  }

  private adaptOptions(obj: any, options?: ReadOptions): {dataProjection: any; featureProjection: any} {
    return {
      dataProjection: options?.dataProjection ?? this.readProjection(obj),
      featureProjection: options?.featureProjection ?? this.defaultFeatureProjection,
    };
  }

  private readFeatureFromObject(obj: any, opts: {dataProjection: any; featureProjection: any}): Feature {
    const geometry = obj.geometry ? this.readGeometryFromObject(obj.geometry, opts) : null;
    const feature = new Feature();
    if (this.geometryName_) {
      feature.setGeometryName(this.geometryName_);
    } else if (this.extractGeometryName_ && obj.geometry_name) {
      feature.setGeometryName(obj.geometry_name);
    }
    if (obj.id !== undefined) {
      feature.setId(obj.id);
    }
    if (obj.properties) {
      feature.setProperties(obj.properties, true);
    }
    if (geometry) {
      feature.setGeometry(geometry);
    }
    return feature;
  }

  private readGeometryFromObject(obj: any, opts: {dataProjection: any; featureProjection: any}): Geometry | null {
    if (!obj) {
      return null;
    }
    const geometry = createGeometry(obj);
    if (geometry && opts.featureProjection && opts.dataProjection) {
      const src = getProjection(opts.dataProjection)!;
      const dst = getProjection(opts.featureProjection)!;
      if (src.getCode() !== dst.getCode()) {
        geometry.applyTransform(getTransform(src, dst));
      }
    }
    return geometry;
  }
}

export function createGeometry(obj: any): Geometry | null {
  switch (obj.type) {
    case 'Point':
      return new Point(obj.coordinates.slice());
    case 'MultiPoint':
      return new MultiPoint(clone(obj.coordinates));
    case 'LineString':
      return new LineString(clone(obj.coordinates));
    case 'MultiLineString':
      return new MultiLineString(clone(obj.coordinates));
    case 'Polygon':
      return new Polygon(clone(obj.coordinates));
    case 'MultiPolygon':
      return new MultiPolygon(clone(obj.coordinates));
    case 'GeometryCollection':
      return new GeometryCollection((obj.geometries as any[]).map(createGeometry).filter((g): g is Geometry => !!g));
    default:
      return null;
  }
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function geometryToObject(g: Geometry): any {
  if (g instanceof GeometryCollection) {
    return {type: 'GeometryCollection', geometries: g.getGeometries().map(geometryToObject)};
  }
  return {type: g.getType(), coordinates: g.getCoordinates()};
}
