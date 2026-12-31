import VectorSource, {type FeatureFormat, type FeatureLoader, type Options as VectorOptions} from './Vector';
import GeoJSON from '../format/GeoJSON';
import {bbox as bboxStrategy} from '../loadingstrategy';
import type {LoadingStrategy} from '../loadingstrategy';
import type Feature from '../Feature';
import type {Extent} from '../extent';
import {equivalent, get as getProjection, transformExtent} from '../proj';
import type Projection from '../proj/Projection';
import {fetchOk, resolveUrl} from '../net';
import {appendParams} from '../uri';
import {clampExtentToProjection} from './common';

export const CRS84 = 'http://www.opengis.net/def/crs/OGC/1.3/CRS84';

export type Options = Omit<VectorOptions, 'url' | 'loader' | 'format'> & {
  /** Collection URL (`.../collections/{id}`); `/items` is appended unless present. */
  url: string;
  /** Max number of features per page. */
  limit?: number;
  /** `bbox` (default) requests only the extent that is needed, `all` everything. */
  strategy?: LoadingStrategy;
  /** CRS of the response geometries (`crs` parameter); default CRS84 (no parameter sent). */
  crs?: string;
  /** CRS of the `bbox` parameter; default CRS84. */
  bboxCrs?: string;
  datetime?: string;
  /** CQL2 `filter` (and `filter-lang` via `filterLang`). */
  filter?: string;
  filterLang?: string;
  /** Additional query parameters (e.g. property filters, `f`). */
  params?: Record<string, any>;
  /** Max number of pages followed through `rel=next` links per load (default 10). */
  maxPages?: number;
};

/** OGC API – Features source (GeoJSON items of a collection). */
export default class OGCApiFeatures extends VectorSource {
  private itemsUrl_: string;
  private limit_: number | undefined;
  private crs_: string | undefined;
  private bboxCrs_: string;
  private datetime_: string | undefined;
  private filter_: string | undefined;
  private filterLang_: string | undefined;
  private extraParams_: Record<string, any>;
  private maxPages_: number;
  private geojson_: GeoJSON;
  private requestHeaders_: Record<string, string> | undefined;

  constructor(options: Options) {
    super({...options, url: undefined, strategy: options.strategy ?? bboxStrategy});
    const [path, query] = options.url.split('?', 2);
    const base = path.replace(/\/+$/, '');
    this.itemsUrl_ = (/\/items$/.test(base) ? base : base + '/items') + (query ? '?' + query : '');
    this.limit_ = options.limit;
    this.crs_ = options.crs;
    this.bboxCrs_ = options.bboxCrs ?? CRS84;
    this.datetime_ = options.datetime;
    this.filter_ = options.filter;
    this.filterLang_ = options.filterLang;
    this.extraParams_ = Object.assign({}, options.params);
    this.maxPages_ = options.maxPages !== undefined ? options.maxPages : 10;
    this.geojson_ = new GeoJSON();
    this.requestHeaders_ = options.headers;
    this.setLoader(this.createLoader());
  }

  override getFormat(): FeatureFormat {
    return this.geojson_;
  }

  /** URL of the first page for `extent` (in `projection`); no `bbox` for non-finite extents. */
  getItemsUrl(extent: Extent | undefined, projection: Projection): string {
    const params: Record<string, any> = {};
    if (this.limit_ !== undefined) params['limit'] = this.limit_;
    if (this.crs_ !== undefined) params['crs'] = this.crs_;
    if (this.datetime_ !== undefined) params['datetime'] = this.datetime_;
    if (this.filter_ !== undefined) {
      params['filter'] = this.filter_;
      if (this.filterLang_ !== undefined) params['filter-lang'] = this.filterLang_;
    }
    Object.assign(params, this.extraParams_);
    if (extent && extent.every(Number.isFinite)) {
      const bboxProj = getProjection(this.bboxCrs_) ?? getProjection(CRS84)!;
      // world sized requests (root tiles) must stay within the valid range of the CRS, servers answer 400 otherwise
      let e = clampExtentToProjection(extent, projection);
      if (!equivalent(projection, bboxProj)) e = transformExtent(e, projection, bboxProj, 8);
      e = clampExtentToProjection(e, bboxProj);
      if (bboxProj.getAxisOrientation().startsWith('ne')) e = [e[1], e[0], e[3], e[2]];
      params['bbox'] = e.join(',');
      if (this.bboxCrs_ !== CRS84) params['bbox-crs'] = this.bboxCrs_;
    }
    return appendParams(this.itemsUrl_, params);
  }

  private createLoader(): FeatureLoader {
    const source = this;
    return async function (this: VectorSource, extent, _resolution, projection, success, failure) {
      const all: Feature[] = [];
      try {
        const dataProjection = getProjection(source.crs_ ?? CRS84) ?? getProjection(CRS84)!;
        let url: string | undefined = source.getItemsUrl(extent, projection);
        for (let page = 0; url && page < source.maxPages_; ++page) {
          const response = await fetchOk(url, {timeout: 30000, headers: {Accept: 'application/geo+json, application/json', ...source.requestHeaders_}});
          const json = await response.json();
          const features = source.geojson_.readFeatures(json, {dataProjection, featureProjection: projection});
          this.addFeatures(features);
          all.push(...features);
          const next = Array.isArray(json.links) ? json.links.find((l: any) => l.rel === 'next' && (!l.type || /json/.test(l.type))) : undefined;
          url = next?.href ? resolveUrl(url, next.href) : undefined;
        }
        // pages left (maxPages reached): the result is incomplete for this extent
        if (url) this.markExtentPartial(extent);
        success(all);
      } catch (e) {
        failure(e);
      }
    };
  }
}
