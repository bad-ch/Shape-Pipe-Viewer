import TileImage, {type Options as TileImageOptions} from './TileImage';
import {getTileSetInfo, type TileSetInfo} from './ogcTileUtil';

export type Options = Omit<TileImageOptions, 'url' | 'urls' | 'tileGrid' | 'state'> & {
  /** Tileset endpoint (metadata) or a direct template such as `https://host/tiles/{tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}`. */
  url: string;
  /** Values for template variables other than `{tileMatrix}`, `{tileRow}` and `{tileCol}`. */
  context?: Record<string, any>;
  /** Content type of the tiles (e.g. `image/png`); default: first supported `item` link. */
  mediaType?: string;
  /** Sub-resources to include. */
  collections?: string[];
  /** Tile matrix set of direct URL templates: `WebMercatorQuad` (default) or `WorldCRS84Quad`. */
  tileMatrixSet?: string;
};

/** `spv/source/OGCMapTile` – "map" tiles from an OGC API – Tiles service. */
export default class OGCMapTile extends TileImage {
  constructor(options: Options) {
    super({...options, url: undefined, urls: undefined, state: 'loading', wrapX: options.wrapX !== undefined ? options.wrapX : true});
    getTileSetInfo({
      url: options.url,
      projection: this.getProjection() || undefined,
      mediaType: options.mediaType,
      context: options.context,
      collections: options.collections,
      tileMatrixSet: options.tileMatrixSet,
      dataType: 'map',
      request: {headers: options.headers},
    })
      .then((info) => this.handleTileSetInfo_(info))
      .catch((e) => this.handleError_(e));
  }

  private handleTileSetInfo_(info: TileSetInfo): void {
    this.tileGrid = info.grid;
    this.setProjection(info.projection);
    if (info.urlFunction) {
      this.setTileUrlFunction(info.urlFunction, info.urlTemplate);
    }
    this.setState('ready');
  }

  private handleError_(error: unknown): void {
    console.error(error);
    this.setState('error');
  }
}
