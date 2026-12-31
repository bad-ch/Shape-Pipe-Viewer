import {afterEach, describe, expect, it, vi} from 'vitest';
import {writeArrayBuffer} from 'geotiff';
import COG from '../src/source/COG';

/** A 256×256 RGB image in UTM 32N; red = column, green = row, the left half of the first row is nodata (0). */
function makeTiff(size: number, pixel: number): ArrayBuffer {
  const values = new Uint8Array(size * size * 3);
  for (let r = 0; r < size; ++r) {
    for (let c = 0; c < size; ++c) {
      if (r === 0 && c < size / 2) continue;
      values.set([(c * 256) / size, (r * 256) / size, 7], (r * size + c) * 3);
    }
  }
  return writeArrayBuffer(values, {
    width: size,
    height: size,
    ModelPixelScale: [pixel, pixel, 0],
    ModelTiepoint: [0, 0, 0, 600000, 5200000, 0],
    GTRasterTypeGeoKey: 1,
    GTModelTypeGeoKey: 1,
    ProjectedCSTypeGeoKey: 32632,
    GDAL_NODATA: '0',
  });
}

/** Serves files like a web server with range support (or without: always `200` and the whole file). */
function serve(files: Record<string, ArrayBuffer>, ranges = true) {
  const requests: Array<{url: string; range: string | null; status: number}> = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const file = files[String(url)];
    const range = new Headers(init?.headers).get('Range');
    const match = /bytes=(\d+)-(\d+)/.exec(range ?? '');
    let response: Response;
    if (!file) {
      response = new Response(null, {status: 404});
    } else if (ranges && match) {
      const from = Number(match[1]);
      const to = Math.min(Number(match[2]), file.byteLength - 1);
      response = new Response(file.slice(from, to + 1), {status: 206, headers: {'Content-Range': `bytes ${from}-${to}/${file.byteLength}`}});
    } else {
      response = new Response(file, {status: 200});
    }
    requests.push({url: String(url), range, status: response.status});
    return response;
  });
  return requests;
}

const URL = 'https://host/image.tif';
const rgba = (data: Uint8ClampedArray, width: number, x: number, y: number) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));

describe('COG', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads tiles with range requests, from the overview of the grid level', async () => {
    const requests = serve({[URL]: makeTiff(256, 10), [URL + '.ovr']: makeTiff(128, 20)});
    const source = new COG({url: URL, overviewUrls: [URL + '.ovr'], pool: null, blockSize: 4096});
    expect(source.getState()).toBe('loading');
    await source.ready();
    expect(source.getState()).toBe('ready');
    expect(source.getProjection()!.getCode()).toBe('EPSG:32632');
    expect(source.getExtent()).toEqual([600000, 5197440, 602560, 5200000]);
    const grid = source.getTileGrid()!;
    expect(grid.getResolutions()).toEqual([20, 10]);

    // strips are read in 512 px tiles: the image fills the upper left quarter of the finest one
    const fine = (await source.readTile([1, 0, 0]))!;
    expect([fine.width, fine.height, fine.x, fine.y, fine.dw, fine.dh]).toEqual([256, 256, 0, 0, 256, 256]);
    expect(rgba(fine.data, 256, 200, 100)).toEqual([200, 100, 7, 255]);
    expect(rgba(fine.data, 256, 10, 0)).toEqual([0, 0, 0, 0]); // nodata is transparent

    const coarse = (await source.readTile([0, 0, 0]))!;
    expect(coarse.width).toBe(128);
    expect(rgba(coarse.data, 128, 100, 50)).toEqual([200, 100, 7, 255]);

    expect(await source.readTile([1, 1, 0])).toBeNull();
    expect(source.getTile(1, 1, 0).getState()).toBe(4); // empty: outside, nothing to read
    expect(requests.length).toBeGreaterThan(1);
    expect(requests.every((r) => r.range && r.status === 206)).toBe(true);
  });

  it('stretches the chosen bands between min and max', async () => {
    serve({[URL]: makeTiff(256, 10)});
    const source = new COG({url: URL, pool: null, bands: [1], min: 0, max: 127.5, noDataValue: null});
    await source.ready();
    const tile = (await source.readTile([0, 0, 0]))!;
    expect(rgba(tile.data, 256, 3, 50)).toEqual([100, 100, 100, 255]);
    expect(rgba(tile.data, 256, 3, 200)).toEqual([255, 255, 255, 255]);
  });

  it('refuses a server without range support', async () => {
    serve({[URL]: makeTiff(256, 10)}, false);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const source = new COG({url: URL, pool: null});
    await expect(source.ready()).rejects.toThrow();
    expect(source.getState()).toBe('error');
  });
});
