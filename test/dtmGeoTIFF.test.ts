import {afterEach, describe, expect, it, vi} from 'vitest';
import proj4 from 'proj4';
import {writeArrayBuffer} from 'geotiff';
import {fromLonLat, get, transform} from '../src/proj';
import {register} from '../src/proj/proj4';
import DTMGeoTIFF from '../src/source/DTMGeoTIFF';
import DTMGeoTIFFTile from '../src/source/DTMGeoTIFFTile';
import {createXYZ} from '../src/tilegrid';

const proj3857 = get('EPSG:3857')!;

type WriteOptions = {x: number; y: number; px: number; py?: number; epsg: number; geographic?: boolean; noData?: string};

function makeTiff(values: Float32Array, width: number, height: number, o: WriteOptions): ArrayBuffer {
  return writeArrayBuffer(values, {
    width,
    height,
    ModelPixelScale: [o.px, o.py ?? o.px, 0],
    ModelTiepoint: [0, 0, 0, o.x, o.y, 0],
    GTRasterTypeGeoKey: 1,
    GTModelTypeGeoKey: o.geographic ? 2 : 1,
    ...(o.geographic ? {GeographicTypeGeoKey: o.epsg} : {ProjectedCSTypeGeoKey: o.epsg}),
    ...(o.noData ? {GDAL_NODATA: o.noData} : {}),
  });
}

function lonLatOf(x: number, y: number): [number, number] {
  return [(x / 20037508.342789244) * 180, (Math.atan(Math.exp(y / 6378137)) * 2 - Math.PI / 2) * (180 / Math.PI)];
}

describe('DTMGeoTIFF', () => {
  // 8 x 8 degrees, lon 10..18, lat 40..48; value = lon * 10 + lat at the cell centre
  const n = 8;
  const values = new Float32Array(n * n);
  for (let r = 0; r < n; ++r) for (let c = 0; c < n; ++c) values[r * n + c] = (10 + c + 0.5) * 10 + (48 - r - 0.5);
  const buffer = makeTiff(values, n, n, {x: 10, y: 48, px: 1, epsg: 4326, geographic: true, noData: '-9999'});
  const grid = createXYZ({projection: proj3857, maxZoom: 14});

  it('reads metadata and samples a tile reprojected to EPSG:3857', async () => {
    const source = new DTMGeoTIFF({arrayBuffer: buffer, maxZoom: 12});
    expect(source.getState()).toBe('loading');
    await source.ready();
    expect(source.getState()).toBe('ready');
    expect(source.getProjection()!.getCode()).toBe('EPSG:4326');
    expect(source.getExtent()).toEqual([10, 40, 18, 48]);
    const coarse = new DTMGeoTIFF({arrayBuffer: buffer});
    await coarse.ready();
    expect(coarse.getMaxZoom(proj3857)).toBeLessThan(8); // coarse 1 degree cells

    const tileCoord = grid.getTileCoordForCoordAndZ(fromLonLat([14, 44]), 6);
    const extent = grid.getTileCoordExtent(tileCoord);
    const size = 9;
    const tile = (await source.loadElevationTile(tileCoord, proj3857, size))!;
    expect(tile.width).toBe(size);
    for (let j = 0; j < size; ++j) {
      for (let i = 0; i < size; ++i) {
        const x = extent[0] + (i / (size - 1)) * (extent[2] - extent[0]);
        const y = extent[3] - (j / (size - 1)) * (extent[3] - extent[1]);
        const [lon, lat] = lonLatOf(x, y);
        expect(tile.data[j * size + i]).toBeCloseTo(lon * 10 + lat, 2);
      }
    }
  });

  it('returns null for tiles outside the data', async () => {
    const source = new DTMGeoTIFF({arrayBuffer: buffer, maxZoom: 12});
    expect(await source.loadElevationTile(grid.getTileCoordForCoordAndZ(fromLonLat([-100, 10]), 6), proj3857, 9)).toBeNull();
  });

  it('treats the nodata value as void (not interpolated)', async () => {
    const v = new Float32Array(values);
    for (let r = 0; r < n; ++r) for (let c = 0; c < 4; ++c) v[r * n + c] = -9999;
    const source = new DTMGeoTIFF({arrayBuffer: makeTiff(v, n, n, {x: 10, y: 48, px: 1, epsg: 4326, geographic: true, noData: '-9999'}), fillValue: -1, maxZoom: 12});
    const tile = (await source.loadElevationTile(grid.getTileCoordForCoordAndZ(fromLonLat([12, 44]), 8), proj3857, 5))!;
    expect(Array.from(tile.data).every((x) => x === -1)).toBe(true);
    const mixed = (await source.loadElevationTile(grid.getTileCoordForCoordAndZ(fromLonLat([14, 44]), 6), proj3857, 9))!;
    expect(mixed.minElevation).toBe(-1);
    expect(mixed.data.every((x) => x === -1 || x > 100)).toBe(true);
  });

  it('decimates windows that are much larger than the tile resolution', async () => {
    const m = 64;
    const v = new Float32Array(m * m);
    for (let r = 0; r < m; ++r) for (let c = 0; c < m; ++c) v[r * m + c] = 10 + (c + 0.5) * 0.25; // = lon
    const source = new DTMGeoTIFF({arrayBuffer: makeTiff(v, m, m, {x: 10, y: 50, px: 0.25,     epsg: 4326, geographic: true}), maxZoom: 12});
    const tileCoord = grid.getTileCoordForCoordAndZ(fromLonLat([18, 42]), 5);
    const extent = grid.getTileCoordExtent(tileCoord);
    const tile = (await source.loadElevationTile(tileCoord, proj3857, 5))!;
    for (let i = 0; i < 5; ++i) {
      const lon = lonLatOf(extent[0] + (i / 4) * (extent[2] - extent[0]), extent[3])[0];
      expect(Math.abs(tile.data[2 * 5 + i] - Math.min(Math.max(lon, 10.125), 25.875))).toBeLessThan(1);
    }
  });

  it('assembles windows from cached decoded blocks and decodes each block once', async () => {
    const m = 40;
    const v = new Float32Array(m * m);
    for (let r = 0; r < m; ++r) for (let c = 0; c < m; ++c) v[r * m + c] = r * 1000 + c;
    // odd block sizes so that windows straddle block borders (the test file itself is a single strip)
    class SmallBlocks extends DTMGeoTIFF {
      protected override blockSize_(): [number, number] {
        return [7, 5];
      }
    }
    const source = new SmallBlocks({arrayBuffer: makeTiff(v, m, m, {x: 0, y: 40, px: 1, epsg: 3857}), pool: null});
    await source.ready();
    const image = (source as any).levels_[0].image;
    const spy = vi.spyOn(image, 'readRasters');
    const read = (e: number[]) => (source as any).readWindow_(e, 9);
    const a = await read([3, 21, 19, 38]); // pixel cols 3..19, rows 2..19
    expect(a.width).toBe(16);
    expect(a.height).toBe(17);
    for (let r = 0; r < a.height; ++r) for (let c = 0; c < a.width; ++c) expect(a.data[r * a.width + c]).toBe((r + 2) * 1000 + c + 3);
    const calls = spy.mock.calls.length;
    expect(calls).toBe(3 * 4); // block cols 0..2, block rows 0..3
    await read([4, 22, 20, 37]);
    expect(spy.mock.calls.length).toBe(calls); // all blocks cached
  });

  it('reads UTM data through proj4 and derives the CRS from the GeoKeys', async () => {
    proj4.defs('EPSG:32632', '+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs');
    register(proj4);
    // 100 m cells; value = (easting + northing) / 100 at the cell centre
    const m = 100;
    const v = new Float32Array(m * m);
    const x0 = 500000;
    const y0 = 5000000;
    for (let r = 0; r < m; ++r) for (let c = 0; c < m; ++c) v[r * m + c] = (x0 + (c + 0.5) * 100 + (y0 - (r + 0.5) * 100)) / 100;
    const source = new DTMGeoTIFF({arrayBuffer: makeTiff(v, m, m, {x: x0, y: y0, px: 100, epsg: 32632}), maxZoom: 14});
    await source.ready();
    expect(source.getProjection()!.getCode()).toBe('EPSG:32632');
    const center = transform([x0 + 5000, y0 - 5000], 'EPSG:32632', 'EPSG:3857');
    const tileCoord = grid.getTileCoordForCoordAndZ(center, 13);
    const extent = grid.getTileCoordExtent(tileCoord);
    const size = 5;
    const tile = (await source.loadElevationTile(tileCoord, proj3857, size))!;
    for (let j = 1; j < size - 1; ++j) {
      for (let i = 1; i < size - 1; ++i) {
        const p = transform([extent[0] + (i / (size - 1)) * (extent[2] - extent[0]), extent[3] - (j / (size - 1)) * (extent[3] - extent[1])], 'EPSG:3857', 'EPSG:32632');
        expect(tile.data[j * size + i]).toBeCloseTo((p[0] + p[1]) / 100, 2);
      }
    }
  });

  it('goes into the error state for an unknown CRS', async () => {
    const bad = new DTMGeoTIFF({arrayBuffer: makeTiff(values, n, n, {x: 0, y: 8, px: 1, epsg: 27700})});
    await expect(bad.ready()).rejects.toThrow(/27700/);
    expect(bad.getState()).toBe('error');
    await expect(bad.loadElevationTile([1, 0, 0], proj3857, 5)).rejects.toThrow();
  });
});

describe('DTMGeoTIFFTile', () => {
  afterEach(() => vi.unstubAllGlobals());

  const tileGrid = createXYZ({projection: proj3857, maxZoom: 3, tileSize: 256});
  const requested: string[] = [];

  // z=1 tiles 16x16 px; value = (x + y) / 10000 in Web Mercator metres at the cell centre
  const serve = (url: string): Response => {
    requested.push(url);
    const m = /\/(\d+)\/(\d+)\/(\d+)\.tif$/.exec(url);
    if (!m) return new Response(null, {status: 404});
    const coord = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (coord[0] !== 1 || coord[1] === 0) return new Response(null, {status: 404});
    const e = tileGrid.getTileCoordExtent(coord);
    const size = 16;
    const cell = (e[2] - e[0]) / size;
    const v = new Float32Array(size * size);
    for (let r = 0; r < size; ++r) for (let c = 0; c < size; ++c) v[r * size + c] = (e[0] + (c + 0.5) * cell + e[3] - (r + 0.5) * cell) / 10000;
    return new Response(makeTiff(v, size, size, {x: e[0], y: e[3], px: cell, epsg: 3857}));
  };

  it('fetches tiles, samples them and resamples the ancestor beyond maxZoom', async () => {
    vi.stubGlobal('fetch', async (url: string) => serve(url));
    const source = new DTMGeoTIFFTile({url: 'https://x.test/{z}/{x}/{y}.tif', maxZoom: 1, tileGrid});

    const direct = (await source.loadElevationTile([1, 1, 0], proj3857, 5))!;
    const e1 = tileGrid.getTileCoordExtent([1, 1, 0]);
    expect(direct.extent).toEqual(e1);
    expect(direct.data[2 * 5 + 2]).toBeCloseTo(((e1[0] + e1[2]) / 2 + (e1[1] + e1[3]) / 2) / 10000, 2);

    const deep = (await source.loadElevationTile([2, 2, 1], proj3857, 9))!;
    const e2 = tileGrid.getTileCoordExtent([2, 2, 1]);
    for (let j = 1; j < 8; ++j) {
      for (let i = 1; i < 8; ++i) {
        const x = e2[0] + (i / 8) * (e2[2] - e2[0]);
        const y = e2[3] - (j / 8) * (e2[3] - e2[1]);
        expect(deep.data[j * 9 + i]).toBeCloseTo((x + y) / 10000, 2);
      }
    }
    expect(requested.filter((u) => u.endsWith('/1/1/0.tif')).length).toBe(1); // cached / shared
  });

  it('returns null for missing tiles and supports {-y}', async () => {
    vi.stubGlobal('fetch', async (url: string) => serve(url));
    const source = new DTMGeoTIFFTile({url: 'https://x.test/{z}/{x}/{-y}.tif', maxZoom: 1, tileGrid});
    expect(source.getTileUrl([1, 1, 0], proj3857)).toBe('https://x.test/1/1/1.tif');
    expect(await new DTMGeoTIFFTile({url: 'https://x.test/{z}/{x}/{y}.tif', maxZoom: 1}).loadElevationTile([1, 0, 0], proj3857, 5)).toBeNull();
  });

  it('samples deeper terrain tiles from an ancestor that has a pixel per vertex, and joins its request', async () => {
    vi.stubGlobal('fetch', async (url: string) => serve(url));
    // 16 px data tiles, 5 vertices: an ancestor two levels up still has 4 pixels across the terrain tile
    const grid16 = createXYZ({projection: proj3857, maxZoom: 3, tileSize: 16});
    const source = new DTMGeoTIFFTile({url: 'https://x.test/{z}/{x}/{y}.tif', maxZoom: 3, tileGrid: grid16, pool: null});
    expect(source.getDataZoom(3, grid16, 5)).toBe(1);
    expect(source.getLoadKey([3, 5, 2], proj3857, 5)).toBe('https://x.test/1/1/0.tif');
    expect(source.getLoadKey([3, 6, 3], proj3857, 5)).toBe(source.getLoadKey([3, 5, 2], proj3857, 5));
    const tile = (await source.loadElevationTile([3, 5, 2], proj3857, 5))!;
    const e = grid16.getTileCoordExtent([3, 5, 2]);
    expect(tile.data[2 * 5 + 2]).toBeCloseTo(((e[0] + e[2]) / 2 + (e[1] + e[3]) / 2) / 10000, 2);
    expect(requested.some((u) => /\/[23]\//.test(u))).toBe(false);
    // the ancestor is missing on the server (z1 x=0 → 404): falls back to finer levels
    requested.length = 0;
    expect(await source.loadElevationTile([3, 1, 2], proj3857, 5)).toBeNull();
    expect(requested).toEqual(['https://x.test/1/0/0.tif', 'https://x.test/2/0/1.tif', 'https://x.test/3/1/2.tif']);
  });

  it('honours tileUrlFunction and headers', async () => {
    const seen: {url: string; headers: unknown}[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      seen.push({url, headers: init?.headers});
      return serve(url);
    });
    const source = new DTMGeoTIFFTile({tileUrlFunction: ([z, x, y]) => `https://y.test/${z}/${x}/${y}.tif`, maxZoom: 1, headers: {Authorization: 'k'}});
    expect(await source.loadElevationTile([1, 1, 1], proj3857, 3)).not.toBeNull();
    expect(seen).toContainEqual({url: 'https://y.test/1/1/1.tif', headers: {Authorization: 'k'}});
    expect(() => new DTMGeoTIFFTile({})).toThrow();
  });
});
