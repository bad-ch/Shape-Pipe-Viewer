import {afterEach, describe, expect, it, vi} from 'vitest';
import Feature from '../src/Feature';
import {LineString, MultiPolygon, Point, Polygon} from '../src/geom/geometries';
import GeoJSON from '../src/format/GeoJSON';
import VectorSource from '../src/source/Vector';
import VectorLayer from '../src/layer/Vector';
import {all, bbox, tile} from '../src/loadingstrategy';
import {createXYZ} from '../src/tilegrid';
import {fromLonLat, get as getProjection} from '../src/proj';
import Style, {CircleStyle, Fill, Stroke} from '../src/style/Style';
import {renderFeatures} from '../src/render/canvasVector';
import {fakeContext, mockFetch} from './ogc-helpers';

const p3857 = getProjection('EPSG:3857')!;
afterEach(() => vi.unstubAllGlobals());

const pt = (id: number | undefined, x: number, y: number) => {
  const f = new Feature(new Point([x, y]));
  f.setId(id);
  return f;
};

describe('Vector source', () => {
  it('adds, dedupes by id, queries and removes features', () => {
    const s = new VectorSource({features: [pt(1, 0, 0), pt(2, 10, 10)]});
    const events: string[] = [];
    s.on('addfeature', () => events.push('add'));
    s.on('removefeature', () => events.push('remove'));
    s.addFeatures([pt(2, 5, 5), pt(3, 100, 100), pt(undefined, 50, 50)]);
    expect(s.getFeatures().map((f) => f.getId())).toEqual([1, 2, 3, undefined]);
    expect(events).toEqual(['add', 'add']);
    expect(s.getFeaturesInExtent([-1, -1, 12, 12]).map((f) => f.getId())).toEqual([1, 2]);
    expect(s.getExtent()).toEqual([0, 0, 100, 100]);
    expect(s.forEachFeatureInExtent([90, 90, 110, 110], (f) => f.getId())).toBe(3);
    s.removeFeature(s.getFeatureById(1)!);
    expect(s.getFeatureById(1)).toBeNull();
    s.clear();
    expect(s.isEmpty()).toBe(true);
    expect(events.slice(2)).toEqual(['remove']);
  });

  it('tracks moved geometries and notifies listeners', () => {
    const s = new VectorSource();
    const f = pt(1, 0, 0);
    s.addFeature(f);
    const changes = vi.fn();
    s.on('change', changes);
    f.setGeometry(new Point([500, 500]));
    expect(s.getFeaturesInExtent([400, 400, 600, 600])).toEqual([f]);
    expect(s.getFeaturesInExtent([-1, -1, 1, 1])).toEqual([]);
    expect(changes).toHaveBeenCalled();
  });

  it('loads each extent once with the bbox strategy and re-requests after failures', async () => {
    const calls: number[][] = [];
    let fail = false;
    const s = new VectorSource({
      strategy: bbox,
      loader(extent, _res, _proj, success, failure) {
        calls.push(extent);
        if (fail) return failure(new Error('boom'));
        this.addFeatures([pt(calls.length, extent[0], extent[1])]);
        success(this.getFeatures());
      },
    });
    const log: string[] = [];
    for (const t of ['featuresloadstart', 'featuresloadend', 'featuresloaderror']) s.on(t, () => log.push(t));
    await s.loadFeatures([0, 0, 100, 100], 1, p3857);
    await s.loadFeatures([10, 10, 50, 50], 1, p3857);
    await s.loadFeatures([0, 0, 100, 100], 1, p3857);
    expect(calls).toEqual([[0, 0, 100, 100]]);
    await Promise.all([s.loadFeatures([0, 0, 200, 200], 1, p3857), s.loadFeatures([0, 0, 200, 200], 1, p3857)]);
    expect(calls).toHaveLength(2);
    fail = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let t = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => t);
    await s.loadFeatures([500, 500, 600, 600], 1, p3857);
    await s.loadFeatures([510, 510, 550, 550], 1, p3857);
    expect(calls).toHaveLength(3);
    expect(warn).toHaveBeenCalledTimes(1);
    t += 61000;
    await s.loadFeatures([500, 500, 600, 600], 1, p3857);
    expect(calls).toHaveLength(4);
    vi.restoreAllMocks();
    expect(log).toEqual(['featuresloadstart', 'featuresloadend', 'featuresloadstart', 'featuresloadend', 'featuresloadstart', 'featuresloaderror', 'featuresloadstart', 'featuresloaderror']);
    s.refresh();
    expect(s.isEmpty()).toBe(true);
    await s.loadFeatures([0, 0, 100, 100], 1, p3857);
    expect(calls).toHaveLength(5);
  });

  it('loads url + format with the all strategy, once, and reprojects to the map projection', async () => {
    const m = mockFetch(() => ({type: 'FeatureCollection', features: [{type: 'Feature', id: 'a', properties: {n: 1}, geometry: {type: 'Point', coordinates: [10, 50]}}]}));
    const s = new VectorSource({url: 'https://data.test/f.geojson', format: new GeoJSON()});
    await s.loadFeatures([0, 0, 1, 1], 1, p3857);
    await s.loadFeatures([5, 5, 6, 6], 1, p3857);
    expect(m.urls).toEqual(['https://data.test/f.geojson']);
    const expected = fromLonLat([10, 50]);
    expect((s.getFeatureById('a')!.getGeometry() as any).getCoordinates()).toEqual(expected);
  });

  it('supports url functions with the extent and the tile strategy', async () => {
    const m = mockFetch(() => ({type: 'FeatureCollection', features: []}));
    const grid = createXYZ({tileSize: 256});
    const s = new VectorSource({url: (extent) => `https://data.test/?bbox=${extent.map(Math.round).join(',')}`, format: new GeoJSON(), strategy: tile(grid)});
    const e = grid.getTileCoordExtent([2, 1, 1]);
    await s.loadFeatures([e[0] + 1, e[1] + 1, e[2] - 1, e[3] - 1], grid.getResolution(2), p3857);
    expect(m.urls).toEqual([`https://data.test/?bbox=${e.map(Math.round).join(',')}`]);
    expect(all([1, 2, 3, 4])).toEqual([[-Infinity, -Infinity, Infinity, Infinity]]);
    expect(() => new VectorSource({url: 'x'})).toThrow(/format/);
  });
});

describe('canvas vector renderer', () => {
  const opts = {extent: [0, 0, 100, 100], width: 100, height: 100, resolution: 1};

  it('draws polygons with holes using the even-odd rule, strokes lines and circles points', () => {
    const {ctx, calls, props} = fakeContext(100, 100);
    const poly = new Feature(new Polygon([[[10, 10], [90, 10], [90, 90], [10, 90], [10, 10]], [[40, 40], [40, 60], [60, 60], [60, 40], [40, 40]]]));
    const line = new Feature(new LineString([[0, 50], [100, 50]]));
    const point = new Feature(new Point([50, 50]));
    const style = new Style({fill: new Fill({color: [255, 0, 0, 0.5]}), stroke: new Stroke({color: '#00f', width: 2, lineDash: [4, 2]}), image: new CircleStyle({radius: 3, fill: new Fill({color: 'green'})})});
    expect(renderFeatures(ctx, [poly, line, point], {...opts, style})).toBe(3);
    expect(calls.filter((c) => c[0] === 'moveTo')).toHaveLength(3);
    expect(calls.find((c) => c[0] === 'fill')).toEqual(['fill', 'evenodd']);
    expect(calls.filter((c) => c[0] === 'stroke')).toHaveLength(2);
    expect(calls.find((c) => c[0] === 'arc')!.slice(1)).toEqual([50, 50, 3, 0, 2 * Math.PI]);
    expect(calls.find((c) => c[0] === 'setLineDash')).toEqual(['setLineDash', [4, 2]]);
    expect(props.lineWidth).toBe(2);
    expect(calls.filter((c) => c[0] === 'save')).toHaveLength(1);
    expect(calls.filter((c) => c[0] === 'restore')).toHaveLength(1);
  });

  it('flips y, handles MultiPolygon and skips features outside the extent', () => {
    const {ctx, calls} = fakeContext(100, 100);
    const multi = new Feature(new MultiPolygon([[[[0, 0], [10, 0], [10, 10], [0, 0]]], [[[20, 20], [30, 20], [30, 30], [20, 20]]]]));
    const outside = new Feature(new Point([500, 500]));
    expect(renderFeatures(ctx, [multi, outside], opts)).toBe(1);
    const moves = calls.filter((c) => c[0] === 'moveTo');
    expect(moves).toHaveLength(2);
    expect(moves[0].slice(1)).toEqual([0, 100]);
    expect(calls.filter((c) => c[0] === 'fill')).toHaveLength(2);
  });

  it('orders by zIndex, honours feature styles and style functions, and scales by pixelRatio', () => {
    const {ctx, calls} = fakeContext(100, 100);
    const a = new Feature(new LineString([[0, 0], [10, 10]]));
    const b = new Feature(new LineString([[0, 0], [20, 20]]));
    a.setStyle(new Style({stroke: new Stroke({color: 'red', width: 3}), zIndex: 5}));
    const seen: number[] = [];
    const style = (_f: any, resolution: number) => {
      seen.push(resolution);
      return new Style({stroke: new Stroke({color: 'blue'}), zIndex: 1});
    };
    renderFeatures(ctx, [a, b], {...opts, style, pixelRatio: 2, resolution: 4});
    const strokes = calls.filter((c) => c[0] === 'lineTo').map((c) => c[1]);
    expect(strokes).toEqual([20, 10]);
    expect(seen).toEqual([4]);
  });
});

describe('VectorLayer', () => {
  it('loads features for the (buffered) extent and paints them with the layer style', async () => {
    const loaded: number[][] = [];
    const source = new VectorSource({strategy: bbox, loader(extent, _r, _p, success) {
      loaded.push(extent);
      this.addFeatures([pt(1, 50, 50)]);
      success([]);
    }});
    const layer = new VectorLayer({source, style: new Style({image: new CircleStyle({radius: 4, fill: new Fill({color: 'red'})})}), renderBuffer: 10});
    expect(layer.isDrapeable()).toBe(true);
    const {ctx, calls} = fakeContext(100, 100);
    await layer.drawTo({ctx, extent: [0, 0, 100, 100], projection: p3857, width: 100, height: 100, resolution: 1, pixelRatio: 1});
    expect(loaded).toEqual([[-128, -128, 0, 0], [-128, 0, 0, 128], [0, -128, 128, 0], [0, 0, 128, 128]]);
    expect(calls.find((c) => c[0] === 'arc')!.slice(1, 4)).toEqual([50, 50, 4]);
  });

  it('does not wait for a progressive source', async () => {
    const finish: Array<() => void> = [];
    const source = new VectorSource({progressive: true, features: [pt(1, 50, 50)], loader(_e, _r, _p, success) {
      finish.push(() => success([]));
    }});
    const layer = new VectorLayer({source, style: new Style({image: new CircleStyle({radius: 4, fill: new Fill({color: 'red'})})})});
    const {ctx, calls} = fakeContext(100, 100);
    await layer.drawTo({ctx, extent: [0, 0, 100, 100], projection: p3857, width: 100, height: 100, resolution: 1, pixelRatio: 1});
    expect(finish.length).toBeGreaterThan(0);
    expect(calls.some((c) => c[0] === 'arc')).toBe(true);
    finish.forEach((done) => done());
  });

  it('clamps world sized requests to the projection extent', async () => {
    const calls: number[][] = [];
    const s = new VectorSource({strategy: bbox, loader(extent, _r, _p, success) {
      calls.push(extent);
      success([]);
    }});
    await s.loadFeatures([-4e7, -4e7, 4e7, 4e7], 1, p3857);
    expect(calls[0].map((v) => Math.round(v))).toEqual([-20037508, -20037508, 20037508, 20037508]);
  });

  it('loads the extent of neighbouring drape tiles only once', async () => {
    const calls: number[][] = [];
    const source = new VectorSource({strategy: bbox, loader(extent, _r, _p, success) {
      calls.push(extent);
      success([]);
    }});
    const layer = new VectorLayer({source, renderBuffer: 10});
    const {ctx} = fakeContext(100, 100);
    for (const x of [0, 100, 200]) {
      await layer.drawTo({ctx, extent: [x, 0, x + 100, 100], projection: p3857, width: 100, height: 100, resolution: 1, pixelRatio: 1});
    }
    const before = calls.length;
    await layer.drawTo({ctx, extent: [0, 0, 100, 100], projection: p3857, width: 100, height: 100, resolution: 1, pixelRatio: 1});
    expect(calls.length).toBe(before);
    expect(new Set(calls.map(String)).size).toBe(calls.length);
  });

  it('draws nothing without style, aborts on signal and fires change events', async () => {
    const source = new VectorSource({features: [pt(1, 50, 50)]});
    const layer = new VectorLayer({source, style: null});
    const {ctx, calls} = fakeContext(100, 100);
    await layer.drawTo({ctx, extent: [0, 0, 100, 100], projection: p3857, width: 100, height: 100, resolution: 1, pixelRatio: 1});
    expect(calls).toHaveLength(0);
    const changed = vi.fn();
    layer.on('change', changed);
    layer.setOpacity(0.5);
    layer.setVisible(false);
    layer.setStyle(new Style());
    source.addFeature(pt(2, 1, 1));
    layer.setSource(new VectorSource());
    expect(changed).toHaveBeenCalledTimes(5);
    const ac = new AbortController();
    ac.abort();
    await expect(layer.drawTo({ctx, extent: [0, 0, 1, 1], projection: p3857, width: 1, height: 1, resolution: 1, pixelRatio: 1, signal: ac.signal})).rejects.toMatchObject({name: 'AbortError'});
  });
});
