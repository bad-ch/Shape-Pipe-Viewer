import TileSource, {type Options as TileOptions} from './Tile';
import type {LoadFunction} from '../ImageTile';
import {createFromTemplates, nullTileUrlFunction, type UrlFunction} from '../tileurlfunction';
import {expandUrl} from '../uri';
import type Projection from '../proj/Projection';

export type Options = TileOptions & {
  tileLoadFunction?: LoadFunction;
  tileUrlFunction?: UrlFunction;
  /** URL template with `{z}`, `{x}`, `{y}`, `{-y}`; `{a-c}` / `{1-4}` ranges are expanded. */
  url?: string;
  urls?: string[];
};

/** `spv/source/UrlTile` */
export default abstract class UrlTile extends TileSource {
  protected tileLoadFunction: LoadFunction | undefined;
  tileUrlFunction: UrlFunction;
  protected urls: string[] | null = null;

  constructor(options: Options = {}) {
    super(options);
    this.tileLoadFunction = options.tileLoadFunction;
    this.tileUrlFunction = nullTileUrlFunction;
    if (options.tileUrlFunction) {
      this.tileUrlFunction = options.tileUrlFunction;
    }
    if (options.urls) {
      this.setUrls(options.urls);
    } else if (options.url) {
      this.setUrl(options.url);
    }
  }

  getTileLoadFunction(): LoadFunction | undefined {
    return this.tileLoadFunction;
  }

  getTileUrlFunction(): UrlFunction {
    return this.tileUrlFunction;
  }

  getUrls(): string[] | null {
    return this.urls;
  }

  setTileLoadFunction(tileLoadFunction: LoadFunction): void {
    this.tileLoadFunction = tileLoadFunction;
    this.clear();
    this.changed();
  }

  /** `key` identifies the url function (a different key invalidates cached tiles). */
  setTileUrlFunction(tileUrlFunction: UrlFunction, key?: string): void {
    this.tileUrlFunction = tileUrlFunction;
    this.clear();
    if (key !== undefined) {
      this.setKey(key);
    } else {
      this.changed();
    }
  }

  setUrl(url: string): void {
    const urls = expandUrl(url);
    this.urls = urls;
    this.setUrls(urls);
  }

  setUrls(urls: string[]): void {
    this.urls = urls;
    this.setTileUrlFunction(createFromTemplates(urls, this.tileGrid), urls.join('\n'));
  }

  getTileUrl(tileCoord: number[], pixelRatio: number, projection: Projection): string | undefined {
    return this.tileUrlFunction(tileCoord, pixelRatio, projection);
  }

  /** Wraps the x coordinate for world-wrapping sources; `null` when the tile is outside of the grid. */
  getTileCoordForTileUrlFunction(tileCoord: number[], projection: Projection): number[] | null {
    const range = this.getTileGridForProjection(projection).getFullTileRange(tileCoord[0]);
    let coord = tileCoord;
    if (this.wrapX && projection.canWrapX() && range) {
      const width = range.getWidth();
      if (coord[1] < range.minX || coord[1] > range.maxX) {
        coord = [coord[0], ((((coord[1] - range.minX) % width) + width) % width) + range.minX, coord[2]];
      }
    }
    if (range && !range.containsXY(coord[1], coord[2])) return null;
    return coord;
  }
}
