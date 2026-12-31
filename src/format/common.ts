// Shared by the text based vector formats (KML, GPX, WKT).
import type {Coordinate, Extent} from '../extent';
import type Geometry from '../geom/Geometry';
import {get as getProjection, getTransform, type ProjectionLike} from '../proj';
import {parseXml, type XmlElement} from '../xml';

export type ReadOptions = {dataProjection?: ProjectionLike; featureProjection?: ProjectionLike; extent?: Extent};

export type WriteOptions = {
  dataProjection?: ProjectionLike;
  featureProjection?: ProjectionLike;
  /** Coordinates are rounded to this many decimals (default: not rounded). */
  decimals?: number;
};

/** Transforms `geometry` in place; nothing happens unless both projections are known and differ. */
export function transformGeometry(geometry: Geometry, source: ProjectionLike | undefined, destination: ProjectionLike | undefined): Geometry {
  if (source && destination) {
    const src = getProjection(source)!;
    const dst = getProjection(destination)!;
    if (src.getCode() !== dst.getCode()) geometry.applyTransform(getTransform(src, dst));
  }
  return geometry;
}

/** A copy of `geometry` in `dataProjection` (the geometry itself when nothing has to be transformed). */
export function toData(geometry: Geometry, featureProjection: ProjectionLike | undefined, dataProjection: ProjectionLike | undefined): Geometry {
  return featureProjection && dataProjection ? transformGeometry(geometry.clone(), featureProjection, dataProjection) : geometry;
}

export function formatNumber(value: number, decimals?: number): string {
  if (decimals === undefined) return String(value);
  const f = 10 ** decimals;
  return String(Math.round(value * f) / f);
}

/** Accepts XML text, a `Document` or an element; the name of the root element has to be one of `roots`. */
export function xmlRoot(source: unknown, roots: string[]): XmlElement {
  let root: XmlElement;
  if (typeof source === 'string') root = parseXml(source.replace(/^\uFEFF/, '').trimStart());
  else root = ((source as {documentElement?: XmlElement}).documentElement ?? source) as XmlElement;
  if (!roots.includes(root.localName)) throw new Error(`Expected <${roots[0]}>, got <${root.localName}>`);
  return root;
}

export function escapeXml(value: unknown): string {
  return String(value)
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** `<tag>value</tag>`, or nothing without a value. */
export function element(tag: string, value: unknown): string {
  return value === undefined || value === null || value === '' ? '' : `<${tag}>${escapeXml(value)}</${tag}>`;
}

/** 3D and compound EPSG codes which stand for a horizontal one. */
const HORIZONTAL: Record<string, string> = {'4979': '4326', '4937': '4258', '7415': '28992'};
/** Projected EPSG codes with northing before easting; geographic ones always have the latitude first. */
const NORTH_FIRST = new Set(['3034', '3035']);

/** `EPSG:…` code of the horizontal part of an EPSG number. */
export const horizontalCode = (epsg: string): string => `EPSG:${HORIZONTAL[epsg] ?? epsg}`;

/** Whether the official axis order of a registered EPSG code is latitude / northing first. */
export function northFirst(code: string): boolean {
  const projection = getProjection(code)!;
  return projection.getUnits() === 'degrees' || NORTH_FIRST.has(code.slice(5)) || projection.getAxisOrientation().startsWith('n');
}

export const hasZ = (coordinates: Coordinate[]): boolean => coordinates.some((c) => c.length > 2);
