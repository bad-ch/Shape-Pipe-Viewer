import {getIntersection as intersectExtents} from '../extent';
import {getJSON, resolveUrl, type RequestOptions} from '../net';
import {get as getProjection} from '../proj';
import type Projection from '../proj/Projection';
import TileGrid from '../tilegrid/TileGrid';
import WMTSTileGrid from '../tilegrid/WMTS';
import {createXYZ} from '../tilegrid';
import type {UrlFunction} from '../tileurlfunction';

export type TileType = 'map' | 'vector';
export type CornerOfOrigin = 'topLeft' | 'bottomLeft';

export type Link = {rel: string; href: string; type: string};

export type TileMatrixSetLimit = {tileMatrix: string; minTileRow: number; maxTileRow: number; minTileCol: number; maxTileCol: number};

export type TileMatrix = {
  id: string;
  cellSize: number;
  pointOfOrigin: number[];
  cornerOfOrigin?: CornerOfOrigin;
  matrixWidth: number;
  matrixHeight: number;
  tileWidth: number;
  tileHeight: number;
};

export type TileMatrixSet = {
  id: string;
  crs: string | {uri: string} | {wkt: any} | {referenceSystem: any};
  orderedAxes?: string[];
  tileMatrices: TileMatrix[];
};

export type TileSet = {
  dataType: TileType;
  tileMatrixSetDefinition?: string;
  tileMatrixSet?: TileMatrixSet;
  tileMatrixSetLimits?: TileMatrixSetLimit[];
  links: Link[];
};

export type TileSetInfo = {
  urlTemplate?: string;
  projection: Projection;
  grid: TileGrid;
  urlFunction?: UrlFunction;
};

export type SourceInfo = {
  /** Tileset metadata URL, or a direct tile URL template (`.../{tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}`). */
  url?: string;
  mediaType?: string;
  supportedMediaTypes?: string[];
  projection?: Projection;
  context?: Record<string, any>;
  collections?: string[];
  /** Well known tile matrix set of direct URL templates (`WebMercatorQuad` (default) or `WorldCRS84Quad`). */
  tileMatrixSet?: string;
  /** Data type expected for direct URL templates. */
  dataType?: TileType;
  request?: RequestOptions;
};

const knownMapMediaTypes: Record<string, boolean> = {'image/png': true, 'image/jpeg': true, 'image/gif': true, 'image/webp': true};
const knownVectorMediaTypes: Record<string, boolean> = {'application/vnd.mapbox-vector-tile': true, 'application/geo+json': true};

export function appendCollectionsQueryParam(tileUrlTemplate: string, collections: string[]): string {
  if (!collections.length) return tileUrlTemplate;
  const url = new URL(tileUrlTemplate, 'file:/');
  if (url.pathname.split('/').includes('collections')) {
    console.error('The "collections" query parameter cannot be added to collection endpoints');
    return tileUrlTemplate;
  }
  // commas inside identifiers are encoded, the separating commas are not
  const encoded = collections.map((c) => encodeURIComponent(c)).join(',');
  url.searchParams.append('collections', encoded);
  const baseUrl = tileUrlTemplate.split('?')[0];
  return `${baseUrl}?${decodeURIComponent(url.searchParams.toString())}`;
}

export function getMapTileUrlTemplate(links: Link[], mediaType?: string, collections?: string[]): string {
  let tileUrlTemplate: string | undefined;
  let fallback: string | undefined;
  for (const link of links) {
    if (link.rel === 'item') {
      if (link.type === mediaType) {
        tileUrlTemplate = link.href;
        break;
      }
      if (knownMapMediaTypes[link.type]) {
        fallback = link.href;
      } else if (!fallback && link.type.startsWith('image/')) {
        fallback = link.href;
      }
    }
  }
  tileUrlTemplate ??= fallback;
  if (!tileUrlTemplate) throw new Error('Could not find "item" link');
  return collections ? appendCollectionsQueryParam(tileUrlTemplate, collections) : tileUrlTemplate;
}

export function getVectorTileUrlTemplate(links: Link[], mediaType?: string, supportedMediaTypes?: string[], collections?: string[]): string {
  let tileUrlTemplate: string | undefined;
  let fallback: string | undefined;
  const hrefLookup: Record<string, string> = {};
  for (const link of links) {
    hrefLookup[link.type] = link.href;
    if (link.rel === 'item') {
      if (link.type === mediaType) {
        tileUrlTemplate = link.href;
        break;
      }
      if (knownVectorMediaTypes[link.type]) fallback = link.href;
    }
  }
  if (!tileUrlTemplate && supportedMediaTypes) {
    for (const t of supportedMediaTypes) {
      if (hrefLookup[t]) {
        tileUrlTemplate = hrefLookup[t];
        break;
      }
    }
  }
  tileUrlTemplate ??= fallback;
  if (!tileUrlTemplate) throw new Error('Could not find "item" link');
  return collections ? appendCollectionsQueryParam(tileUrlTemplate, collections) : tileUrlTemplate;
}

export function parseTileMatrixSet(sourceInfo: SourceInfo, tileMatrixSet: TileMatrixSet, tileUrlTemplate?: string, tileMatrixSetLimits?: TileMatrixSetLimit[]): TileSetInfo {
  let projection = sourceInfo.projection;
  if (!projection) {
    if (typeof tileMatrixSet.crs === 'string') {
      projection = getProjection(tileMatrixSet.crs) ?? undefined;
    } else if ('uri' in tileMatrixSet.crs) {
      projection = getProjection(tileMatrixSet.crs.uri) ?? undefined;
    }
    if (!projection) throw new Error(`Unsupported CRS: ${JSON.stringify(tileMatrixSet.crs)}`);
  }
  const orderedAxes = tileMatrixSet.orderedAxes;
  const axisOrientation = orderedAxes
    ? orderedAxes
        .slice(0, 2)
        .map((s) => s.replace(/E|X|Lon/i, 'e').replace(/N|Y|Lat/i, 'n'))
        .join('')
    : projection.getAxisOrientation();
  const backwards = !axisOrientation.startsWith('en');

  const matrices = tileMatrixSet.tileMatrices.sort((a, b) => b.cellSize - a.cellSize);
  const matrixLookup: Record<string, TileMatrix> = {};
  for (const matrix of matrices) matrixLookup[matrix.id] = matrix;

  const limitLookup: Record<string, TileMatrixSetLimit> = {};
  const matrixIds: string[] = [];
  if (tileMatrixSetLimits) {
    for (const limit of tileMatrixSetLimits) {
      const id = limit.tileMatrix;
      const zoomLevel = matrices.indexOf(matrixLookup[id]);
      matrixIds[zoomLevel] = id;
      limitLookup[id] = limit;
    }
  } else {
    for (const m of matrices) matrixIds.push(m.id);
  }

  const length = matrixIds.length;
  const origins = new Array(length);
  const resolutions = new Array(length);
  const sizes = new Array(length);
  const tileSizes = new Array(length);
  let extent = [-Infinity, -Infinity, Infinity, Infinity];

  for (let i = 0; i < length; ++i) {
    const id = matrixIds[i];
    if (id === undefined) continue;
    const matrix = matrixLookup[id];
    const origin = matrix.pointOfOrigin;
    origins[i] = backwards ? [origin[1], origin[0]] : origin;
    resolutions[i] = matrix.cellSize;
    sizes[i] = [matrix.matrixWidth, matrix.matrixHeight];
    tileSizes[i] = [matrix.tileWidth, matrix.tileHeight];
    const limit = limitLookup[id];
    if (limit) {
      const tileMapWidth = matrix.cellSize * matrix.tileWidth;
      const minX = origins[i][0] + limit.minTileCol * tileMapWidth;
      const maxX = origins[i][0] + (limit.maxTileCol + 1) * tileMapWidth;
      const tileMapHeight = matrix.cellSize * matrix.tileHeight;
      const upsideDown = matrix.cornerOfOrigin === 'bottomLeft';
      let minY: number;
      let maxY: number;
      if (upsideDown) {
        minY = origins[i][1] + limit.minTileRow * tileMapHeight;
        maxY = origins[i][1] + (limit.maxTileRow + 1) * tileMapHeight;
      } else {
        minY = origins[i][1] - (limit.maxTileRow + 1) * tileMapHeight;
        maxY = origins[i][1] - limit.minTileRow * tileMapHeight;
      }
      extent = intersectExtents(extent, [minX, minY, maxX, maxY]);
    }
  }

  const tileGrid = new WMTSTileGrid({origins, resolutions, sizes, tileSizes, extent: tileMatrixSetLimits ? extent : undefined, matrixIds});

  if (!tileUrlTemplate) return {grid: tileGrid, projection};

  const context = sourceInfo.context;
  const base = sourceInfo.url;

  const urlFunction: UrlFunction = (tileCoord) => {
    if (!tileCoord) return undefined;
    const id = matrixIds[tileCoord[0]];
    const matrix = matrixLookup[id];
    const upsideDown = matrix.cornerOfOrigin === 'bottomLeft';
    const tileCol = tileCoord[1];
    const tileRow = upsideDown ? -tileCoord[2] - 1 : tileCoord[2];
    if (tileMatrixSetLimits) {
      const limit = limitLookup[matrix.id];
      if (tileCol < limit.minTileCol || tileCol > limit.maxTileCol || tileRow < limit.minTileRow || tileRow > limit.maxTileRow) {
        return undefined;
      }
    }
    const localContext: Record<string, string | number> = {tileMatrix: id, tileCol, tileRow};
    Object.assign(localContext, {z: id, x: tileCol, y: tileRow}, context);
    if (base === undefined) return undefined;
    const url = tileUrlTemplate.replace(/\{(\w+?)\}/g, (_m, p: string) => String(localContext[p]));
    return resolveUrl(base, url);
  };

  return {grid: tileGrid, projection, urlTemplate: tileUrlTemplate, urlFunction};
}

/** True for URLs that are already tile templates (not tileset metadata documents). */
export function isTileUrlTemplate(url: string): boolean {
  return /\{(tileMatrix|tileRow|tileCol|z|x|y)\}/.test(url);
}

/** Built-in grids for direct tile URL templates. */
export function getWellKnownTileMatrixSet(id: string): {grid: TileGrid; projection: Projection} {
  if (id === 'WebMercatorQuad') {
    return {grid: createXYZ({projection: 'EPSG:3857'}), projection: getProjection('EPSG:3857')!};
  }
  if (id === 'WorldCRS84Quad') {
    const extent = [-180, -90, 180, 90];
    const resolutions = Array.from({length: 31}, (_, z) => 0.703125 / 2 ** z);
    return {grid: new TileGrid({extent, resolutions, tileSize: 256}), projection: getProjection('CRS:84')!};
  }
  throw new Error(`Unsupported tile matrix set "${id}"; use the URL of the tileset metadata instead`);
}

function getDirectTileSetInfo(sourceInfo: SourceInfo): TileSetInfo {
  const {grid, projection} = getWellKnownTileMatrixSet(sourceInfo.tileMatrixSet ?? 'WebMercatorQuad');
  let template = sourceInfo.url!.replace(/\{tileMatrixSetId\}/g, sourceInfo.tileMatrixSet ?? 'WebMercatorQuad');
  if (sourceInfo.collections) template = appendCollectionsQueryParam(template, sourceInfo.collections);
  const context = sourceInfo.context;
  const urlFunction: UrlFunction = (tileCoord) => {
    if (!tileCoord) return undefined;
    const local: Record<string, string | number> = {tileMatrix: tileCoord[0], tileCol: tileCoord[1], tileRow: tileCoord[2]};
    Object.assign(local, {z: tileCoord[0], x: tileCoord[1], y: tileCoord[2]}, context);
    return template.replace(/\{(\w+?)\}/g, (m, p: string) => (p in local ? String(local[p]) : m));
  };
  return {grid, projection: sourceInfo.projection ?? projection, urlTemplate: template, urlFunction};
}

function parseTileSetMetadata(sourceInfo: SourceInfo, tileSet: TileSet): TileSetInfo | Promise<TileSetInfo> {
  const tileMatrixSetLimits = tileSet.tileMatrixSetLimits;
  let tileUrlTemplate: string;
  if (tileSet.dataType === 'map') {
    tileUrlTemplate = getMapTileUrlTemplate(tileSet.links, sourceInfo.mediaType, sourceInfo.collections);
  } else if (tileSet.dataType === 'vector') {
    tileUrlTemplate = getVectorTileUrlTemplate(tileSet.links, sourceInfo.mediaType, sourceInfo.supportedMediaTypes, sourceInfo.collections);
  } else {
    throw new Error('Expected tileset data type to be "map" or "vector"');
  }
  if (tileSet.tileMatrixSet) {
    return parseTileMatrixSet(sourceInfo, tileSet.tileMatrixSet, tileUrlTemplate, tileMatrixSetLimits);
  }
  const link = tileSet.links.find((l) => l.rel === 'http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme');
  if (!link) throw new Error('Expected http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme link or tileMatrixSet');
  const url = resolveUrl(sourceInfo.url as string, link.href);
  return getJSON(url, sourceInfo.request).then((json) => parseTileMatrixSet(sourceInfo, json as TileMatrixSet, tileUrlTemplate, tileMatrixSetLimits));
}

/** Resolves the tile grid, projection and tile URL function of an OGC API – Tiles tileset (metadata or direct template). */
export async function getTileSetInfo(sourceInfo: SourceInfo): Promise<TileSetInfo> {
  if (sourceInfo.url !== undefined && isTileUrlTemplate(sourceInfo.url)) {
    return getDirectTileSetInfo(sourceInfo);
  }
  const json = await getJSON(sourceInfo.url as string, sourceInfo.request);
  return parseTileSetMetadata(sourceInfo, json as TileSet);
}
