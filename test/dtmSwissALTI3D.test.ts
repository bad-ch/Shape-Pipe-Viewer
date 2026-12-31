import {afterEach, describe, expect, it, vi} from 'vitest';
import {writeArrayBuffer} from 'geotiff';
import {get, transform} from '../src/proj';
import DTMFlat from '../src/source/DTMFlat';
import DTMSwissALTI3D from '../src/source/DTMSwissALTI3D';
import {createXYZ} from '../src/tilegrid';

const proj3857 = get('EPSG:3857')!;
const grid = createXYZ({projection: proj3857, maxZoom: 22});

/** A 1 km file at 2 m (coarsened to 100 m cells) with a constant height. */
function cellTiff(east: number, north: number, height: number): ArrayBuffer {
  return writeArrayBuffer(new Float32Array(100).fill(height), {
    width: 10,
    height: 10,
    ModelPixelScale: [100, 100, 0],
    ModelTiepoint: [0, 0, 0, east * 1000, (north + 1) * 1000, 0],
    GTRasterTypeGeoKey: 1,
    GTModelTypeGeoKey: 1,
    ProjectedCSTypeGeoKey: 2056,
    GDAL_NODATA: '-9999',
  });
}

/** Catalog with the cells 2600-1199 (height 500, two survey years) and, on the next page, 2601-1199 (height 700). */
function mockServer() {
  const files: Record<string, ArrayBuffer> = {
    'https://x.test/old_2_2056_5728.tif': cellTiff(2600, 1199, 1),
    'https://x.test/a_2_2056_5728.tif': cellTiff(2600, 1199, 500),
    'https://x.test/b_2_2056_5728.tif': cellTiff(2601, 1199, 700),
  };
  const item = (id: string, name: string) => ({
    id,
    assets: {a: {href: `https://x.test/${name}_0.5_2056_5728.tif`}, b: {href: `https://x.test/${name}_2_2056_5728.tif`}},
  });
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith('https://stac.test/items')) {
      const next = url.includes('page=2');
      return Response.json({
        features: next
          ? [item('swissalti3d_2019_2601-1199', 'b')]
          : [item('swissalti3d_2021_2600-1199', 'a'), item('swissalti3d_2019_2600-1199', 'old')],
        links: next ? [] : [{rel: 'next', href: url + '&page=2'}],
      });
    }
    const file = files[url];
    if (!file) return new Response(null, {status: 404});
    const range = /bytes=(\d+)-(\d*)/.exec(new Headers(init?.headers).get('Range') ?? '');
    if (!range) return new Response(file.slice(0));
    const start = +range[1];
    const end = Math.min(range[2] ? +range[2] : file.byteLength - 1, file.byteLength - 1);
    return new Response(file.slice(start, end + 1), {status: 206, headers: {'Content-Range': `bytes ${start}-${end}/${file.byteLength}`}});
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

/** Tile coordinate at `z` around an LV95 position. */
function tileAt(x: number, y: number, z: number): number[] {
  return grid.getTileCoordForCoordAndZ(transform([x, y], 'EPSG:2056', 'EPSG:3857'), z);
}

afterEach(() => vi.unstubAllGlobals());

describe('DTMSwissALTI3D', () => {
  const create = (options = {}) => new DTMSwissALTI3D({stacUrl: 'https://stac.test/items', pool: null, ...options});

  it('mosaics the newest files listed by the catalog', async () => {
    const mock = mockServer();
    const source = create();
    // ~300 m wide tile on the border between the two cells
    const tile = (await source.loadElevationTile(tileAt(2601000, 1199500, 17), proj3857, 9))!;
    expect(tile.minElevation).toBe(500);
    expect(tile.maxElevation).toBe(700);
    const stacRequests = mock.mock.calls.filter(([u]) => String(u).startsWith('https://stac.test')).length;
    await source.loadElevationTile(tileAt(2600500, 1199500, 17), proj3857, 9);
    expect(mock.mock.calls.filter(([u]) => String(u).startsWith('https://stac.test')).length).toBe(stacRequests);
  });

  it('fills what has no file from the fallback', async () => {
    mockServer();
    const source = create({fallback: new DTMFlat({elevation: 42})});
    const tile = (await source.loadElevationTile(tileAt(2600000, 1199500, 17), proj3857, 9))!;
    expect(tile.minElevation).toBe(42);
    expect(tile.maxElevation).toBe(500);
  });

  it('leaves coarse tiles and tiles abroad to the fallback without requests', async () => {
    const mock = mockServer();
    const source = create({fallback: new DTMFlat({elevation: 42})});
    for (const coord of [tileAt(2600500, 1199500, 8), grid.getTileCoordForCoordAndZ([0, 0], 15)]) {
      expect((await source.loadElevationTile(coord, proj3857, 9))!.maxElevation).toBe(42);
    }
    expect(await create().loadElevationTile(tileAt(2600500, 1199500, 8), proj3857, 9)).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });

  it('refines down to about its resolution', () => {
    expect(create().getMaxZoom(proj3857)).toBeLessThan(create({resolution: 0.5}).getMaxZoom(proj3857));
  });
});
