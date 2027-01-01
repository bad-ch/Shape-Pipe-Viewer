import VectorSource, {type FeatureFormat, type FeatureLoader, type Options as VectorOptions} from './Vector';
import EsriJSON from '../format/EsriJSON';
import {bbox as bboxStrategy} from '../loadingstrategy';
import type {LoadingStrategy} from '../loadingstrategy';
import type Feature from '../Feature';
import type {Extent} from '../extent';
import {get as getProjection} from '../proj';
import type Projection from '../proj/Projection';
import {appendParams} from '../uri';
import {arcgisLegendEntries, createArcGISStyle, rendererFields, type ArcGISDrawingInfo} from '../style/arcgis';
import type {StyleFunction} from '../style/Style';
import {escapeHtml, getParam, mergeParams, requestArcGIS, splitUrl, wkidOf} from './arcgis';
import type {LegendGroup} from './legend';

export type Options = Omit<VectorOptions, 'url' | 'loader' | 'format'> & {
  /** A layer of a feature or map service, e.g. `https://host/arcgis/rest/services/name/FeatureServer/0`. */
  url: string;
  /** SQL filter (default `1=1`: everything). */
  where?: string;
  /** Attributes to load (default all). The object id and the fields of the renderer are always loaded. */
  outFields?: string | string[];
  /** Additional query parameters. A `token` is used for the metadata requests too. */
  params?: Record<string, any>;
  /** `bbox` (default) requests only the extent that is needed, `all` everything. */
  strategy?: LoadingStrategy;
  /** Features per request; default and limit: `maxRecordCount` of the service. */
  pageSize?: number;
  /** Max number of pages per load (default 10). */
  maxPages?: number;
};

/** Metadata of a layer, as far as it is used here. */
export type ArcGISLayerInfo = {
  id?: number;
  name?: string;
  geometryType?: string;
  copyrightText?: string;
  objectIdField?: string;
  fields?: Array<{name: string; type: string; alias?: string}> | null;
  drawingInfo?: ArcGISDrawingInfo;
  maxRecordCount?: number;
  advancedQueryCapabilities?: {supportsPagination?: boolean};
  [key: string]: any;
};

/**
 * `spv/source/ArcGISFeatures` – the features of a layer of an ArcGIS feature service (or of a queryable layer of a map
 * service), with the symbology and the legend of its metadata.
 */
export default class ArcGISFeatures extends VectorSource {
  private layerUrl_: string;
  private where_: string;
  private outFields_: string[] | null;
  private queryParams_: Record<string, any>;
  private pageSize_: number | undefined;
  private maxPages_: number;
  private requestHeaders_: Record<string, string> | undefined;
  private reader_ = new EsriJSON();
  private info_: Promise<ArcGISLayerInfo> | null = null;
  private legend_: Promise<LegendGroup[]> | null = null;
  private styleFunction_: StyleFunction | null = null;

  constructor(options: Options) {
    super({...options, url: undefined, strategy: options.strategy ?? bboxStrategy});
    const {path, params} = splitUrl(options.url);
    if (!/\/\d+$/.test(path)) throw new Error('ArcGISFeatures needs the URL of a layer, e.g. .../FeatureServer/0');
    this.layerUrl_ = path;
    this.where_ = options.where ?? '1=1';
    const outFields = typeof options.outFields === 'string' ? options.outFields.split(',') : options.outFields;
    this.outFields_ = outFields && !outFields.includes('*') ? outFields : null;
    this.queryParams_ = mergeParams(params, options.params);
    this.pageSize_ = options.pageSize;
    this.maxPages_ = options.maxPages ?? 10;
    this.requestHeaders_ = options.headers;
    this.setLoader(this.createLoader());
  }

  override getFormat(): FeatureFormat {
    return this.reader_;
  }

  /** Metadata of the layer (requested once). */
  getMetadata(): Promise<ArcGISLayerInfo> {
    if (!this.info_) {
      const token = getParam(this.queryParams_, 'token');
      const info = requestArcGIS(this.layerUrl_, token === undefined ? {} : {token}, this.requestHeaders_).then(async (json: ArcGISLayerInfo) => {
        this.styleFunction_ = await createArcGISStyle(json.drawingInfo);
        if (!this.getAttributions() && json.copyrightText) this.setAttributions(escapeHtml(json.copyrightText));
        return json;
      });
      info.catch(() => {
        if (this.info_ === info) this.info_ = null;
      });
      this.info_ = info;
    }
    return this.info_;
  }

  /**
   * Layer style after the renderer of the service: `new VectorLayer({source, style: source.getStyleFunction()})`.
   * Works as soon as the metadata, which is loaded before the first features, has arrived.
   */
  getStyleFunction(): StyleFunction {
    return (feature, resolution) => this.styleFunction_?.(feature, resolution);
  }

  /** Legend of the renderer of the layer. */
  getLegend(): Promise<LegendGroup[]> {
    return (this.legend_ ??= this.getMetadata().then((info) => {
      const entries = arcgisLegendEntries(info.drawingInfo);
      return entries.length ? [{layerId: info.id, title: info.name ?? '', entries}] : [];
    }));
  }

  override refresh(): void {
    this.info_ = null;
    this.legend_ = null;
    super.refresh();
  }

  /** Query URL for `extent` in `projection`; no geometry filter for non-finite extents. */
  getQueryUrl(extent: Extent | undefined, projection: Projection, offset = 0, info?: ArcGISLayerInfo): string {
    const wkid = wkidOf(projection);
    let outFields = '*';
    if (this.outFields_) {
      const required = [objectIdField(info), ...rendererFields(info?.drawingInfo?.renderer)].filter((f): f is string => !!f);
      outFields = [...new Set([...this.outFields_, ...required])].join(',');
    }
    const params: Record<string, any> = {where: this.where_, outFields, returnGeometry: true, outSR: wkid};
    if (extent && extent.every(Number.isFinite)) {
      Object.assign(params, {geometry: extent.join(','), geometryType: 'esriGeometryEnvelope', spatialRel: 'esriSpatialRelIntersects', inSR: wkid});
    }
    const pageSize = this.pageSize_ === undefined ? undefined : Math.min(this.pageSize_, info?.maxRecordCount ?? this.pageSize_);
    if (pageSize !== undefined) params['resultRecordCount'] = pageSize;
    if (offset) params['resultOffset'] = offset;
    return appendParams(this.layerUrl_ + '/query', mergeParams(params, this.queryParams_, {f: 'json'}));
  }

  private createLoader(): FeatureLoader {
    const source = this;
    return async function (this: VectorSource, extent, _resolution, projection, success, failure) {
      try {
        const info = await source.getMetadata();
        const all: Feature[] = [];
        const paging = info.advancedQueryCapabilities?.supportsPagination !== false;
        const format = new EsriJSON({idField: objectIdField(info)});
        const dataProjection = getProjection(`EPSG:${wkidOf(projection)}`) ?? projection;
        let offset = 0;
        let more = true;
        for (let page = 0; more && page < (paging ? source.maxPages_ : 1); ++page) {
          const url = source.getQueryUrl(extent, projection, offset, info);
          const json = await requestArcGIS(url, {}, source.requestHeaders_);
          const features = format.readFeatures(json, {dataProjection, featureProjection: projection});
          this.addFeatures(features);
          all.push(...features);
          offset += features.length;
          more = !!json.exceededTransferLimit && features.length > 0;
        }
        if (more) this.markExtentPartial(extent);
        success(all);
      } catch (e) {
        failure(e);
      }
    };
  }
}

function objectIdField(info: ArcGISLayerInfo | undefined): string | undefined {
  return info?.objectIdField ?? info?.fields?.find((f) => f.type === 'esriFieldTypeOID')?.name;
}
