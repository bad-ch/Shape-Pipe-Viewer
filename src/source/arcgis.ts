// Shared parts of the ArcGIS REST API sources (ArcGIS Server / ArcGIS Online).
import type {Extent, Size} from '../extent';
import type Projection from '../proj/Projection';
import {fetchOk} from '../net';
import {appendParams} from '../uri';
import type {LegendGroup} from './legend';

/** Error reported by an ArcGIS service, which answers such requests with HTTP status 200. */
export class ArcGISError extends Error {
  code: number | undefined;
  details: string[];
  constructor(error: {code?: number; message?: string; details?: string[]}) {
    super(`ArcGIS error ${error.code ?? ''}: ${[error.message, ...(error.details ?? [])].filter(Boolean).join(' ')}`);
    this.name = 'ArcGISError';
    this.code = error.code;
    this.details = error.details ?? [];
  }
}

/** Splits a URL into its path (without trailing slashes) and the parameters of its query string. */
export function splitUrl(url: string): {path: string; params: Record<string, string>} {
  const index = url.indexOf('?');
  const path = (index < 0 ? url : url.slice(0, index)).replace(/\/+$/, '');
  const params = index < 0 ? {} : Object.fromEntries(new URLSearchParams(url.slice(index + 1)));
  return {path, params};
}

/** Merges request parameters; their names are case-insensitive, the later one wins. */
export function mergeParams(...list: Array<Record<string, any> | undefined>): Record<string, any> {
  const names = new Map<string, [string, any]>();
  for (const params of list) {
    for (const [name, value] of Object.entries(params ?? {})) names.set(name.toUpperCase(), [name, value]);
  }
  return Object.fromEntries(names.values());
}

export function getParam(params: Record<string, any> | undefined, name: string): any {
  const upper = name.toUpperCase();
  return Object.entries(params ?? {}).find(([key]) => key.toUpperCase() === upper)?.[1];
}

/** GET request for JSON (`f=json`). */
export async function requestArcGIS(url: string, params: Record<string, any> = {}, headers?: Record<string, string>): Promise<any> {
  const {path, params: own} = splitUrl(url);
  const response = await fetchOk(appendParams(path, mergeParams(own, params, {f: 'json'})), {timeout: 30000, headers});
  const json = await response.json();
  if (json?.error) throw new ArcGISError(json.error);
  return json;
}

const WEB_MERCATOR = new Set([102100, 102113, 3785, 900913]);

/** Projection code of an Esri `spatialReference`. */
export function projectionCode(spatialReference: {wkid?: number; latestWkid?: number} | undefined): string | undefined {
  const wkid = spatialReference?.latestWkid ?? spatialReference?.wkid;
  if (wkid === undefined) return undefined;
  return `EPSG:${WEB_MERCATOR.has(wkid) ? 3857 : wkid}`;
}

/** WKID of a projection; CRS84 and other codes without number count as WGS 84. */
export function wkidOf(projection: Projection): number {
  const match = /(?:EPSG|ESRI):+(\d+)$/i.exec(projection.getCode());
  return match ? Number(match[1]) : 4326;
}

/** `export` URL of a map service (`exportImage` of an image service) for `extent` and an image of `size` px. */
export function getExportUrl(url: string, extent: Extent, size: Size, pixelRatio: number, projection: Projection, params: Record<string, any>): string {
  const {path, params: own} = splitUrl(url);
  const wkid = wkidOf(projection);
  const request = mergeParams({F: 'image', FORMAT: 'PNG32', TRANSPARENT: true}, own, params, {
    BBOX: extent.join(','),
    BBOXSR: wkid,
    IMAGESR: wkid,
    SIZE: `${size[0]},${size[1]}`,
  });
  // symbols and labels keep their size on screen (96 is the default of the server)
  if (pixelRatio !== 1) request['DPI'] = Math.round(96 * pixelRatio);
  const operation = /\/ImageServer$/i.test(path) ? '/exportImage' : /\/MapServer$/i.test(path) ? '/export' : '';
  return appendParams(path + operation, request);
}

type ServiceLayer = {id: number; name: string; defaultVisibility?: boolean; parentLayerId?: number; subLayerIds?: number[] | null};

/** Ids of the layers a map service draws for the `LAYERS` parameter (`show:`, `hide:`, `include:`, `exclude:`). */
export function selectLayers(layers: ServiceLayer[], spec?: string): Set<number> {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const isDefault = (layer: ServiceLayer): boolean => {
    if (layer.defaultVisibility === false) return false;
    const parent = byId.get(layer.parentLayerId ?? -1);
    return !parent || isDefault(parent);
  };
  const defaults = new Set(layers.filter(isDefault).map((l) => l.id));
  const match = /^\s*(show|hide|include|exclude)\s*:(.*)$/i.exec(spec ?? '');
  if (!match) return defaults;
  const ids = new Set<number>();
  const add = (id: number) => {
    ids.add(id);
    byId.get(id)?.subLayerIds?.forEach(add);
  };
  match[2].split(',').filter((s) => s.trim() !== '').map(Number).forEach(add);
  switch (match[1].toLowerCase()) {
    case 'show':
      return ids;
    case 'include':
      return new Set([...defaults, ...ids]);
    default:
      return new Set([...defaults].filter((id) => !ids.has(id)));
  }
}

/** Legend graphics of a map (or image) service, of the layers selected by the `LAYERS` parameter. */
export async function loadServiceLegend(url: string, params: Record<string, any>, headers?: Record<string, string>): Promise<LegendGroup[]> {
  const {path, params: own} = splitUrl(url);
  const token = getParam(params, 'token');
  const request = mergeParams(own, token === undefined ? {} : {token});
  const [info, legend] = await Promise.all([requestArcGIS(path, request, headers), requestArcGIS(path + '/legend', request, headers)]);
  const visible = info.layers?.length ? selectLayers(info.layers, getParam(params, 'LAYERS')) : null;
  const groups: LegendGroup[] = [];
  for (const layer of legend.layers ?? []) {
    if (visible && !visible.has(layer.layerId)) continue;
    const entries = (layer.legend ?? [])
      .filter((e: any) => e.imageData)
      .map((e: any) => ({
        label: String(e.label ?? ''),
        image: `data:${e.contentType ?? 'image/png'};base64,${e.imageData}`,
        width: e.width ?? 20,
        height: e.height ?? 20,
      }));
    if (entries.length) groups.push({layerId: layer.layerId, title: String(layer.layerName ?? ''), entries});
  }
  return groups;
}

/** The `copyrightText` of a service as attribution. Attributions are HTML, the text is not. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
