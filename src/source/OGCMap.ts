import ImageSource, {getRequestExtent, type ImageResult, type Options as ImageOptions} from './Image';
import type {Extent} from '../extent';
import type Projection from '../proj/Projection';
import {getImageSrc, getMapUrl} from './ogcMapUtil';
import {abortError} from '../net';

export type Options = Omit<ImageOptions, 'state'> & {
  /** Collection / dataset URL; `/map` is appended. May contain `{name}` templates filled from `context`. */
  url?: string;
  /** Values for `{name}` templates in `url`. */
  context?: Record<string, any>;
  /** OGC Maps request parameters (`f` defaults to `png`); `width`, `height`, `bbox`, `crs` and `bbox-crs` are set dynamically. */
  params?: Record<string, any>;
  /** Request a transparent background (default `true`). */
  transparent?: boolean;
  hidpi?: boolean;
  /** Default `1`, as drape requests are already tile sized. */
  ratio?: number;
  /** Send CRS URIs (`http://www.opengis.net/def/crs/EPSG/0/3857`) instead of codes (`EPSG:3857`). */
  crsUri?: boolean;
};

/** `spv/source/OGCMap` – single images from OGC API – Maps servers. */
export default class OGCMap extends ImageSource {
  private url_: string | undefined;
  private context_: Record<string, any> | undefined;
  private params_: Record<string, any>;
  private transparent_: boolean;
  private hidpi_: boolean;
  private ratio_: number;
  private crsUri_: boolean;

  constructor(options: Options = {}) {
    super(options);
    this.url_ = options.url;
    this.context_ = options.context;
    this.params_ = Object.assign({}, options.params);
    this.transparent_ = options.transparent !== undefined ? options.transparent : true;
    this.hidpi_ = options.hidpi !== undefined ? options.hidpi : true;
    this.ratio_ = options.ratio !== undefined ? options.ratio : 1;
    this.crsUri_ = !!options.crsUri;
  }

  getParams(): Record<string, any> {
    return this.params_;
  }

  getUrl(): string | undefined {
    return this.url_;
  }

  setUrl(url: string | undefined): void {
    if (url != this.url_) {
      this.url_ = url;
      this.changed();
    }
  }

  setParams(params: Record<string, any>): void {
    this.params_ = Object.assign({}, params);
    this.refresh();
  }

  updateParams(params: Record<string, any>): void {
    Object.assign(this.params_, params);
    this.refresh();
  }

  /** The full request URL for the given extent, without loading it. */
  getImageUrl(extent: Extent, resolution: number, pixelRatio: number, projection: Projection): string | undefined {
    if (this.url_ === undefined) return undefined;
    if (pixelRatio !== 1 && !this.hidpi_) pixelRatio = 1;
    const params = Object.assign({f: 'png'}, this.transparent_ ? {transparent: true} : {transparent: false}, this.params_);
    return getImageSrc(extent, resolution, pixelRatio, projection, getMapUrl(this.url_, this.context_), params, {crsUri: this.crsUri_});
  }

  override async getImageWithExtent(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, signal?: AbortSignal): Promise<ImageResult | null> {
    if (this.url_ === undefined) return null;
    if (signal?.aborted) throw abortError();
    resolution = this.findNearestResolution(resolution);
    if (pixelRatio !== 1 && !this.hidpi_) pixelRatio = 1;
    const requestExtent = getRequestExtent(extent, resolution, pixelRatio, this.ratio_);
    const src = this.getImageUrl(requestExtent, resolution, pixelRatio, projection)!;
    const image = await this.loadImageUrl(src, signal);
    return {image, extent: requestExtent, pixelRatio};
  }
}
