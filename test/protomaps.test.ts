import {readFileSync} from 'node:fs';
import {afterEach, describe, expect, it, vi} from 'vitest';
import MVT from '../src/format/MVT';
import Protomaps, {ATTRIBUTION} from '../src/source/Protomaps';
import {fromLonLat, get as getProjection} from '../src/proj';

const archive = readFileSync(new URL('../examples/data/sample-protomaps.pmtiles', import.meta.url));

/** A server which answers the range requests of the sample archive. */
function mockServer(body: Uint8Array = archive) {
  const ranges: string[] = [];
  vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
    if (String(input) !== 'https://p.test/sample.pmtiles') return new Response('not found', {status: 404});
    const range = new Headers(init?.headers).get('range')!;
    ranges.push(range);
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(range)!;
    return new Response(new Uint8Array(body.subarray(Number(start), Number(end) + 1)), {status: 206});
  });
  return ranges;
}

const settled = (source: Protomaps) =>
  new Promise<void>((resolve) => source.on('change', () => source.getState() !== 'loading' && resolve()));

/** `[z, x, y]` of the tile at a position. */
function tileAt(lon: number, lat: number, z: number): number[] {
  const x = Math.floor(((lon + 180) / 360) * 2 ** z);
  const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);
  return [z, x, y];
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Protomaps source', () => {
  it('takes zoom levels and extent from the archive', async () => {
    mockServer();
    const source = new Protomaps({url: 'https://p.test/sample.pmtiles'});
    expect(source.getState()).toBe('loading');
    await settled(source);
    expect(source.getState()).toBe('ready');
    expect(source.getAttributions()).toBe(ATTRIBUTION);
    const grid = source.getTileGrid()!;
    expect(grid.getMinZoom()).toBe(0);
    expect(grid.getResolutions()).toHaveLength(16);
    expect(grid.getTileSize(0)).toEqual([512, 512]);
    const [minX, minY, maxX, maxY] = source.getExtent()!;
    const [x, y] = fromLonLat([7.86, 46.686]);
    expect(minX < x && x < maxX && minY < y && y < maxY).toBe(true);
  });

  it('reads the tiles of the archive with range requests', async () => {
    const ranges = mockServer();
    const source = new Protomaps({url: 'https://p.test/sample.pmtiles', format: new MVT({layers: ['roads', 'water']})});
    await settled(source);
    const coord = tileAt(7.86, 46.686, 14);
    const features = await source.loadVectorTile(coord);
    expect(features.length).toBeGreaterThan(0);
    expect(new Set(features.map((f) => f.get('layer')))).toEqual(new Set(['roads', 'water']));
    const extent = source.getTileGrid()!.getTileCoordExtent(coord);
    const [fx, fy] = features[0].getGeometry()!.getExtent();
    // tile features may stick out by the buffer of the tile
    const buffer = (extent[2] - extent[0]) / 8;
    expect(fx).toBeGreaterThan(extent[0] - buffer);
    expect(fy).toBeGreaterThan(extent[1] - buffer);
    expect(ranges.every((r) => r.startsWith('bytes='))).toBe(true);
  });

  it('has no features outside of the archive', async () => {
    mockServer();
    const source = new Protomaps({url: 'https://p.test/sample.pmtiles'});
    await settled(source);
    const coord = tileAt(-105, 40, 14);
    expect(await source.loadVectorTile(coord)).toEqual([]);
    expect(source.getTile(coord[0], coord[1], coord[2], 1, getProjection('EPSG:3857')!).getState()).toBe(2);
  });

  it('reports a missing archive as error', async () => {
    mockServer();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const source = new Protomaps({url: 'https://p.test/missing.pmtiles'});
    await settled(source);
    expect(source.getState()).toBe('error');
  });
});
