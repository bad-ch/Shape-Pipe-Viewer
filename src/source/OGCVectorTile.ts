import VectorTileSource, {type Options as VectorTileOptions} from './VectorTile';
import {getTileSetInfo, type TileSetInfo} from './ogcTileUtil';

export type Options = Omit<VectorTileOptions, 'url' | 'urls' | 'tileGrid' | 'state' | 'tileUrlFunction'> & {
  /** Tileset endpoint (metadata) or a direct template such as `https://host/tiles/{tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}`. */
  url: string;
  /** Values for template variables other than `{tileMatrix}`, `{tileRow}` and `{tileCol}`. */
  context?: Record<string, any>;
  /** Content type of the tiles; default: first link supported by `format`. */
  mediaType?: string;
  /** Sub-resources to include. */
  collections?: string[];
  /** Tile matrix set of direct URL templates: `WebMercatorQuad` (default) or `WorldCRS84Quad`. */
  tileMatrixSet?: string;
};

/** `spv/source/OGCVectorTile` – "vector" tiles from an OGC API – Tiles service. */
export default class OGCVectorTile extends VectorTileSource {
  constructor(options: Options) {
    super({...options, url: undefined, urls: undefined, state: 'loading'});
    getTileSetInfo({
      url: options.url,
      projection: options.projection ? (this.getProjection() ?? undefined) : undefined,
      mediaType: options.mediaType,
      supportedMediaTypes: (this.getFormat() as any).supportedMediaTypes,
      context: options.context,
      collections: options.collections,
      tileMatrixSet: options.tileMatrixSet,
      dataType: 'vector',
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
