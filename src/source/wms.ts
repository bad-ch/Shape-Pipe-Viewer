import {getForViewAndSize, getHeight, getWidth} from '../extent';
import type {Extent, Size, Coordinate} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {appendParams, compareVersions} from '../uri';

export const DEFAULT_VERSION = '1.3.0';

const GETFEATUREINFO_IMAGE_SIZE: Size = [101, 101];

/** Server implementation for HiDPI parameters. */
export type ServerType = 'carmentaserver' | 'geoserver' | 'mapserver' | 'qgis';

export type LoaderOptions = {
  /** At least `LAYERS`. `STYLES` is `''`, `VERSION` `1.3.0` by default. */
  params?: Record<string, any>;
  projection?: ProjectionLike;
  serverType?: ServerType;
  url?: string;
  hidpi?: boolean;
  ratio?: number;
};

/**
 * Appends `WIDTH`, `HEIGHT`, `BBOX` and `CRS` (`SRS` for versions below 1.3) to `params` (modified in place) and
 * returns the request URL. For WMS 1.3.0 and projections with a north/east axis order (`EPSG:4326`) the BBOX
 * is written in lat/lon order.
 */
export function getRequestUrl(baseUrl: string, extent: Extent, size: Size, projection: Projection, params: Record<string, any>): string {
  params['WIDTH'] = size[0];
  params['HEIGHT'] = size[1];
  const axisOrientation = projection.getAxisOrientation();
  const v13 = compareVersions(params['VERSION'], '1.3') >= 0;
  params[v13 ? 'CRS' : 'SRS'] = projection.getCode();
  const bbox = v13 && axisOrientation.startsWith('ne') ? [extent[1], extent[0], extent[3], extent[2]] : extent;
  params['BBOX'] = bbox.join(',');
  return appendParams(baseUrl, params);
}

/** Adds HiDPI parameters for `serverType` when `pixelRatio != 1`. */
export function applyHidpiParams(params: Record<string, any>, pixelRatio: number, serverType: ServerType | undefined): void {
  if (pixelRatio == 1) return;
  switch (serverType) {
    case 'geoserver': {
      const dpi = (90 * pixelRatio + 0.5) | 0;
      params['FORMAT_OPTIONS'] = 'FORMAT_OPTIONS' in params ? params['FORMAT_OPTIONS'] + ';dpi:' + dpi : 'dpi:' + dpi;
      break;
    }
    case 'mapserver':
      params['MAP_RESOLUTION'] = 90 * pixelRatio;
      break;
    case 'carmentaserver':
    case 'qgis':
      params['DPI'] = 90 * pixelRatio;
      break;
    default:
      throw new Error('Unknown `serverType` configured');
  }
}

export function getImageSrc(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, url: string, params: Record<string, any>, serverType?: ServerType): string {
  params = Object.assign({REQUEST: 'GetMap'}, params);
  const imageResolution = resolution / pixelRatio;
  const size = [Math.round(getWidth(extent) / imageResolution), Math.round(getHeight(extent) / imageResolution)];
  applyHidpiParams(params, pixelRatio, serverType);
  return getRequestUrl(url, extent, size, projection, params);
}

/** Merges user params with the WMS defaults (`SERVICE`, `VERSION`, `FORMAT`, `STYLES`, `TRANSPARENT`). */
export function getRequestParams(params: Record<string, any> | undefined, request: string): Record<string, any> {
  return Object.assign(
    {
      REQUEST: request,
      SERVICE: 'WMS',
      VERSION: DEFAULT_VERSION,
      FORMAT: 'image/png',
      STYLES: '',
      TRANSPARENT: 'TRUE',
    },
    params || {},
  );
}

/** GetFeatureInfo URL for `coordinate` at `resolution`, or `undefined` without `url`. */
export function getFeatureInfoUrl(options: LoaderOptions, coordinate: Coordinate, resolution: number): string | undefined {
  if (options.url === undefined) return undefined;
  const projection = getProjection(options.projection || 'EPSG:3857')!;
  const params = options.params || {};
  const extent = getForViewAndSize(coordinate, resolution, 0, GETFEATUREINFO_IMAGE_SIZE);
  const baseParams: Record<string, any> = {
    QUERY_LAYERS: params['LAYERS'],
    INFO_FORMAT: 'application/json',
  };
  Object.assign(baseParams, getRequestParams(params, 'GetFeatureInfo'), params);
  const x = Math.floor((coordinate[0] - extent[0]) / resolution);
  const y = Math.floor((extent[3] - coordinate[1]) / resolution);
  const v13 = compareVersions(baseParams['VERSION'], '1.3') >= 0;
  baseParams[v13 ? 'I' : 'X'] = x;
  baseParams[v13 ? 'J' : 'Y'] = y;
  return getRequestUrl(options.url, extent, GETFEATUREINFO_IMAGE_SIZE, projection, baseParams);
}

/** GetLegendGraphic URL (with `SCALE` when `resolution` is given); `undefined` without `url` or for multiple layers. */
export function getLegendUrl(options: LoaderOptions, resolution?: number): string | undefined {
  if (options.url === undefined) return undefined;
  const baseParams: Record<string, any> = {
    SERVICE: 'WMS',
    VERSION: DEFAULT_VERSION,
    REQUEST: 'GetLegendGraphic',
    FORMAT: 'image/png',
  };
  if (resolution !== undefined) {
    const projection = getProjection(options.projection || 'EPSG:3857')!;
    const mpu = projection.getMetersPerUnit() || 1;
    baseParams['SCALE'] = (resolution * mpu) / 0.00028;
  }
  Object.assign(baseParams, options.params || {});
  if (options.params !== undefined && baseParams['LAYER'] === undefined) {
    const layers = baseParams['LAYERS'];
    const isSingleLayer = !Array.isArray(layers) || layers.length === 1;
    if (!isSingleLayer) return undefined;
    baseParams['LAYER'] = layers;
  }
  return appendParams(options.url, baseParams);
}
