import TileImage, {type Options as TileImageOptions} from './TileImage';
import {buffer as bufferExtent, type Coordinate} from '../extent';
import type Projection from '../proj/Projection';
import {get as getProjection, transform, type ProjectionLike} from '../proj';
import {toSize} from '../size';
import {applyHidpiParams, getFeatureInfoUrl, getLegendUrl, getRequestParams, getRequestUrl, type ServerType} from './wms';
import {expandUrl, pickUrl} from '../uri';
import {calculateSourceResolution} from '../render/reproject';

export type Options = TileImageOptions & {
  /** WMS request parameters; at least `LAYERS`. */
  params: Record<string, any>;
  /** Extra pixels (per side) requested around every tile. */
  gutter?: number;
  hidpi?: boolean;
  serverType?: ServerType;
};

/** `spv/source/TileWMS` – WMS GetMap requests for the tiles of a tile grid. */
export default class TileWMS extends TileImage {
  private gutter_: number;
  private hidpi_: boolean;
  private serverType_: ServerType | undefined;
  private params_: Record<string, any>;

  constructor(options: Options) {
    const params = Object.assign({}, options.params);
    super({...options, url: undefined, urls: undefined});
    this.gutter_ = options.gutter !== undefined ? options.gutter : 0;
    this.hidpi_ = options.hidpi !== undefined ? options.hidpi : true;
    this.serverType_ = options.serverType;
    this.params_ = params;
    this.urls = options.urls ?? (options.url !== undefined ? expandUrl(options.url) : null);
    this.setTileUrlFunction((tileCoord, pixelRatio, projection) => this.getTileUrlInternal(tileCoord as number[], pixelRatio, projection), this.getKeyForParams());
  }

  override getGutterForProjection(_projection?: Projection): number {
    return this.gutter_;
  }

  getParams(): Record<string, any> {
    return this.params_;
  }

  updateParams(params: Record<string, any>): void {
    Object.assign(this.params_, params);
    this.setKey(this.getKeyForParams());
    this.clear();
    this.changed();
  }

  getFeatureInfoUrl(coordinate: Coordinate, resolution: number, projection: ProjectionLike, params?: Record<string, any>): string | undefined {
    const url = this.urls?.[0];
    if (url === undefined) return undefined;
    const proj = getProjection(projection)!;
    let sourceProj = this.getProjection();
    if (sourceProj && sourceProj !== proj) {
      resolution = calculateSourceResolution(sourceProj, proj, coordinate, resolution);
      coordinate = transform(coordinate, proj, sourceProj);
    } else {
      sourceProj = proj;
    }
    return getFeatureInfoUrl({url, projection: sourceProj, params: Object.assign({}, this.params_, params)}, coordinate, resolution);
  }

  getLegendUrl(resolution?: number, params?: Record<string, any>): string | undefined {
    const url = this.urls?.[0];
    return getLegendUrl({url, projection: this.getProjection() || undefined, params: Object.assign({}, this.params_, params)}, resolution);
  }

  private getKeyForParams(): string {
    const res = this.urls ? this.urls.slice(0) : [];
    for (const key in this.params_) res.push(key + '-' + this.params_[key]);
    return res.join('/');
  }

  private getTileUrlInternal(tileCoord: number[], pixelRatio: number, projection: Projection): string | undefined {
    const urls = this.urls;
    if (!urls || !urls.length) return undefined;
    const tileGrid = this.getTileGridForProjection(projection);
    const z = tileCoord[0];
    const resolution = tileGrid.getResolution(z);
    let tileExtent = tileGrid.getTileCoordExtent(tileCoord);
    let tileSize = toSize(tileGrid.getTileSize(z)).slice();
    if (this.gutter_ !== 0) {
      tileSize = [tileSize[0] + 2 * this.gutter_, tileSize[1] + 2 * this.gutter_];
      tileExtent = bufferExtent(tileExtent, resolution * this.gutter_);
    }
    if (pixelRatio != 1 && (!this.hidpi_ || this.serverType_ === undefined)) pixelRatio = 1;
    const params = getRequestParams(this.params_, 'GetMap');
    applyHidpiParams(params, pixelRatio, this.serverType_);
    const url = urls.length === 1 ? urls[0] : pickUrl(urls, tileCoord[0], tileCoord[1], tileCoord[2]);
    return getRequestUrl(url, tileExtent, [Math.round(tileSize[0] * pixelRatio), Math.round(tileSize[1] * pixelRatio)], projection, params);
  }
}
