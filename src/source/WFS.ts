import VectorSource, {type FeatureFormat, type FeatureLoader, type Options as VectorOptions} from './Vector';
import GeoJSON from '../format/GeoJSON';
import GML from '../format/GML';
import {bbox as bboxStrategy} from '../loadingstrategy';
import type {LoadingStrategy} from '../loadingstrategy';
import type {Extent} from '../extent';
import {equivalent, get as getProjection, transformExtent} from '../proj';
import type Projection from '../proj/Projection';
import {fetchOk} from '../net';
import {appendParams, compareVersions} from '../uri';
import {clampExtentToProjection} from './common';

export type Options = Omit<VectorOptions, 'url' | 'loader' | 'format'> & {
  /** Service endpoint (e.g. `https://host/geoserver/wfs`). */
  url: string;
  /** Feature type(s); comma separated for several. */
  typeName?: string;
  typeNames?: string;
  /** `1.1.0` (default), `2.0.0` or `1.0.0`. */
  version?: string;
  /** Default: the projection of the map the features are requested for. */
  srsName?: string;
  /**
   * Default `application/json` (GeoJSON). A format naming GML or XML, e.g. `application/gml+xml; version=3.2` or
   * `text/xml; subtype=gml/3.1.1`, is read as GML.
   */
  outputFormat?: string;
  /** Reads the response; default `GeoJSON` or `GML`, after the `outputFormat`. */
  format?: GeoJSON | GML;
  /** Limit of features per request (`count` for 2.0.0, `maxFeatures` before). */
  maxFeatures?: number;
  count?: number;
  /** `bbox` (default) requests only the extent that is needed, `all` everything. */
  strategy?: LoadingStrategy;
  cql_filter?: string;
  /** Name of the geometry attribute; used to combine `cql_filter` with the extent (default `geometry`). */
  geometryName?: string;
  /** Additional request parameters. */
  params?: Record<string, any>;
  /** Features per request: pages (`startIndex`) are requested until a page is not full. */
  pageSize?: number;
  /** Max number of pages per load (default 20). */
  maxPages?: number;
};

/** WFS GetFeature source for GeoJSON or GML output. */
export default class WFS extends VectorSource {
  private wfsUrl_: string;
  private typeNames_: string | undefined;
  private version_: string;
  private srsName_: string | undefined;
  private outputFormat_: string;
  private maxFeatures_: number | undefined;
  private cql_: string | undefined;
  private geometryAttribute_: string;
  private wfsParams_: Record<string, any>;
  private pageSize_: number | undefined;
  private maxPages_: number;
  private reader_: GeoJSON | GML;
  private requestHeaders_: Record<string, string> | undefined;

  constructor(options: Options) {
    const outputFormat = options.outputFormat !== undefined ? options.outputFormat : 'application/json';
    super({...options, url: undefined, format: undefined, strategy: options.strategy ?? bboxStrategy});
    this.wfsUrl_ = options.url;
    this.typeNames_ = options.typeNames ?? options.typeName;
    this.version_ = options.version !== undefined ? options.version : '1.1.0';
    this.srsName_ = options.srsName;
    this.outputFormat_ = outputFormat;
    this.maxFeatures_ = options.count ?? options.maxFeatures;
    this.cql_ = options.cql_filter;
    this.geometryAttribute_ = options.geometryName ?? 'geometry';
    this.wfsParams_ = Object.assign({}, options.params);
    this.pageSize_ = options.pageSize;
    this.maxPages_ = options.maxPages !== undefined ? options.maxPages : 20;
    this.reader_ = options.format ?? (/gml|xml/i.test(outputFormat) ? new GML() : new GeoJSON());
    this.requestHeaders_ = options.headers;
    this.setLoader(this.createLoader());
  }

  override getFormat(): FeatureFormat {
    return this.reader_;
  }

  /** GetFeature URL for `extent` (use `extent = undefined` / an infinite extent for no BBOX). */
  getFeatureUrl(extent: Extent | undefined, projection: Projection, startIndex?: number): string {
    const v2 = compareVersions(this.version_, '2.0') >= 0;
    const srsName = this.srsName_ ?? projection.getCode();
    const params: Record<string, any> = {
      SERVICE: 'WFS',
      VERSION: this.version_,
      REQUEST: 'GetFeature',
      [v2 ? 'typeNames' : 'typeName']: this.typeNames_,
      outputFormat: this.outputFormat_,
      srsName,
    };
    const limit = this.pageSize_ ?? this.maxFeatures_;
    if (limit !== undefined) params[v2 ? 'count' : 'maxFeatures'] = limit;
    if (startIndex !== undefined) params['startIndex'] = startIndex;
    Object.assign(params, this.wfsParams_);

    if (extent && extent.every(Number.isFinite)) {
      const srsProjection = getProjection(srsName) ?? projection;
      // `extent` is in the map projection: express it in `srsName` and keep it within that CRS' valid range
      let e = clampExtentToProjection(extent, projection);
      if (!equivalent(projection, srsProjection)) e = transformExtent(e, projection, srsProjection, 8);
      e = clampExtentToProjection(e, srsProjection);
      const swap = compareVersions(this.version_, '1.1') >= 0 && srsProjection.getAxisOrientation().startsWith('ne');
      const box = swap ? [e[1], e[0], e[3], e[2]] : e;
      if (this.cql_) {
        params['cql_filter'] = `(${this.cql_}) AND BBOX(${this.geometryAttribute_},${e.join(',')},'${srsName}')`;
      } else {
        params['bbox'] = `${box.join(',')},${srsName}`;
      }
    } else if (this.cql_) {
      params['cql_filter'] = this.cql_;
    }
    return appendParams(this.wfsUrl_, params);
  }

  private createLoader(): FeatureLoader {
    const source = this;
    return async function (this: VectorSource, extent, _resolution, projection, success, failure) {
      try {
        const all: ReturnType<GeoJSON['readFeatures']> = [];
        const reader = source.reader_;
        const xml = reader.getType() === 'xml';
        const pageSize = source.pageSize_;
        let truncated = false;
        for (let page = 0; page < (pageSize ? source.maxPages_ : 1); ++page) {
          const url = source.getFeatureUrl(extent, projection, pageSize ? page * pageSize : undefined);
          const response = await fetchOk(url, {timeout: 30000, headers: {...(source.outputFormat_.includes('/') ? {Accept: source.outputFormat_} : undefined), ...source.requestHeaders_}});
          const text = await response.text();
          let data: any = text;
          if (!xml) {
            try {
              data = JSON.parse(text);
            } catch {
              throw new Error('WFS response is not valid GeoJSON: ' + text.slice(0, 120));
            }
          }
          const srs = getProjection(source.srsName_ ?? projection.getCode());
          // GML names its projection itself (`srsName`), this one is for geometries without
          const features = reader.readFeatures(data, {dataProjection: srs ?? projection, featureProjection: projection});
          this.addFeatures(features);
          all.push(...features);
          const limit = pageSize ?? source.maxFeatures_;
          truncated = limit !== undefined && features.length >= limit;
          if (!pageSize || features.length < pageSize) break;
        }
        if (truncated) this.markExtentPartial(extent);
        success(all);
      } catch (e) {
        failure(e);
      }
    };
  }
}
