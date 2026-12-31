import Source, {type Options as SourceOptions} from './Source';
import type {Extent} from '../extent';
import {scaleFromCenter} from '../extent';
import type Projection from '../proj/Projection';
import {abortable, loadImage} from '../net';

/** `spv/source/Image` result: the image and the extent (in the requested projection) it covers. */
export type ImageResult = {
  image: CanvasImageSource;
  extent: Extent;
  pixelRatio: number;
};

/** Custom image loader: receives the request URL, returns the image. */
export type ImageLoadFunction = (src: string) => CanvasImageSource | Promise<CanvasImageSource>;

export type Options = SourceOptions & {
  /** If given, requests are made for these resolutions only. */
  resolutions?: number[];
  crossOrigin?: string | null;
  referrerPolicy?: ReferrerPolicy;
  headers?: Record<string, string>;
  imageLoadFunction?: ImageLoadFunction;
};

/** Enlarges `extent` around its center by `ratio` (`1` = same size). */
export function getRequestExtent(extent: Extent, _resolution: number, _pixelRatio: number, ratio: number): Extent {
  const result = extent.slice();
  scaleFromCenter(result, ratio);
  return result;
}

/** `spv/source/Image` – sources providing single, untiled images for an arbitrary extent. */
export default abstract class ImageSource extends Source {
  protected resolutions: number[] | null;
  protected crossOrigin: string | null;
  protected referrerPolicy: ReferrerPolicy | undefined;
  protected headers: Record<string, string> | undefined;
  protected imageLoadFunction: ImageLoadFunction | undefined;
  private cache_ = new Map<string, Promise<CanvasImageSource>>();

  constructor(options: Options = {}) {
    super({attributions: options.attributions, projection: options.projection, state: options.state, interpolate: options.interpolate !== undefined ? options.interpolate : true});
    this.resolutions = options.resolutions ?? null;
    this.crossOrigin = options.crossOrigin ?? null;
    this.referrerPolicy = options.referrerPolicy;
    this.headers = options.headers;
    this.imageLoadFunction = options.imageLoadFunction;
  }

  getResolutions(): number[] | null {
    return this.resolutions;
  }

  /** Snaps `resolution` to the configured `resolutions` (if any). */
  findNearestResolution(resolution: number): number {
    if (!this.resolutions) return resolution;
    let best = this.resolutions[0];
    for (const r of this.resolutions) {
      if (Math.abs(r - resolution) < Math.abs(best - resolution)) best = r;
    }
    return best;
  }

  getImageLoadFunction(): ImageLoadFunction | undefined {
    return this.imageLoadFunction;
  }

  setImageLoadFunction(fn: ImageLoadFunction | undefined): void {
    this.imageLoadFunction = fn;
    this.cache_.clear();
    this.changed();
  }

  /** Image for `extent` / `resolution`, requested in `projection`; `null` when there is nothing to show. */
  async getImage(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, signal?: AbortSignal): Promise<CanvasImageSource | null> {
    return (await this.getImageWithExtent(extent, resolution, pixelRatio, projection, signal))?.image ?? null;
  }

  /** Like `getImage`, but also returns the extent covered by the image (needed for correct placement). */
  abstract getImageWithExtent(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, signal?: AbortSignal): Promise<ImageResult | null>;

  /** Loads (and caches the most recent) images by URL. */
  protected loadImageUrl(src: string, signal?: AbortSignal): Promise<CanvasImageSource> {
    let promise = this.cache_.get(src);
    if (!promise) {
      promise = Promise.resolve(this.imageLoadFunction ? this.imageLoadFunction(src) : loadImage(src, {crossOrigin: this.crossOrigin, referrerPolicy: this.referrerPolicy, headers: this.headers}));
      this.cache_.set(src, promise);
      promise.catch(() => this.cache_.delete(src));
      while (this.cache_.size > 32) this.cache_.delete(this.cache_.keys().next().value as string);
    }
    return abortable(promise, signal);
  }

  override refresh(): void {
    this.cache_.clear();
    super.refresh();
  }
}
