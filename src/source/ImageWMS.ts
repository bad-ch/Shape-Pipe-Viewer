import ImageSource, {getRequestExtent, type ImageResult, type Options as ImageOptions} from './Image';
import type {Coordinate, Extent} from '../extent';
import type Projection from '../proj/Projection';
import {get as getProjection, transform, type ProjectionLike} from '../proj';
import {getFeatureInfoUrl, getImageSrc, getLegendUrl, getRequestParams, type ServerType} from './wms';
import {abortError} from '../net';
import {calculateSourceResolution} from '../render/reproject';

export type Options = Omit<ImageOptions, 'state'> & {
  /** Use the pixel ratio when requesting (needs `serverType`). Default `true`. */
  hidpi?: boolean;
  serverType?: ServerType;
  /** WMS request parameters; at least `LAYERS`. */
  params: Record<string, any>;
  /** Image request size relative to the requested extent. Default `1`, as drape requests are already tile sized. */
  ratio?: number;
  url?: string;
};

/** `spv/source/ImageWMS` – single (untiled) WMS GetMap images. */
export default class ImageWMS extends ImageSource {
  private url_: string | undefined;
  private params_: Record<string, any>;
  private hidpi_: boolean;
  private serverType_: ServerType | undefined;
  private ratio_: number;

  constructor(options: Options) {
    super(options);
    this.url_ = options.url;
    this.params_ = Object.assign({}, options.params);
    this.hidpi_ = options.hidpi !== undefined ? options.hidpi : true;
    this.serverType_ = options.serverType;
    this.ratio_ = options.ratio !== undefined ? options.ratio : 1;
  }

  /** GetFeatureInfo URL for `coordinate`; `undefined` when it cannot be built. */
  getFeatureInfoUrl(coordinate: Coordinate, resolution: number, projection: ProjectionLike, params?: Record<string, any>): string | undefined {
    if (this.url_ === undefined) return undefined;
    const proj = getProjection(projection)!;
    let sourceProj = this.getProjection();
    if (sourceProj && sourceProj !== proj) {
      resolution = calculateSourceResolution(sourceProj, proj, coordinate, resolution);
      coordinate = transform(coordinate, proj, sourceProj);
    } else {
      sourceProj = proj;
    }
    return getFeatureInfoUrl({url: this.url_, projection: sourceProj, params: Object.assign({}, this.params_, params)}, coordinate, resolution);
  }

  getLegendUrl(resolution?: number, params?: Record<string, any>): string | undefined {
    return getLegendUrl({url: this.url_, projection: this.getProjection() || undefined, params: Object.assign({}, this.params_, params)}, resolution);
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

  updateParams(params: Record<string, any>): void {
    Object.assign(this.params_, params);
    this.refresh();
  }

  override async getImageWithExtent(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, signal?: AbortSignal): Promise<ImageResult | null> {
    if (this.url_ === undefined) return null;
    if (signal?.aborted) throw abortError();
    resolution = this.findNearestResolution(resolution);
    if (pixelRatio != 1 && (!this.hidpi_ || this.serverType_ === undefined)) pixelRatio = 1;
    const requestExtent = getRequestExtent(extent, resolution, pixelRatio, this.ratio_);
    const params = getRequestParams(this.params_, 'GetMap');
    const src = getImageSrc(requestExtent, resolution, pixelRatio, projection, this.url_, params, this.serverType_);
    const image = await this.loadImageUrl(src, signal);
    return {image, extent: requestExtent, pixelRatio};
  }
}
