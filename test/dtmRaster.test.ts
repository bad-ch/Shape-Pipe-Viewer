import {describe, expect, it} from 'vitest';
import {fromLonLat, get} from '../src/proj';
import {createXYZ} from '../src/tilegrid';
import DTMEsriAsciiGrid, {parseEsriAsciiGrid} from '../src/source/DTMEsriAsciiGrid';
import DTMFlat from '../src/source/DTMFlat';
import DTMRaster from '../src/source/DTMRaster';
import {sampleRasterAt, sampleRasterToTile, type ElevationRaster} from '../src/source/DTM';

const proj3857 = get('EPSG:3857')!;
const proj4326 = get('EPSG:4326')!;

describe('parseEsriAsciiGrid', () => {
  it('parses xllcorner header, nodata and CRLF', () => {
    const text = 'NCOLS 3\r\nnrows 2\r\nXLLCORNER 10\r\nyllcorner 20\r\ncellsize 0.5\r\nNODATA_value -9999\r\n 1 2   3\r\n4 -9999 6.5\r\n';
    const g = parseEsriAsciiGrid(text);
    expect([g.width, g.height]).toEqual([3, 2]);
    expect(g.extent).toEqual([10, 20, 11.5, 21]);
    expect(g.cellSize).toBe(0.5);
    expect(g.noData).toBe(-9999);
    expect(Array.from(g.data)).toEqual([1, 2, 3, 4, -9999, 6.5]);
  });

  it('shifts xllcenter/yllcenter by half a cell', () => {
    const g = parseEsriAsciiGrid('ncols 2\nnrows 2\nxllcenter 100\nyllcenter 200\ncellsize 10\n1 2\n3 4');
    expect(g.extent).toEqual([95, 195, 115, 215]);
    expect(g.noData).toBeNull();
  });

  it('accepts values spread over lines, exponents and dx/dy', () => {
    const g = parseEsriAsciiGrid('ncols 2\nnrows 2\nxllcorner 0\nyllcorner 0\ndx 2\ndy 4\nnodata_value -1\n1e1 2.5E0\n-3\n  +4.25\n');
    expect(g.extent).toEqual([0, 0, 4, 8]);
    expect(Array.from(g.data)).toEqual([10, 2.5, -3, 4.25]);
  });

  it('rejects truncated data and missing header', () => {
    expect(() => parseEsriAsciiGrid('ncols 2\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 1\n1 2 3')).toThrow(/expected 4 values/);
    expect(() => parseEsriAsciiGrid('ncols 2\nnrows 2\ncellsize 1\n1 2 3 4')).toThrow(/xllcorner/);
    expect(() => parseEsriAsciiGrid('ncols 1\nnrows 1\nxllcorner 0\nyllcorner 0\ncellsize 1\nabc')).toThrow();
  });
});

describe('sampleRasterToTile', () => {
  it('interpolates bilinearly between cell centres and ignores no-data', () => {
    const raster: ElevationRaster = {data: [0, 10, 20, 30], width: 2, height: 2, extent: [0, 0, 2, 2]};
    expect(sampleRasterAt(raster, 1, 1)).toBeCloseTo(15);
    expect(sampleRasterAt(raster, 0.5, 1.5)).toBeCloseTo(0);
    expect(sampleRasterAt(raster, 1.5, 0.5)).toBeCloseTo(30);
    expect(sampleRasterAt(raster, 3, 1)).toBeNaN();
    const withVoid: ElevationRaster = {...raster, data: [0, -9999, 20, 30], noData: -9999};
    expect(sampleRasterAt(withVoid, 1, 1, -9999)).toBeCloseTo((0 + 20 + 30) / 3);
  });

  it('reprojects an EPSG:4326 raster onto an EPSG:3857 tile', () => {
    const n = 10;
    const data = new Float32Array(n * n);
    for (let r = 0; r < n; ++r) {
      for (let c = 0; c < n; ++c) {
        data[r * n + c] = c + 0.5 + 2 * (n - r - 0.5); // lon + 2 * lat at the cell centre
      }
    }
    const raster: ElevationRaster = {data, width: n, height: n, extent: [0, 0, 10, 10]};
    const [x0, y0] = fromLonLat([2, 2]);
    const [x1, y1] = fromLonLat([8, 8]);
    const grid = 9;
    const tile = sampleRasterToTile(raster, proj4326, [0, 0, 0], [x0, y0, x1, y1], proj3857, grid);
    expect(tile.width).toBe(grid);
    for (let j = 0; j < grid; ++j) {
      for (let i = 0; i < grid; ++i) {
        const x = x0 + (i / (grid - 1)) * (x1 - x0);
        const y = y1 - (j / (grid - 1)) * (y1 - y0);
        const lon = (x / 20037508.342789244) * 180;
        const lat = (Math.atan(Math.exp(y / 6378137)) * 2 - Math.PI / 2) * (180 / Math.PI);
        expect(tile.data[j * grid + i]).toBeCloseTo(lon + 2 * lat, 3);
      }
    }
    expect(tile.minElevation).toBeLessThan(tile.maxElevation);
  });

  it('fills voids and applies scale/offset', () => {
    const raster: ElevationRaster = {data: [-9999, -9999, -9999, -9999], width: 2, height: 2, extent: [0, 0, 2, 2], noData: -9999};
    const t = sampleRasterToTile(raster, proj3857, [0, 0, 0], [0, 0, 2, 2], proj3857, 3, {fillValue: 7});
    expect(Array.from(t.data).every((v) => v === 7)).toBe(true);
    const t2 = sampleRasterToTile({...raster, data: [1, 1, 1, 1]}, proj3857, [0, 0, 0], [0, 0, 2, 2], proj3857, 3, {scale: 2, offset: 1});
    expect(t2.minElevation).toBe(3);
  });
});

describe('DTMRaster / DTMEsriAsciiGrid', () => {
  const grid = createXYZ({projection: proj3857, maxZoom: 6});
  const tileCoord = [2, 2, 1];
  const ext = grid.getTileCoordExtent(tileCoord);
  const n = 8;
  const cell = (ext[2] - ext[0]) / n;
  // value = column index * 10 + row index (cell centres)
  const rows: string[] = [];
  for (let r = 0; r < n; ++r) {
    rows.push(Array.from({length: n}, (_, c) => c * 10 + r).join(' '));
  }
  const ascii = `ncols ${n}\nnrows ${n}\nxllcorner ${ext[0]}\nyllcorner ${ext[1]}\ncellsize ${cell}\nNODATA_value -9999\n${rows.join('\n')}\n`;

  it('DTMRaster returns known values and null outside the data', async () => {
    const data = new Float32Array(n * n);
    for (let r = 0; r < n; ++r) for (let c = 0; c < n; ++c) data[r * n + c] = c * 10 + r;
    const source = new DTMRaster({raster: {data, width: n, height: n, extent: ext}, projection: proj3857, maxZoom: 6});
    expect(source.getState()).toBe('ready');
    const tile = (await source.loadElevationTile(tileCoord, proj3857, 5))!;
    expect(tile.width).toBe(5);
    expect(tile.data[0]).toBeCloseTo(0, 5); // north-west corner = cell (0, 0)
    expect(tile.data[4]).toBeCloseTo(70, 5); // north-east
    expect(tile.data[20]).toBeCloseTo(7, 5); // south-west
    expect(tile.data[24]).toBeCloseTo(77, 5);
    expect(tile.data[12]).toBeCloseTo(38.5, 5); // centre between cells (3,3)/(4,4)
    expect(await source.loadElevationTile([2, 0, 0], proj3857, 5)).toBeNull();
    // a deeper child tile samples the same raster
    const child = (await source.loadElevationTile([3, 4, 2], proj3857, 3))!;
    expect(child.data[0]).toBeCloseTo(0, 5);
    expect(child.data[8]).toBeCloseTo(38.5, 5);
  });

  it('DTMEsriAsciiGrid loads text with a projection', async () => {
    const source = new DTMEsriAsciiGrid({text: ascii, projection: 'EPSG:3857', maxZoom: 6});
    expect(source.getState()).toBe('loading');
    await source.ready();
    expect(source.getState()).toBe('ready');
    expect(source.getExtent()).toEqual(ext);
    const tile = (await source.loadElevationTile(tileCoord, proj3857, 5))!;
    expect(tile.data[24]).toBeCloseTo(77, 5);
    expect(tile.maxElevation).toBeCloseTo(77, 5);
  });

  it('DTMEsriAsciiGrid defaults to EPSG:4326 for degrees and errors otherwise', async () => {
    const deg = new DTMEsriAsciiGrid({arrayBuffer: new TextEncoder().encode('ncols 2\nnrows 2\nxllcorner 10\nyllcorner 40\ncellsize 0.001\n1 2\n3 4').buffer as ArrayBuffer});
    await deg.ready();
    expect(deg.getProjection()!.getCode()).toBe('EPSG:4326');
    const maxZ = deg.getMaxZoom(proj3857);
    expect(maxZ).toBeGreaterThan(9);
    expect(maxZ).toBeLessThan(15);
    const metric = new DTMEsriAsciiGrid({text: ascii});
    await expect(metric.ready()).rejects.toThrow(/projection/);
    expect(metric.getState()).toBe('error');
  });

  it('DTMFlat returns a constant 2x2 tile', async () => {
    const flat = new DTMFlat({elevation: 123});
    const tile = (await flat.loadElevationTile([3, 1, 1], proj3857, 65))!;
    expect([tile.width, tile.height]).toEqual([2, 2]);
    expect(Array.from(tile.data)).toEqual([123, 123, 123, 123]);
    expect(tile.extent).toEqual(flat.getTileGrid(proj3857).getTileCoordExtent([3, 1, 1]));
  });

  it('is abort aware', async () => {
    const source = new DTMEsriAsciiGrid({text: ascii, projection: 'EPSG:3857', maxZoom: 6});
    const ac = new AbortController();
    ac.abort();
    await expect(source.loadElevationTile(tileCoord, proj3857, 5, ac.signal)).rejects.toThrow();
  });
});
