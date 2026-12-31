import Tile, {TileState} from './Tile';
import type {TileCoord} from './tilegrid/TileGrid';
import {loadImage, type RequestQueue} from './net';

/**
 * Tile load function. It must either call `tile.setImage(image)` (it may return a promise) or, alternatively,
 * set `tile.getImage().src = src` on the lazily created `HTMLImageElement`.
 */
export type LoadFunction = (tile: ImageTile, src: string) => void | Promise<void>;

export type ImageTileOptions = {
  crossOrigin?: string | null;
  referrerPolicy?: ReferrerPolicy;
  headers?: Record<string, string>;
  timeout?: number;
  queue?: RequestQueue;
};

/** Default: `fetch` + `createImageBitmap` when available, else an `Image` element. */
export function defaultTileLoadFunction(tile: ImageTile, src: string): Promise<void> {
  return loadImage(src, {crossOrigin: tile.crossOrigin, referrerPolicy: tile.referrerPolicy, headers: tile.headers, timeout: tile.timeout}).then((image) => tile.setImage(image));
}

/** `spv/ImageTile` */
export default class ImageTile extends Tile {
  src: string | undefined;
  crossOrigin: string | null;
  referrerPolicy: ReferrerPolicy | undefined;
  headers: Record<string, string> | undefined;
  timeout: number | undefined;
  private image_: CanvasImageSource | null = null;
  private tileLoadFunction_: LoadFunction;

  constructor(tileCoord: TileCoord, src: string | undefined, tileLoadFunction: LoadFunction = defaultTileLoadFunction, options: ImageTileOptions = {}) {
    super(tileCoord, src === undefined ? TileState.EMPTY : TileState.IDLE, options.queue);
    this.src = src;
    this.crossOrigin = options.crossOrigin ?? null;
    this.referrerPolicy = options.referrerPolicy;
    this.headers = options.headers;
    this.timeout = options.timeout;
    this.tileLoadFunction_ = tileLoadFunction;
  }

  getImage(): CanvasImageSource {
    if (!this.image_) {
      if (typeof Image === 'undefined') throw new Error('No Image implementation available');
      const image = new Image();
      if (this.crossOrigin !== null) image.crossOrigin = this.crossOrigin as 'anonymous' | 'use-credentials';
      this.image_ = image;
    }
    return this.image_;
  }

  /** The loaded image or `null` (for non-loaded or empty tiles). */
  getImageOrNull(): CanvasImageSource | null {
    return this.image_;
  }

  setImage(image: CanvasImageSource): void {
    this.image_ = image;
  }

  protected override async doLoad(): Promise<void> {
    if (this.src === undefined) {
      this.setState(TileState.EMPTY);
      return;
    }
    await this.tileLoadFunction_(this, this.src);
    const image = this.image_ as any;
    if (!image) throw new Error('Tile load function did not provide an image');
    if (typeof image.decode === 'function' && image.complete === false) {
      await image.decode();
    }
    this.setState(TileState.LOADED);
  }
}
