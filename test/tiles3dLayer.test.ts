// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import * as THREE from 'three';
import OlMap from '../src/Map';
import View from '../src/View';
import {transform} from '../src/proj';
import Tiles3DLayer from '../src/layer/Tiles3D';
import OGC3DTiles from '../src/source/OGC3DTiles';
import {geodeticToEcef} from '../src/tiles3d/placement';

const flush = () => new Promise((r) => setTimeout(r, 0));
const lon = 8.5;
const lat = 47.4;
const anchor = geodeticToEcef(lon, lat, 400);

function pnts(): ArrayBuffer {
  const ft = new TextEncoder().encode(JSON.stringify({POINTS_LENGTH: 2, RTC_CENTER: [anchor.x, anchor.y, anchor.z], POSITION: {byteOffset: 0}}).padEnd(72, ' '));
  const bin = new Uint8Array(new Float32Array([0, 0, 0, 100, 0, 0]).buffer);
  const out = new Uint8Array(28 + ft.length + 24 + 0);
  const v = new DataView(out.buffer);
  out.set(new TextEncoder().encode('pnts'), 0);
  v.setUint32(4, 1, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, ft.length, true);
  v.setUint32(16, 24, true);
  out.set(ft, 28);
  out.set(bin, 28 + ft.length);
  return out.buffer;
}

const tilesetJson = {
  asset: {version: '1.0'},
  geometricError: 10,
  root: {refine: 'ADD', boundingVolume: {box: [anchor.x, anchor.y, anchor.z, 300, 0, 0, 0, 300, 0, 0, 0, 300]}, geometricError: 0, content: {uri: 'a.pnts'}},
};

function mockFetch() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(String(url));
    const body = String(url).includes('tileset.json') ? JSON.stringify(tilesetJson) : pnts();
    return new Response(body, {status: 200});
  });
  return calls;
}

function frameFor(map: OlMap, index: number) {
  const view = map.getView();
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 100000);
  camera.position.set(0, 3000, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return {
    time: 0,
    index,
    map,
    viewState: view.getState(),
    size: [800, 800],
    pixelRatio: 1,
    camera,
    scene: map.getScene(),
    frustum,
    origin: map.getOrigin(),
    verticalScale: map.getVerticalScale(),
    unitScale: map.getUnitScale(),
    extent: [0, 0, 0, 0],
    sseFactor: 2 * Math.tan((45 * Math.PI) / 360),
    requestRender: () => {},
  } as any;
}

afterEach(() => vi.unstubAllGlobals());

describe('Tiles3DLayer', () => {
  it('loads a tileset through 3d-tiles-renderer, places pnts content in the map projection and reports statistics', async () => {
    const calls = mockFetch();
    const center = transform([lon, lat], 'EPSG:4326', 'EPSG:3857');
    const view = new View({center, zoom: 15, projection: 'EPSG:3857'});
    view.setVerticalScale(1 / Math.cos((lat * Math.PI) / 180));
    const map = new OlMap({controls: [], interactions: [], view});
    const source = new OGC3DTiles({url: 'https://example.org/ts/tileset.json', queryParameters: {key: 'K'}});
    const layer = new Tiles3DLayer({source, pointSize: 3, opacity: 0.5});
    layer.attachToScene(map);
    await source.ready();
    expect(source.getState()).toBe('ready');
    expect(calls[0]).toBe('https://example.org/ts/tileset.json?key=K');

    for (let i = 1; i < 200 && layer.getStatistics().points === 0; i++) {
      layer.renderScene(frameFor(map, i));
      await new Promise((r) => setTimeout(r, 20));
    }
    layer.renderScene(frameFor(map, 999));
    expect(calls).toContain('https://example.org/ts/a.pnts?key=K');
    const stats = layer.getStatistics();
    expect(stats.tilesVisible).toBe(1);
    expect(stats.points).toBe(2);
    expect(layer.isLoading()).toBe(false);

    map.getSceneRoot().updateMatrixWorld(true);
    let points: THREE.Points | null = null;
    map.getSceneRoot().traverse((o) => {
      if ((o as THREE.Points).isPoints) points = o as THREE.Points;
    });
    const pts = points as unknown as THREE.Points;
    expect(pts).toBeTruthy();
    expect((pts.material as THREE.PointsMaterial).size).toBe(3);
    expect((pts.material as THREE.PointsMaterial).opacity).toBeCloseTo(0.5);
    expect((pts.material as THREE.PointsMaterial).transparent).toBe(true);
    // drawn as sprites (WebGPU has no point size), which follow the material of the hidden points
    const sprite = pts.children[0] as THREE.Sprite;
    expect(sprite.isSprite).toBe(true);
    expect(sprite.count).toBe(2);
    expect((pts.material as THREE.PointsMaterial).visible).toBe(false);
    expect((sprite.material as unknown as THREE.PointsMaterial).size).toBe(3);
    expect(sprite.material.opacity).toBeCloseTo(0.5);
    layer.setPointSize(5);
    expect((sprite.material as unknown as THREE.PointsMaterial).size).toBe(5);
    const p = new THREE.Vector3(0, 0, 0).applyMatrix4(pts.matrixWorld);
    expect(p.distanceTo(map.toScene([center[0], center[1], 400]))).toBeLessThan(1e-2);

    // loads for the views of an eye of a line of sight, too, as long as there is one
    const around = new THREE.PerspectiveCamera(90, 1, 1, 500);
    const eye = {position: around.position, range: 500, resolution: 512, cameras: [around]};
    const tiles = (layer as unknown as {tiles_: {hasCamera(camera: THREE.Camera): boolean}}).tiles_;
    layer.renderScene({...frameFor(map, 1000), eye});
    expect(tiles.hasCamera(around)).toBe(true);
    layer.renderScene(frameFor(map, 1001));
    expect(tiles.hasCamera(around)).toBe(false);

    const extent = layer.getBoundingExtent()!;
    expect(extent[0]).toBeLessThan(center[0]);
    expect(extent[2]).toBeGreaterThan(center[0]);
    expect(extent[1]).toBeLessThan(center[1]);
    expect(extent[3]).toBeGreaterThan(center[1]);

    layer.detachFromScene(map);
    expect(map.getSceneRoot().children.some((c) => c.name === 'tiles3d')).toBe(false);
  });

  it('goes to the error state when the tileset cannot be loaded', async () => {
    vi.stubGlobal('fetch', async () => new Response('nope', {status: 404}));
    const source = new OGC3DTiles({url: 'https://example.org/missing.json'});
    await expect(source.ready()).rejects.toThrow();
    expect(source.getState()).toBe('error');
  });
});
