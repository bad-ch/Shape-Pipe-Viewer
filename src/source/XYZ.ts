import TileImage, {type Options as TileImageOptions} from './TileImage';
import {createXYZ, extentFromProjection} from '../tilegrid';
import {get as getProjection} from '../proj';
import type {Size} from '../extent';

export type Options = TileImageOptions & {
  /** Default `EPSG:3857`. */
  maxZoom?: number;
  minZoom?: number;
  maxResolution?: number;
  tileSize?: number | Size;
  gutter?: number;
};

/** `spv/source/XYZ` – tiles from a `{z}/{x}/{y}` URL template. */
export default class XYZ extends TileImage {
  constructor(options: Options = {}) {
    const projection = options.projection !== undefined ? options.projection : 'EPSG:3857';
    const tileGrid =
      options.tileGrid ??
      createXYZ({
        extent: extentFromProjection(getProjection(projection) ?? 'EPSG:3857') ?? undefined,
        maxResolution: options.maxResolution,
        maxZoom: options.maxZoom,
        minZoom: options.minZoom,
        tileSize: options.tileSize,
      });
    super({
      ...options,
      projection,
      tileGrid,
      wrapX: options.wrapX !== undefined ? options.wrapX : true,
    });
  }
}
