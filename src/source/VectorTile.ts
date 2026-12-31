import UrlTile, {type Options as UrlTileOptions} from './UrlTile';
import MVT from '../format/MVT';
import VectorTile from '../VectorTile';
import {TileState} from '../Tile';
import type Feature from '../Feature';
import {RequestQueue, fetchOk, getArrayBuffer, getJSON, type RequestOptions} from '../net';
import {get as getProjection} from '../proj';
import type Projection from '../proj/Projection';
import {createXYZ, extentFromProjection} from '../tilegrid';
import type {Size} from '../extent';
import type {FeatureFormat} from './Vector';

export type Options = Omit<UrlTileOptions, 'tileLoadFunction'> & {
  /** Format of the tiles; default `MVT`. */
  format?: FeatureFormat;
  overlaps?: boolean;
  /** Default `EPSG:3857`. */
  maxZoom?: number;
  minZoom?: number;
  maxResolution?: number;
  tileSize?: number | Size;
  headers?: Record<string, string>;
  /** Aborts tile requests without response after this many ms (default 30000). */
  timeout?: number;
  /** Failed tiles are requested again after this many ms (default 60000). */
  retryDelay?: number;
  maxConcurrent?: number;
};

/** `spv/source/VectorTile` – vector tiles (MVT by default) from a `{z}/{x}/{y}` URL template. */
export default class VectorTileSource extends UrlTile {
  readonly overlaps: boolean;
  protected format_: FeatureFormat;
  private cache_ = new Map<string, VectorTile>();
  private queue_ = new RequestQueue(8);
  protected request_: RequestOptions;
  private retryDelay_: number;

  constructor(options: Options = {}) {
    const projection = options.projection !== undefined ? options.projection : 'EPSG:3857';
    const tileGrid =
      options.tileGrid ??
      createXYZ({
        extent: extentFromProjection(getProjection(projection) ?? 'EPSG:3857') ?? undefined,
        maxResolution: options.maxResolution,
        maxZoom: options.maxZoom !== undefined ? options.maxZoom : 22,
        minZoom: options.minZoom,
        tileSize: options.tileSize !== undefined ? options.tileSize : 512,
      });
    super({...options, projection, tileGrid, wrapX: options.wrapX !== undefined ? options.wrapX : true});
    this.overlaps = options.overlaps === undefined ? true : options.overlaps;
    this.format_ = options.format ?? new MVT();
    this.request_ = {headers: options.headers, timeout: options.timeout ?? 30000};
    this.retryDelay_ = options.retryDelay ?? 60000;
    this.queue_.maxConcurrent = options.maxConcurrent ?? 8;
  }

  getFormat(): FeatureFormat {
    return this.format_;
  }

  override getTile(z: number, x: number, y: number, pixelRatio: number, projection: Projection): VectorTile {
    const coord = this.getTileCoordForTileUrlFunction([z, x, y], projection);
    if (!coord) {
      return new VectorTile([z, x, y], undefined, async () => []);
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
    const grid = this.getTileGridForProjection(projection);
    const src = this.tileUrlFunction(coord, pixelRatio, projection);
    tile = new VectorTile(coord, src, (t) => this.readTile(t.src as string, coord, grid.getTileCoordExtent(coord), projection), this.queue_);
    tile.key = this.getKey();
    this.cache_.set(key, tile);
    while (this.cache_.size > this.cacheSize_) {
      this.cache_.delete(this.cache_.keys().next().value as string);
    }
    return tile;
  }

  /** The content of a tile as the format reads it; `undefined` when there is none. */
  protected async fetchTileData(src: string, _tileCoord: number[]): Promise<unknown> {
    const type = this.format_.getType();
    if (type === 'arraybuffer') return getArrayBuffer(src, this.request_);
    if (type === 'json') return getJSON(src, this.request_);
    return (await fetchOk(src, this.request_)).text();
  }

  private async readTile(src: string, tileCoord: number[], extent: number[], projection: Projection): Promise<Feature[]> {
    const data: any = await this.fetchTileData(src, tileCoord);
    return data === undefined ? [] : this.format_.readFeatures(data, {extent, featureProjection: projection});
  }

  /** Loads a tile and returns its features (in the tile grid projection); empty for missing tiles. */
  async loadVectorTile(tileCoord: number[], projection?: Projection, signal?: AbortSignal): Promise<Feature[]> {
    const proj = projection ?? this.getProjection() ?? getProjection('EPSG:3857')!;
    const tile = this.getTile(tileCoord[0], tileCoord[1], tileCoord[2], 1, proj);
    await tile.load(signal);
    return tile.getFeatures();
  }

  override clear(): void {
    this.cache_?.clear();
  }
}
