import type {Extent, Size} from '../extent';
import {getHeight, getWidth} from '../extent';
import type Projection from '../proj/Projection';
import {appendParams} from '../uri';

/** `http://www.opengis.net/def/crs/EPSG/0/3857` for `EPSG:3857`, the OGC CRS84 URI for CRS84, else the code. */
export function toCrsUri(projection: Projection): string {
  const code = projection.getCode();
  const m = /^EPSG:(\d+)$/i.exec(code);
  if (m) return `http://www.opengis.net/def/crs/EPSG/0/${m[1]}`;
  if (code === 'CRS:84') return 'http://www.opengis.net/def/crs/OGC/1.3/CRS84';
  return code;
}

/** Appends `/map` to a collection / dataset URL (unless it already ends with `/map`) after filling `{name}` templates. */
export function getMapUrl(url: string, context?: Record<string, any>): string {
  let u = url;
  if (context) {
    u = u.replace(/\{(\w+?)\}/g, (m, p: string) => (p in context ? encodeURIComponent(String(context[p])) : m));
  }
  const [path, query] = u.split('?', 2);
  const base = path.replace(/\/+$/, '');
  const full = /\/map$/.test(base) ? base : base + '/map';
  return query ? full + '?' + query : full;
}

export type RequestOptions = {
  /** Send OGC CRS URIs for `crs` / `bbox-crs` instead of the projection code. */
  crsUri?: boolean;
};

/**
 * OGC API – Maps request URL: `{url}/map?width&height&crs&bbox-crs&bbox&...`. `params` is modified in place.
 * Projections with a north/east axis order get a lat/lon `bbox`.
 */
export function getRequestUrl(baseUrl: string, extent: Extent, size: Size, projection: Projection, params: Record<string, any>, options: RequestOptions = {}): string {
  params['width'] = size[0];
  params['height'] = size[1];
  const crs = options.crsUri ? toCrsUri(projection) : projection.getCode();
  params['crs'] = crs;
  params['bbox-crs'] = crs;
  const bbox = projection.getAxisOrientation().startsWith('ne') ? [extent[1], extent[0], extent[3], extent[2]] : extent;
  params['bbox'] = bbox.join(',');
  return appendParams(baseUrl, params);
}

export function getImageSrc(extent: Extent, resolution: number, pixelRatio: number, projection: Projection, url: string, params: Record<string, any>, options: RequestOptions = {}): string {
  params = Object.assign({}, params);
  const imageResolution = resolution / pixelRatio;
  const size = [Math.round(getWidth(extent) / imageResolution), Math.round(getHeight(extent) / imageResolution)];
  if (pixelRatio !== 1) {
    params['mm-per-pixel'] = 0.28 / pixelRatio;
  }
  return getRequestUrl(url, extent, size, projection, params, options);
}
