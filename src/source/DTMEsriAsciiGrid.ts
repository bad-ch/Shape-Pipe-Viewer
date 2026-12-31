import type {Extent} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type {ElevationRaster} from './DTM';
import DTMRaster, {type Options as DTMRasterOptions} from './DTMRaster';

export type ParsedEsriAsciiGrid = ElevationRaster & {cellSize: number; noData: number | null};

const HEADER_KEYS = new Set(['ncols', 'nrows', 'xllcorner', 'xllcenter', 'yllcorner', 'yllcenter', 'cellsize', 'dx', 'dy', 'nodata_value', 'nodata']);
const POW10 = Array.from({length: 23}, (_, i) => Math.pow(10, i));

/**
 * Parses an ESRI ASCII grid (`ncols nrows xllcorner|xllcenter yllcorner|yllcenter cellsize [dx dy] NODATA_value`
 * header followed by the rows north → south). Header keys are case-insensitive and may come in any order.
 */
export function parseEsriAsciiGrid(text: string): ParsedEsriAsciiGrid {
  const header: Record<string, number> = {};
  const headerRe = /\s*([A-Za-z_]+)[ \t]+([^\s]+)/y;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    headerRe.lastIndex = pos;
    const m = headerRe.exec(text);
    const key = m?.[1].toLowerCase();
    if (!m || !key || !HEADER_KEYS.has(key)) {
      break;
    }
    const value = Number(m[2].replace(',', '.'));
    if (!Number.isFinite(value)) {
      throw new Error(`ESRI ASCII grid: invalid value for ${m[1]}`);
    }
    header[key] = value;
    pos = headerRe.lastIndex;
  }
  const width = header.ncols;
  const height = header.nrows;
  if (!(width > 0) || !(height > 0)) {
    throw new Error('ESRI ASCII grid: missing or invalid ncols/nrows');
  }
  const dx = header.dx ?? header.cellsize;
  const dy = header.dy ?? header.cellsize;
  if (!(dx > 0) || !(dy > 0)) {
    throw new Error('ESRI ASCII grid: missing or invalid cellsize');
  }
  const xll = header.xllcorner ?? (header.xllcenter !== undefined ? header.xllcenter - dx / 2 : undefined);
  const yll = header.yllcorner ?? (header.yllcenter !== undefined ? header.yllcenter - dy / 2 : undefined);
  if (xll === undefined || yll === undefined) {
    throw new Error('ESRI ASCII grid: missing xllcorner/xllcenter or yllcorner/yllcenter');
  }
  const noData = header.nodata_value ?? header.nodata;
  const count = width * height;
  const data = new Float32Array(count);
  const n = text.length;
  let k = 0;
  let i = pos;
  while (i < n && k < count) {
    let c = text.charCodeAt(i);
    if (c <= 32 || c === 0xa0) {
      ++i;
      continue;
    }
    const start = i;
    let neg = false;
    if (c === 45 || c === 43) {
      neg = c === 45;
      c = text.charCodeAt(++i);
    }
    let mant = 0;
    let digits = 0;
    let frac = 0;
    let dot = false;
    for (; i < n; c = text.charCodeAt(++i)) {
      if (c >= 48 && c <= 57) {
        mant = mant * 10 + (c - 48);
        ++digits;
        if (dot) ++frac;
      } else if (c === 46 && !dot) {
        dot = true;
      } else {
        break;
      }
    }
    let value: number;
    if (i < n && (c === 101 || c === 69)) {
      let e = i + 1;
      while (e < n && text.charCodeAt(e) > 32) ++e;
      value = Number(text.substring(start, e));
      i = e;
    } else if (i < n && c > 32) {
      let e = i;
      while (e < n && text.charCodeAt(e) > 32) ++e;
      value = Number(text.substring(start, e));
      i = e;
    } else if (digits === 0) {
      throw new Error('ESRI ASCII grid: invalid value');
    } else {
      value = (neg ? -mant : mant) / (frac < POW10.length ? POW10[frac] : Math.pow(10, frac));
    }
    if (Number.isNaN(value)) {
      throw new Error(`ESRI ASCII grid: invalid value "${text.substring(start, Math.min(i, start + 20))}"`);
    }
    data[k++] = value;
  }
  if (k < count) {
    throw new Error(`ESRI ASCII grid: expected ${count} values, found ${k}`);
  }
  const extent: Extent = [xll, yll, xll + width * dx, yll + height * dy];
  return {data, width, height, extent, cellSize: dx, noData: noData === undefined ? null : Math.fround(noData)};
}

export type Options = Omit<DTMRasterOptions, 'raster'> & {
  url?: string;
  text?: string;
  arrayBuffer?: ArrayBuffer;
  /**
   * CRS of the grid. Optional only for lon/lat grids (extent inside [-180, -90, 180, 90] → EPSG:4326);
   * for anything else the source goes into the `error` state without it.
   */
  projection?: ProjectionLike;
  /** Extra request headers when loading `url`. */
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
};

/** DTM from an ESRI ASCII grid (`.asc`) given as `url`, `text` or `arrayBuffer`. Use {@link DTMEsriAsciiGrid.ready}. */
export default class DTMEsriAsciiGrid extends DTMRaster {
  constructor(options: Options = {}) {
    super({...options, raster: undefined});
    this.setState('loading');
    this.readyPromise_ = this.load_(options);
    this.readyPromise_.catch(() => undefined);
  }

  private async load_(options: Options): Promise<void> {
    try {
      await Promise.resolve();
      let text = options.text;
      if (text === undefined && options.arrayBuffer) {
        text = new TextDecoder().decode(options.arrayBuffer);
      }
      if (text === undefined) {
        if (!options.url) {
          throw new Error('DTMEsriAsciiGrid: one of `url`, `text` or `arrayBuffer` is required');
        }
        const response = await fetch(options.url, {headers: options.headers, credentials: options.credentials});
        if (!response.ok) {
          throw new Error(`DTMEsriAsciiGrid: ${options.url} responded ${response.status}`);
        }
        text = await response.text();
      }
      const raster = parseEsriAsciiGrid(text);
      const [x0, y0, x1, y1] = raster.extent;
      const projection = options.projection ?? (x0 >= -180 && x1 <= 180 && y0 >= -90 && y1 <= 90 ? 'EPSG:4326' : undefined);
      if (!projection || !getProjection(projection)) {
        throw new Error('DTMEsriAsciiGrid: `projection` is required (and must be registered) for grids that are not in lon/lat degrees');
      }
      this.setRaster(raster, projection);
    } catch (e) {
      this.setFailed(e);
      throw this.error_;
    }
  }
}
