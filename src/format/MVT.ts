import {PbfReader} from 'pbf';
import {VectorTile, classifyRings} from '@mapbox/vector-tile';
import Feature from '../Feature';
import type {Extent} from '../extent';
import type Geometry from '../geom/Geometry';
import {LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {get as getProjection, getTransform, type ProjectionLike} from '../proj';

export type Options = {
  /** Property name that receives the MVT layer name (default `'layer'`). */
  layerName?: string;
  /** Only read these MVT layers. */
  layers?: string[];
  /** Property whose value is used as feature id (default: the MVT feature id). */
  idProperty?: string;
  geometryName?: string;
};

export type ReadOptions = {
  /** Extent of the tile in `dataProjection` units; tile pixels are mapped onto it (default: tile pixel space). */
  extent?: Extent;
  /** Projection of `extent` / the tile grid (default: `featureProjection`, i.e. no transformation). */
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
};

/** `spv/format/MVT` – decodes Mapbox Vector Tiles to `Feature`s with geometries in map units. */
export default class MVT {
  readonly supportedMediaTypes = ['application/vnd.mapbox-vector-tile', 'application/x-protobuf'];
  private layerName_: string;
  private layers_: string[] | null;
  private idProperty_: string | undefined;
  private geometryName_: string | undefined;

  constructor(options: Options = {}) {
    this.layerName_ = options.layerName ?? 'layer';
    this.layers_ = options.layers ?? null;
    this.idProperty_ = options.idProperty;
    this.geometryName_ = options.geometryName;
  }

  getType(): 'arraybuffer' {
    return 'arraybuffer';
  }

  readFeature(source: ArrayBuffer | Uint8Array, options?: ReadOptions): Feature | null {
    return this.readFeatures(source, options)[0] ?? null;
  }

  readFeatures(source: ArrayBuffer | Uint8Array, options: ReadOptions = {}): Feature[] {
    const tile = new VectorTile(new PbfReader(source));
    const features: Feature[] = [];
    const dataProj = getProjection(options.dataProjection ?? options.featureProjection);
    const featureProj = getProjection(options.featureProjection);
    const tf = dataProj && featureProj && dataProj.getCode() !== featureProj.getCode() ? getTransform(dataProj, featureProj) : null;

    for (const name of Object.keys(tile.layers)) {
      if (this.layers_ && !this.layers_.includes(name)) continue;
      const layer = tile.layers[name];
      const extent = layer.extent || 4096;
      const [e0, e1, e2, e3] = options.extent ?? [0, 0, extent, extent];
      const kx = (e2 - e0) / extent;
      const ky = (e3 - e1) / extent;
      const toMap = (p: {x: number; y: number}): number[] => {
        const c = [e0 + p.x * kx, e3 - p.y * ky];
        return tf ? tf(c, undefined, 2) : c;
      };
      for (let i = 0; i < layer.length; ++i) {
        const vt = layer.feature(i);
        const geometry = this.createGeometry(vt.type, vt.loadGeometry(), toMap);
        if (!geometry) continue;
        const feature = new Feature();
        if (this.geometryName_) feature.setGeometryName(this.geometryName_);
        feature.setProperties(vt.properties, true);
        feature.set(this.layerName_, name, true);
        const id = this.idProperty_ ? vt.properties[this.idProperty_] : vt.id;
        if (id !== undefined) feature.setId(id as string | number);
        feature.setGeometry(geometry);
        features.push(feature);
      }
    }
    return features;
  }

  private createGeometry(type: number, rings: Array<Array<{x: number; y: number}>>, toMap: (p: {x: number; y: number}) => number[]): Geometry | null {
    if (type === 1) {
      const points = rings.flat().map(toMap);
      if (!points.length) return null;
      return points.length === 1 ? new Point(points[0]) : new MultiPoint(points);
    }
    if (type === 2) {
      const lines = rings.map((r) => r.map(toMap)).filter((l) => l.length > 1);
      if (!lines.length) return null;
      return lines.length === 1 ? new LineString(lines[0]) : new MultiLineString(lines);
    }
    if (type === 3) {
      const polygons = classifyRings(rings as any).map((poly) => poly.map((r) => r.map(toMap)));
      if (!polygons.length) return null;
      return polygons.length === 1 ? new Polygon(polygons[0]) : new MultiPolygon(polygons);
    }
    return null;
  }
}
