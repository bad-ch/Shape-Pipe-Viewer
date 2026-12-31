import {afterEach, describe, expect, it, vi} from 'vitest';
import TileLayer from '../src/layer/Tile';
import ImageLayer from '../src/layer/Image';
import XYZ from '../src/source/XYZ';
import ImageWMS from '../src/source/ImageWMS';
import {get as getProjection} from '../src/proj';
import {fakeContext} from './ogc-helpers';
import {fetchOk} from '../src/net';

const p3857 = getProjection('EPSG:3857')!;
const W = 20037508.342789244;
const image = (name: string) => ({width: 256, height: 256, name}) as any;

/** Stubs OffscreenCanvas with recording contexts; returns the created canvases. */
function stubOffscreenCanvas() {
  const created: Array<{canvas: any; calls: any[][]}> = [];
  class FakeCanvas {
    ctx: any;
    calls: any[][];
    constructor(
      public width: number,
      public height: number,
    ) {
      const f = fakeContext(width, height, this);
      this.ctx = f.ctx;
      this.calls = f.calls;
      created.push({canvas: this, calls: f.calls});
    }
    getContext() {
      return this.ctx;
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  return created;
}

afterEach(() => vi.unstubAllGlobals());

const base = (ctx: any, extra: object = {}) => ({ctx, extent: [-W, -W, W, W], projection: p3857, width: 512, height: 512, resolution: (2 * W) / 512, pixelRatio: 1, ...extra});

describe('TileLayer.drawTo', () => {
  it('paints the tiles of the selected zoom level at their pixel positions', async () => {
    const seen: string[] = [];
    const source = new XYZ({url: 'https://t.test/{z}/{x}/{y}.png', tileLoadFunction: (tile, src) => (seen.push(src), tile.setImage(image(src)))});
    const layer = new TileLayer({source});
    expect(layer.isDrapeable()).toBe(true);
    const {ctx, calls} = fakeContext(512, 512);
    await layer.drawTo(base(ctx) as any);
    expect(seen.sort()).toEqual(['https://t.test/1/0/0.png', 'https://t.test/1/0/1.png', 'https://t.test/1/1/0.png', 'https://t.test/1/1/1.png']);
    const draws = calls.filter((c) => c[0] === 'drawImage');
    expect(draws).toHaveLength(4);
    const byName = Object.fromEntries(draws.map((d) => [d[1].name, d.slice(6)]));
    expect(byName['https://t.test/1/0/0.png']).toEqual([0, 0, 256, 256]);
    expect(byName['https://t.test/1/1/1.png']).toEqual([256, 256, 256, 256]);
  });

  it('wraps x beyond the world and skips rows outside of it', async () => {
    const seen: string[] = [];
    const source = new XYZ({url: 'https://t.test/{z}/{x}/{y}.png', tileLoadFunction: (tile, src) => (seen.push(src), tile.setImage(image(src)))});
    const {ctx, calls} = fakeContext(512, 512);
    await new TileLayer({source}).drawTo(base(ctx, {extent: [W, -W, 3 * W, W]}) as any);
    expect(new Set(seen)).toEqual(new Set(['https://t.test/1/0/0.png', 'https://t.test/1/0/1.png', 'https://t.test/1/1/0.png', 'https://t.test/1/1/1.png']));
    const draws = calls.filter((c) => c[0] === 'drawImage');
    expect(draws).toHaveLength(4);
    // tile column 2 is drawn from the wrapped column 0 at the left edge
    expect(draws.find((d) => d[1].name === 'https://t.test/1/0/0.png')!.slice(6)).toEqual([0, 0, 256, 256]);
    await new TileLayer({source}).drawTo(base(ctx, {extent: [-W, W + 1e6, W, W + 3e6]}) as any);
    expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(4);
  });

  it('falls back to a lower zoom tile (clipped) when a tile fails', async () => {
    const source = new XYZ({
      url: 'https://t.test/{z}/{x}/{y}.png',
      tileLoadFunction: (tile, src) => {
        if (src.endsWith('/1/1/1.png')) throw new Error('404');
        tile.setImage(image(src));
      },
    });
    const {ctx, calls} = fakeContext(512, 512);
    await new TileLayer({source}).drawTo(base(ctx) as any);
    const draws = calls.filter((c) => c[0] === 'drawImage');
    expect(draws).toHaveLength(4);
    expect(draws[0][1].name).toBe('https://t.test/0/0/0.png');
    expect(draws[0].slice(6)).toEqual([0, 0, 512, 512]);
    expect(calls.filter((c) => c[0] === 'rect')[0].slice(1).map(Math.round)).toEqual([256, 256, 256, 256]);
    const strict = new TileLayer({source, useInterimTilesOnError: false});
    const {ctx: ctx2, calls: calls2} = fakeContext(512, 512);
    await strict.drawTo(base(ctx2) as any);
    expect(calls2.filter((c) => c[0] === 'drawImage')).toHaveLength(3);
  });

  it('blends the layer once through an intermediate canvas when opacity < 1', async () => {
    const created = stubOffscreenCanvas();
    const source = new XYZ({url: 'https://t.test/{z}/{x}/{y}.png', tileLoadFunction: (tile) => tile.setImage(image('x'))});
    const {ctx, calls, props} = fakeContext(512, 512);
    props.globalAlpha = 0.5;
    await new TileLayer({source}).drawTo(base(ctx) as any);
    expect(created).toHaveLength(1);
    expect(created[0].calls.filter((c) => c[0] === 'drawImage')).toHaveLength(4);
    expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(1);
  });

  it('reprojects tiles of another projection through a mosaic', async () => {
    const created = stubOffscreenCanvas();
    const source = new XYZ({url: 'https://t.test/{z}/{x}/{y}.png', projection: 'EPSG:4326', tileLoadFunction: (tile) => tile.setImage(image('x'))});
    const {ctx, calls} = fakeContext(256, 256);
    const extent = [1113194.9, 6446275.8, 1224514.4, 6557595.4];
    await new TileLayer({source}).drawTo({ctx, extent, projection: p3857, width: 256, height: 256, resolution: (extent[2] - extent[0]) / 256, pixelRatio: 1});
    expect(created).toHaveLength(1);
    expect(created[0].calls.filter((c) => c[0] === 'drawImage').length).toBeGreaterThan(0);
    expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(2 * 16 * 16);
  });

  it('propagates aborts and ignores sources that are not ready', async () => {
    const source = new XYZ({url: 'https://t.test/{z}/{x}/{y}.png', tileLoadFunction: () => new Promise(() => {})});
    const ac = new AbortController();
    const {ctx} = fakeContext(512, 512);
    const p = new TileLayer({source}).drawTo(base(ctx, {signal: ac.signal}) as any);
    ac.abort();
    await expect(p).rejects.toMatchObject({name: 'AbortError'});
    const empty = new TileLayer({});
    await expect(empty.drawTo(base(ctx) as any)).resolves.toBeUndefined();
  });

  it('does not hang or flood requests when all tiles fail', async () => {
    let loads = 0;
    const source = new XYZ({
      url: 'https://t.test/{z}/{x}/{y}.png',
      tileLoadFunction: () => {
        loads++;
        throw new Error('404');
      },
    });
    const layer = new TileLayer({source});
    const {ctx, calls} = fakeContext(1024, 1024);
    const req = base(ctx, {extent: [-W, -W, W, W], width: 1024, height: 1024, resolution: (2 * W) / 1024});
    await layer.drawTo(req as any);
    // z2: 16 tiles; each searched at most 4 coarser levels, parents are shared (4+2+1... tiles) and cached
    expect(loads).toBeLessThanOrEqual(16 + 4 + 1);
    expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(0);
    const after = loads;
    await layer.drawTo(req as any);
    expect(loads).toBe(after);
  });

  it('aborts requests that get no response within the timeout', async () => {
    vi.stubGlobal('fetch', (_url: string, init: any) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), {name: 'AbortError'})))));
    await expect(fetchOk('https://slow.test/', {timeout: 20})).rejects.toMatchObject({name: 'AbortError'});
  });

  it('emits change when source, opacity or visibility change', () => {
    const layer = new TileLayer({source: new XYZ({url: 'https://t.test/{z}/{x}/{y}.png'})});
    const fn = vi.fn();
    layer.on('change', fn);
    layer.setOpacity(0.3);
    layer.setVisible(false);
    layer.getSource()!.setUrl('https://u.test/{z}/{x}/{y}.png');
    layer.setSource(new XYZ({url: 'https://v.test/{z}/{x}/{y}.png'}));
    expect(fn).toHaveBeenCalledTimes(4);
  });
});

describe('ImageLayer.drawTo', () => {
  it('requests the image for the extent and paints it', async () => {
    const urls: string[] = [];
    const source = new ImageWMS({url: 'https://wms.test/ows', params: {LAYERS: 'a'}, imageLoadFunction: (src) => (urls.push(src), image('wms'))});
    const layer = new ImageLayer({source});
    const {ctx, calls} = fakeContext(512, 512);
    await layer.drawTo(base(ctx, {extent: [0, 0, 1000, 1000], width: 500, height: 500, resolution: 2}) as any);
    expect(new URL(urls[0]).searchParams.get('BBOX')).toBe('0,0,1000,1000');
    expect(new URL(urls[0]).searchParams.get('WIDTH')).toBe('500');
    expect(calls.filter((c) => c[0] === 'drawImage')[0].slice(6)).toEqual([0, 0, 500, 500]);
  });

  it('never requests images beyond the projection extent', async () => {
    const urls: string[] = [];
    const source = new ImageWMS({url: 'https://wms.test/ows', params: {LAYERS: 'a'}, imageLoadFunction: (src) => (urls.push(src), image('wms'))});
    const {ctx, calls} = fakeContext(512, 512);
    await new ImageLayer({source}).drawTo(base(ctx, {extent: [-2 * W, -W, 2 * W, W], width: 1024, height: 256, resolution: (4 * W) / 1024}) as any);
    const p = new URL(urls[0]).searchParams;
    expect(p.get('BBOX')!.split(',').map((v) => Math.round(+v))).toEqual([-20037508, -20037508, 20037508, 20037508]);
    expect(p.get('WIDTH')).toBe('512');
    expect(calls.filter((c) => c[0] === 'drawImage')[0].slice(6).map(Math.round)).toEqual([256, 0, 512, 256]);
  });

  it('requests in the source projection and reprojects', async () => {
    const urls: string[] = [];
    stubOffscreenCanvas();
    const source = new ImageWMS({url: 'https://wms.test/ows', projection: 'EPSG:4326', params: {LAYERS: 'a', VERSION: '1.3.0'}, imageLoadFunction: (src) => (urls.push(src), image('wms'))});
    const {ctx, calls} = fakeContext(256, 256);
    const extent = [1113194.9, 6446275.8, 1224514.4, 6557595.4];
    await new ImageLayer({source}).drawTo({ctx, extent, projection: p3857, width: 256, height: 256, resolution: (extent[2] - extent[0]) / 256, pixelRatio: 1});
    const p = new URL(urls[0]).searchParams;
    expect(p.get('CRS')).toBe('EPSG:4326');
    const [lat0, lon0, lat1, lon1] = p.get('BBOX')!.split(',').map(Number);
    expect([lon0, lat0, lon1, lat1].map((v) => Math.round(v))).toEqual([10, 50, 11, 51]);
    expect(Number(p.get('WIDTH'))).toBeGreaterThan(100);
    expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(2 * 16 * 16);
  });
});
