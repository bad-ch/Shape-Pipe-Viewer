import UrlTile, {type Options as UrlTileOptions} from './UrlTile';
import ImageTile, {defaultTileLoadFunction} from '../ImageTile';
import {TileState} from '../Tile';
import {RequestQueue} from '../net';
import type Projection from '../proj/Projection';

export type Options = UrlTileOptions & {
  crossOrigin?: string | null;
  referrerPolicy?: ReferrerPolicy;
  /** Extra HTTP headers for tile requests (not available with a custom `tileLoadFunction`). */
  headers?: Record<string, string>;
  /** Max number of simultaneous tile requests (default 8). */
  maxConcurrent?: number;
  /** Aborts tile requests without response after this many ms (default 30000). */
  timeout?: number;
  /** Failed tiles are requested again after this many ms (default 60000). */
  retryDelay?: number;
  reprojectionErrorThreshold?: number;
};

/** `spv/source/TileImage` – tiles loaded with `fetch` + `createImageBitmap` (or an `Image` element). */
export default class TileImage extends UrlTile {
  protected crossOrigin: string | null;
  protected referrerPolicy: ReferrerPolicy | undefined;
  protected headers: Record<string, string> | undefined;
  private timeout_: number;
  private retryDelay_: number;
  private cache_ = new Map<string, ImageTile>();
  private queue_ = new RequestQueue(8);

  constructor(options: Options = {}) {
    super(options);
    this.crossOrigin = options.crossOrigin ?? null;
    this.referrerPolicy = options.referrerPolicy;
    this.headers = options.headers;
    this.timeout_ = options.timeout ?? 30000;
    this.retryDelay_ = options.retryDelay ?? 60000;
    this.queue_.maxConcurrent = options.maxConcurrent ?? 8;
  }

  override getTile(z: number, x: number, y: number, pixelRatio: number, projection: Projection): ImageTile {
    const coord = this.getTileCoordForTileUrlFunction([z, x, y], projection);
    if (!coord) {
      return this.createTile([z, x, y], undefined);
    }
    const key = this.getKey() + '|' + projection.getCode() + '|' + coord.join('/');
    let tile = this.cache_.get(key);
    if (tile && tile.getState() === TileState.ERROR && Date.now() - tile.errorTime >= this.retryDelay_) {
      tile = undefined;
    }
    if (tile) {
      this.cache_.delete(key);
      this.cache_.set(key, tile);
      return tile;
    }
    tile = this.createTile(coord, this.tileUrlFunction(coord, pixelRatio, projection));
    tile.key = this.getKey();
    this.cache_.set(key, tile);
    while (this.cache_.size > this.cacheSize_) {
      const oldest = this.cache_.keys().next().value as string;
      this.cache_.delete(oldest);
    }
    return tile;
  }

  protected createTile(tileCoord: number[], src: string | undefined): ImageTile {
    const tile = new ImageTile(tileCoord, src, this.tileLoadFunction ?? defaultTileLoadFunction, {
      crossOrigin: this.crossOrigin,
      referrerPolicy: this.referrerPolicy,
      headers: this.headers,
      timeout: this.timeout_,
      queue: this.queue_,
    });
    if (src === undefined) tile.state = TileState.EMPTY;
    return tile;
  }

  override clear(): void {
    this.cache_?.clear();
  }
}
