import {afterEach, describe, expect, it, vi} from 'vitest';
import Feature from '../src/Feature';
import VectorSource from '../src/source/Vector';
import Cluster from '../src/source/Cluster';
import HeatmapLayer, {colorize} from '../src/layer/Heatmap';
import {LineString, Point} from '../src/geom/geometries';
import {get as getProjection} from '../src/proj';
import type {ViewState} from '../src/render/FrameState';
import {fakeContext} from './ogc-helpers';

const p3857 = getProjection('EPSG:3857')!;
const point = (x: number, y: number, properties: Record<string, any> = {}) => new Feature({geometry: new Point([x, y]), ...properties});
const view = (resolution: number) => ({resolution}) as ViewState;
const sizes = (cluster: Cluster) => cluster.getFeatures().map((f) => f.get('features').length).sort();

describe('Cluster', () => {
  const points = () => new VectorSource({features: [point(0, 0), point(10, 0), point(500, 500)]});

  it('groups points closer than distance px', () => {
    const cluster = new Cluster({source: points(), distance: 20});
    expect(cluster.getFeatures()).toHaveLength(0);
    cluster.setResolution(1);
    expect(sizes(cluster)).toEqual([1, 2]);
    const pair = cluster.getFeatures().find((f) => f.get('features').length === 2)!;
    expect((pair.getGeometry() as Point).getCoordinates()).toEqual([5, 0]);
    cluster.setResolution(0.1);
    expect(sizes(cluster)).toEqual([1, 1, 1]);
    cluster.setDistance(1000);
    cluster.setResolution(1);
    expect(sizes(cluster)).toEqual([3]);
  });

  it('follows the wrapped source and skips other geometries', () => {
    const source = points();
    const cluster = new Cluster({source});
    cluster.setResolution(1);
    const change = vi.fn();
    cluster.on('change', change);
    source.addFeatures([point(5, 5), new Feature(new LineString([[0, 0], [1, 1]]))]);
    expect(sizes(cluster)).toEqual([1, 3]);
    expect(change).toHaveBeenCalled();
    source.clear();
    expect(cluster.getFeatures()).toHaveLength(0);
    cluster.setSource(points());
    source.addFeature(point(0, 0));
    expect(sizes(cluster)).toEqual([1, 2]);
  });

  it('keeps the clusters of the view when drape tiles load at other resolutions', async () => {
    const source = points();
    const load = vi.spyOn(source, 'loadFeatures');
    const cluster = new Cluster({source, distance: 20});
    await cluster.loadFeatures([0, 0, 1, 1], 100, p3857);
    expect(sizes(cluster)).toEqual([3]);
    cluster.prepareFrame(view(1.05));
    expect(cluster.getResolution()).toBe(1);
    await cluster.loadFeatures([0, 0, 1, 1], 100, p3857);
    expect(sizes(cluster)).toEqual([1, 2]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('uses geometryFunction and createCluster', () => {
    const cluster = new Cluster({
      source: new VectorSource({features: [new Feature(new LineString([[0, 0], [2, 2]]))]}),
      geometryFunction: () => new Point([1, 1]),
      createCluster: (geometry, features) => new Feature({geometry, count: features.length}),
    });
    cluster.setResolution(1);
    expect(cluster.getFeatures()[0].get('count')).toBe(1);
  });
});

describe('HeatmapLayer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('colours pixels by their accumulated alpha', () => {
    const palette = new Uint8ClampedArray(1024);
    palette.set([10, 20, 30, 255], 128 * 4);
    const data = new Uint8ClampedArray([0, 0, 0, 128, 0, 0, 0, 0]);
    colorize(data, palette);
    expect([...data]).toEqual([10, 20, 30, 128, 0, 0, 0, 0]);
  });

  it('draws a spot per point, equally large in map units on every tile', async () => {
    const drawn: any[][] = [];
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        private f;
        constructor(
          public width: number,
          public height: number,
        ) {
          this.f = fakeContext(width, height, this);
        }
        getContext() {
          const {ctx, calls} = this.f;
          return new Proxy(ctx as any, {
            get: (target, p) => {
              if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({addColorStop() {}});
              if (p === 'getImageData') return (_x: number, _y: number, w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)});
              if (p === 'drawImage') return (...args: any[]) => drawn.push(args.slice(1));
              return target[p];
            },
          });
        }
      },
    );
    const source = new VectorSource({features: [point(50, 50), point(60, 60, {weight: 0}), point(5000, 5000)]});
    const layer = new HeatmapLayer({source, radius: 5, blur: 5});
    layer.prepareFrame(view(1));
    const draw = async (size: number) => {
      drawn.length = 0;
      const {ctx, calls} = fakeContext(100, 100);
      await layer.drawTo({ctx, extent: [0, 0, size, size], projection: p3857, width: 100, height: 100, resolution: size / 100, pixelRatio: 1});
      expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(1);
      return drawn[0];
    };
    // 10 map units to every side of the point
    expect(await draw(100)).toEqual([40, 40, 20, 20]);
    expect(await draw(200)).toEqual([20, 70, 10, 10]);
  });

  it('is redrawn when the view zooms or a property changes', () => {
    const layer = new HeatmapLayer({source: new VectorSource()});
    const change = vi.fn();
    layer.on('change', change);
    layer.prepareFrame(view(1));
    layer.prepareFrame(view(1.01));
    expect(change).toHaveBeenCalledTimes(1);
    layer.setRadius(20);
    expect(layer.getRadius()).toBe(20);
    expect(change.mock.calls.length).toBeGreaterThan(1);
  });
});
