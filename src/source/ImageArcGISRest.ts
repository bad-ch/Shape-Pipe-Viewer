import ImageSource, {getRequestExtent, type ImageResult, type Options as ImageOptions} from './Image';
import {getHeight, getWidth, type Extent} from '../extent';
import type Projection from '../proj/Projection';
import {abortError} from '../net';
import {getExportUrl, loadServiceLegend} from './arcgis';
import type {LegendGroup} from './legend';

export type Options = Omit<ImageOptions, 'state'> & {
  /** Map or image service, e.g. `https://host/arcgis/rest/services/name/MapServer`. */
  url?: string;
  /** Parameters of the `export` request, e.g. `LAYERS: 'show:0,2'`, `layerDefs`, `token`. */
  params?: Record<string, any>;
  /** Request more pixels on high density screens. Default `true`. */
  hidpi?: boolean;
  /** Image request size relative to the requested extent. Default `1`. */
  ratio?: number;
};

/** `spv/source/ImageArcGISRest` – single images of an ArcGIS map or image service. */
export default class ImageArcGISRest extends ImageSource {
  private url_: string | undefined;
  private params_: Record<string, any>;
  private hidpi_: boolean;
  private ratio_: number;
  private legend_: Promise<LegendGroup[]> | null = null;

  constructor(options: Options = {}) {
    super(options);
    this.url_ = options.url;
    this.params_ = Object.assign({}, options.params);
    this.hidpi_ = options.hidpi ?? true;
    this.ratio_ = options.ratio ?? 1;
  }

  getParams(): Record<string, any> {
    return this.params_;
  }

  getUrl(): string | undefined {
    return this.url_;
  }

  setUrl(url: string | undefined): void {
    if (url !== this.url_) {
      this.url_ = url;
      this.refresh();
    }
  }

  updateParams(params: Record<string, any>): void {
    Object.assign(this.params_, params);
    this.refresh();
  }

  /** Legend graphics from the service metadata, of the layers which `LAYERS` selects. */
  getLegend(): Promise<LegendGroup[]> {
    return (this.legend_ ??= this.url_ === undefined ? Promise.resolve([]) : loadServiceLegend(this.url_, this.params_, this.headers));
  }

  override refresh(): void {
    this.legend_ = null;
    super.refresh();
  }

  override async getImageWithExtent(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, signal?: AbortSignal): Promise<ImageResult | null> {
    if (this.url_ === undefined) return null;
    if (signal?.aborted) throw abortError();
    resolution = this.findNearestResolution(resolution);
    if (!this.hidpi_) pixelRatio = 1;
    const requestExtent = getRequestExtent(extent, resolution, pixelRatio, this.ratio_);
    const imageResolution = resolution / pixelRatio;
    const size = [Math.max(1, Math.round(getWidth(requestExtent) / imageResolution)), Math.max(1, Math.round(getHeight(requestExtent) / imageResolution))];
    const src = getExportUrl(this.url_, requestExtent, size, pixelRatio, projection, this.params_);
    const image = await this.loadImageUrl(src, signal);
    return {image, extent: requestExtent, pixelRatio};
  }
}
