import TileImage, {type Options as TileImageOptions} from './TileImage';
import type Projection from '../proj/Projection';
import {get as getProjection} from '../proj';
import {toSize} from '../size';
import {createXYZ, extentFromProjection} from '../tilegrid';
import {appendParams, expandUrl, pickUrl} from '../uri';
import {getExportUrl, getParam, loadServiceLegend, mergeParams, splitUrl} from './arcgis';
import type {LegendGroup} from './legend';

export type Options = TileImageOptions & {
  /** Parameters of the `export` request, e.g. `LAYERS: 'show:0,2'`, `layerDefs`, `token`. */
  params?: Record<string, any>;
  /** Request more pixels on high density screens (not with `cached`). Default `true`. */
  hidpi?: boolean;
  /**
   * Load the prerendered tiles of a cached map service (`tile/{z}/{y}/{x}`) instead of exporting images. Without a
   * `tileGrid` the cache has to use the Web Mercator tiling scheme of ArcGIS Online.
   */
  cached?: boolean;
  /** Deepest level of the cache (default 19). */
  maxZoom?: number;
};

/** `spv/source/TileArcGISRest` – tiles of an ArcGIS map or image service. */
export default class TileArcGISRest extends TileImage {
  private params_: Record<string, any>;
  private hidpi_: boolean;
  private cached_: boolean;
  private legend_: Promise<LegendGroup[]> | null = null;

  constructor(options: Options) {
    const cached = !!options.cached;
    const projection = options.projection ?? (cached ? 'EPSG:3857' : undefined);
    const tileGrid =
      options.tileGrid ??
      (cached ? createXYZ({extent: extentFromProjection(getProjection(projection) ?? 'EPSG:3857') ?? undefined, maxZoom: options.maxZoom ?? 19}) : undefined);
    super({...options, projection, tileGrid, wrapX: options.wrapX ?? cached, url: undefined, urls: undefined});
    this.params_ = Object.assign({}, options.params);
    this.hidpi_ = options.hidpi ?? true;
    this.cached_ = cached;
    this.urls = options.urls ?? (options.url !== undefined ? expandUrl(options.url) : null);
    this.setTileUrlFunction((tileCoord, pixelRatio, proj) => this.getTileUrlInternal(tileCoord as number[], pixelRatio, proj), this.getKeyForParams());
  }

  getParams(): Record<string, any> {
    return this.params_;
  }

  updateParams(params: Record<string, any>): void {
    Object.assign(this.params_, params);
    this.legend_ = null;
    this.setKey(this.getKeyForParams());
    this.clear();
    this.changed();
  }

  /** Legend graphics from the service metadata, of the layers which `LAYERS` selects. */
  getLegend(): Promise<LegendGroup[]> {
    const url = this.urls?.[0];
    return (this.legend_ ??= url === undefined ? Promise.resolve([]) : loadServiceLegend(url, this.params_, this.headers));
  }

  override refresh(): void {
    this.legend_ = null;
    super.refresh();
  }

  private getKeyForParams(): string {
    const res = this.urls ? this.urls.slice(0) : [];
    for (const key in this.params_) res.push(key + '-' + this.params_[key]);
    return res.join('/');
  }

  private getTileUrlInternal(tileCoord: number[], pixelRatio: number, projection: Projection): string | undefined {
    const urls = this.urls;
    if (!urls || !urls.length) return undefined;
    const [z, x, y] = tileCoord;
    const url = urls.length === 1 ? urls[0] : pickUrl(urls, z, x, y);
    if (this.cached_) {
      const {path, params} = splitUrl(url);
      const token = getParam(this.params_, 'token');
      const query = mergeParams(params, token === undefined ? {} : {token});
      const tile = `${path}/tile/${z}/${y}/${x}`;
      return Object.keys(query).length ? appendParams(tile, query) : tile;
    }
    const tileGrid = this.getTileGridForProjection(projection);
    if (!this.hidpi_) pixelRatio = 1;
    const size = toSize(tileGrid.getTileSize(z)).map((s) => Math.round(s * pixelRatio));
    return getExportUrl(url, tileGrid.getTileCoordExtent(tileCoord), size, pixelRatio, projection, this.params_);
  }
}
