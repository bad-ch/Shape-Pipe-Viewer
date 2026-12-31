import {describe, expect, it} from 'vitest';
import * as THREE from 'three';
import OlMap from '../src/Map';
import View from '../src/View';
import {transform} from '../src/proj';
import {get as getProjection} from '../src/proj';
import {boundingVolumeToBounds, distanceToBounds, getBoundsCorners, parseTileset, regionToBounds, resolveUri} from '../src/source/OGC3DTiles';
import {createPlacement, ecefToGeodetic, geodeticToEcef, looksLikeEcef} from '../src/tiles3d/placement';

const flush = () => new Promise((r) => setTimeout(r, 0));
const RAD = Math.PI / 180;

describe('resolveUri', () => {
  it('resolves relative URIs and propagates query parameters', () => {
    expect(resolveUri('tiles/a.b3dm', 'https://h/x/tileset.json')).toBe('https://h/x/tiles/a.b3dm');
    expect(resolveUri('../b.glb', 'https://h/x/y/tileset.json')).toBe('https://h/x/b.glb');
    expect(resolveUri('https://o/c.glb', 'https://h/x/tileset.json')).toBe('https://o/c.glb');
    expect(resolveUri('a.glb?v=2', 'https://h/t.json', {key: 'K', v: '1'})).toBe('https://h/a.glb?v=2&key=K');
    expect(resolveUri('tiles/a.b3dm', '/data/tileset.json')).toBe('/data/tiles/a.b3dm');
  });
});

describe('parseTileset', () => {
  const translation = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

  it('accumulates transforms, inherits refine and resolves URIs', () => {
    const json = {
      asset: {version: '1.0', gltfUpAxis: 'Z'},
      geometricError: 500,
      root: {
        transform: translation(10, 0, 0),
        boundingVolume: {sphere: [0, 0, 0, 5]},
        geometricError: 100,
        refine: 'REPLACE',
        content: {uri: 'root.b3dm'},
        children: [
          {
            transform: translation(0, 5, 0),
            boundingVolume: {box: [1, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2]},
            geometricError: 10,
            content: {uri: 'sub/child.pnts'},
            children: [{boundingVolume: {sphere: [0, 0, 0, 1]}, geometricError: 0, refine: 'ADD', content: {url: 'leaf.glb'}}],
          },
        ],
      },
    };
    const parsed = parseTileset(json, 'https://h/ts/tileset.json', {queryParameters: {key: 'K'}});
    const root = parsed.root;
    const child = root.children[0];
    const leaf = child.children[0];
    expect(parsed.tileCount).toBe(3);
    expect(root.contents[0].url).toBe('https://h/ts/root.b3dm?key=K');
    expect(child.contents[0].url).toBe('https://h/ts/sub/child.pnts?key=K');
    expect(leaf.contents[0].uri).toBe('leaf.glb');
    expect(root.refine).toBe('REPLACE');
    expect(child.refine).toBe('REPLACE');
    expect(leaf.refine).toBe('ADD');
    expect(child.worldTransform.elements.slice(12, 15)).toEqual([10, 5, 0]);
    expect(leaf.worldTransform.elements.slice(12, 15)).toEqual([10, 5, 0]);
    expect(root.gltfUpAxis).toBe('Z');
    // box centre (1,0,0) moved by the accumulated transform; sphere radius kept
    expect(child.bounds!.center.toArray()).toEqual([11, 5, 0]);
    expect(child.bounds!.radius).toBeCloseTo(Math.hypot(2, 2, 2));
    expect(leaf.bounds!.center.toArray()).toEqual([10, 5, 0]);
  });

  it('supports 3D Tiles 1.1 contents[], inherits missing bounds and flags external tilesets', () => {
    const json = {
      asset: {version: '1.1', gltfUpAxis: 'Z'},
      geometricError: 100,
      root: {
        refine: 'ADD',
        boundingVolume: {sphere: [0, 0, 0, 10]},
        geometricError: 50,
        contents: [{uri: 'a.glb'}, {uri: 'b.glb'}],
        children: [{geometricError: 0, content: {uri: 'ext/tileset.json'}}],
      },
    };
    const root = parseTileset(json, 'tileset.json').root;
    expect(root.contents.map((c) => c.url)).toEqual(['a.glb', 'b.glb']);
    expect(root.gltfUpAxis).toBe('Y');
    const ext = root.children[0];
    expect(ext.external).toBe(true);
    expect(ext.contents[0].url).toBe('ext/tileset.json');
    expect(ext.bounds).toBe(root.bounds);
    expect(ext.refine).toBe('ADD');
  });

  it('flags implicit tiling roots (expanded by 3d-tiles-renderer) without parsing a subtree', () => {
    const json = {asset: {version: '1.1'}, geometricError: 1, root: {boundingVolume: {sphere: [0, 0, 0, 1]}, geometricError: 1, implicitTiling: {subdivisionScheme: 'QUADTREE'}, content: {uri: 'c/{level}.glb'}, children: [{geometricError: 0}]}};
    const parsed = parseTileset(json, 'a/tileset.json');
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.root.implicit).toBe(true);
    expect(parsed.root.children).toHaveLength(0);
  });

  it('rejects documents without root', () => {
    expect(() => parseTileset({asset: {version: '1.0'}}, 'x')).toThrow();
  });
});

describe('bounding volumes', () => {
  it('converts a region to an oriented box that contains the region', () => {
    const region = [9 * RAD, 47 * RAD, 10 * RAD, 48 * RAD, 100, 900];
    const b = regionToBounds(region);
    expect(b.halfAxes).not.toBeNull();
    const mid = geodeticToEcef(9.5, 47.5, 500);
    expect(b.center.distanceTo(mid)).toBeLessThan(2000);
    const inv = new THREE.Matrix3().copy(b.halfAxes!).invert();
    for (const lon of [9, 9.5, 10]) {
      for (const lat of [47, 47.5, 48]) {
        for (const h of [100, 900]) {
          const l = geodeticToEcef(lon, lat, h).sub(b.center).applyMatrix3(inv);
          expect(Math.max(Math.abs(l.x), Math.abs(l.y), Math.abs(l.z))).toBeLessThan(1 + 1e-6);
        }
      }
    }
    expect(b.radius).toBeGreaterThan(50000);
    expect(b.radius).toBeLessThan(80000);
    // ignores the tile transform
    const moved = boundingVolumeToBounds({region}, new THREE.Matrix4().makeTranslation(1000, 0, 0))!;
    expect(moved.center.distanceTo(b.center)).toBe(0);
  });

  it('computes distances to boxes and spheres', () => {
    const box = boundingVolumeToBounds({box: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]})!;
    expect(getBoundsCorners(box)).toHaveLength(8);
    expect(distanceToBounds(box, new THREE.Vector3(4, 0, 0))).toBeCloseTo(3);
    expect(distanceToBounds(box, new THREE.Vector3(0.5, 0.5, 0.5))).toBe(0);
    const sphere = boundingVolumeToBounds({sphere: [0, 0, 0, 2]})!;
    expect(distanceToBounds(sphere, new THREE.Vector3(5, 0, 0))).toBeCloseTo(3);
  });
});

describe('placement', () => {
  const mercator = getProjection('EPSG:3857')!;
  const lon = 8.5;
  const lat = 47.4;
  const height = 400;
  const anchor = geodeticToEcef(lon, lat, height);
  const bounds = {center: anchor};
  const mercatorScale = Math.sqrt(1 - 0.0066943799901413165 * Math.sin(lat * RAD) ** 2) / Math.cos(lat * RAD);

  function makeMap(vs: number, center = transform([lon, lat], 'EPSG:4326', 'EPSG:3857')) {
    const view = new View({center, zoom: 14, projection: 'EPSG:3857'});
    view.setVerticalScale(vs);
    return new OlMap({controls: [], interactions: [], view});
  }

  it('round-trips geodetic ↔ ECEF', () => {
    const e = geodeticToEcef(-70.3, -33.9, 1234.5);
    const g = ecefToGeodetic(e.x, e.y, e.z);
    expect(g[0]).toBeCloseTo(-70.3, 9);
    expect(g[1]).toBeCloseTo(-33.9, 9);
    expect(g[2]).toBeCloseTo(1234.5, 4);
    expect(looksLikeEcef(e, 100)).toBe(true);
    expect(looksLikeEcef(new THREE.Vector3(10, 20, 5), 50)).toBe(false);
  });

  it('maps the anchor to the scene position given by map.toScene', () => {
    const vs = 1 / Math.cos(lat * RAD);
    const map = makeMap(vs);
    const placement = createPlacement(map, bounds, {});
    const m = placement.getMatrix(map);
    const p = anchor.clone().applyMatrix4(m);
    const expected = map.toScene([...transform([lon, lat], 'EPSG:4326', 'EPSG:3857'), height]);
    expect(p.distanceTo(expected)).toBeLessThan(1e-6);
    expect(placement.mode).toBe('ecef');
  });

  it('linearises neighbouring points accurately in Web Mercator (scale 1/cos φ)', () => {
    const vs = 1 / Math.cos(lat * RAD);
    const map = makeMap(vs, [transform([lon, lat], 'EPSG:4326', 'EPSG:3857')[0] + 500, transform([lon, lat], 'EPSG:4326', 'EPSG:3857')[1] - 300]);
    const placement = createPlacement(map, bounds, {});
    const m = placement.getMatrix(map);
    for (const [e, n, u] of [[1000, 0, 0], [0, 1000, 0], [-800, 600, 50], [0, 0, 100], [2000, -1500, 30]]) {
      const east = new THREE.Vector3(-Math.sin(lon * RAD), Math.cos(lon * RAD), 0);
      const north = new THREE.Vector3(-Math.sin(lat * RAD) * Math.cos(lon * RAD), -Math.sin(lat * RAD) * Math.sin(lon * RAD), Math.cos(lat * RAD));
      const up = new THREE.Vector3(Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD));
      const p = anchor.clone().addScaledVector(east, e).addScaledVector(north, n).addScaledVector(up, u);
      const g = ecefToGeodetic(p.x, p.y, p.z);
      const exact = map.toScene([...transform([g[0], g[1]], 'EPSG:4326', 'EPSG:3857'), g[2]]);
      const got = p.clone().applyMatrix4(m);
      // scene units are projection metres: 1/cos φ larger than ground metres
      expect(got.distanceTo(exact)).toBeLessThan(1.5);
    }
    // 1 km east is 1/cos φ projection units
    const p1 = anchor.clone().add(new THREE.Vector3(-Math.sin(lon * RAD), Math.cos(lon * RAD), 0).multiplyScalar(1000));
    const dx = p1.applyMatrix4(m).x - anchor.clone().applyMatrix4(m).x;
    expect(dx).toBeCloseTo(1000 * mercatorScale, 1);
  });

  it('follows origin and vertical scale changes', () => {
    const map = makeMap(1.2);
    const placement = createPlacement(map, bounds, {heightOffset: 10});
    const a = anchor.clone().applyMatrix4(placement.getMatrix(map));
    expect(a.y).toBeCloseTo((height + 10) * 1.2, 6);
    const origin = map.getOrigin();
    const shifted = {getOrigin: () => [origin[0] + 5000, origin[1] - 2000], getUnitScale: () => 1, getVerticalScale: () => 3};
    const b = anchor.clone().applyMatrix4(placement.getMatrix(shifted));
    expect(b.x - a.x).toBeCloseTo(-5000, 6);
    expect(b.z - a.z).toBeCloseTo(-2000, 6);
    expect(b.y).toBeCloseTo((height + 10) * 3, 6);
  });

  it('places local tilesets at a map coordinate with rotation, scale and height', () => {
    const vs = 1 / Math.cos(lat * RAD);
    const map = makeMap(vs);
    const c = transform([lon, lat], 'EPSG:4326', 'EPSG:3857');
    const placement = createPlacement(map, null, {placement: {coordinate: [c[0], c[1], 20], rotation: Math.PI / 2, scale: 2}});
    expect(placement.mode).toBe('local');
    const m = placement.getMatrix(map);
    // local +x (east) rotated 90° CCW → north, scaled 2: 50 m → 100 m north, +5 m height
    const w2 = 1 - 0.0066943799901413165 * Math.sin(lat * RAD) ** 2;
    const northScale = w2 ** 1.5 / ((1 - 0.0066943799901413165) * Math.cos(lat * RAD));
    const p = new THREE.Vector3(50, 0, 5).applyMatrix4(m);
    const origin = map.toScene([c[0], c[1], 20]);
    expect(p.x - origin.x).toBeCloseTo(0, 3);
    expect(-(p.z - origin.z)).toBeCloseTo(100 * northScale, 1);
    expect(p.y - origin.y).toBeCloseTo(10 * vs, 6);
  });

  it('supports other projections (EPSG:4326 degrees)', () => {
    const frame = {getOrigin: () => [lon, lat], getUnitScale: () => 111319.49, getVerticalScale: () => 1};
    const placement = createPlacement(null, bounds, {projection: 'EPSG:4326'});
    const m = placement.getMatrix(frame);
    const north = new THREE.Vector3(-Math.sin(lat * RAD) * Math.cos(lon * RAD), -Math.sin(lat * RAD) * Math.sin(lon * RAD), Math.cos(lat * RAD));
    const p = anchor.clone().addScaledVector(north, 1000).applyMatrix4(m);
    // 1 km north ≈ 0.00899° · 111319 m/° ≈ 1001 scene units
    expect(-p.z).toBeCloseTo(1000 * 1.0, -1);
    expect(Math.abs(p.x)).toBeLessThan(1);
  });

  it('vertex mode warps vertices exactly', () => {
    const vs = 1 / Math.cos(lat * RAD);
    const map = makeMap(vs);
    const placement = createPlacement(map, bounds, {projectionMode: 'vertex'});
    const geometry = new THREE.BufferGeometry();
    const local = [0, 0, 0, 20000, 0, 0, 0, 20000, 500];
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(local), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    const root = new THREE.Group();
    root.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()));
    // tile content in a local ENU-like frame translated to the anchor: use ECEF axes offset directly
    const rootToEcef = new THREE.Matrix4().makeTranslation(anchor.x, anchor.y, anchor.z);
    const frame = placement.bakeVertices(root, rootToEcef, anchor)!;
    expect(frame).not.toBeNull();
    const m = frame.getMatrix(map);
    const pos = geometry.getAttribute('position');
    for (let i = 0; i < 3; i++) {
      const ecef = new THREE.Vector3(local[3 * i], local[3 * i + 1], local[3 * i + 2]).add(anchor);
      const g = ecefToGeodetic(ecef.x, ecef.y, ecef.z);
      const exact = map.toScene([...transform([g[0], g[1]], 'EPSG:4326', 'EPSG:3857'), g[2]]);
      const got = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m);
      expect(got.distanceTo(exact)).toBeLessThan(0.05);
    }
    const n = new THREE.Vector3().fromBufferAttribute(geometry.getAttribute('normal'), 0);
    expect(n.length()).toBeCloseTo(1, 5);
  });

  it('computes the extent of bounds in the projection', () => {
    const placement = createPlacement(null, bounds, {projection: mercator});
    const pts = [anchor.clone(), anchor.clone().add(new THREE.Vector3(0, 0, 1000))];
    const ext = placement.getExtent(pts);
    expect(ext[2]).toBeGreaterThanOrEqual(ext[0]);
    expect(ext[3]).toBeGreaterThan(ext[1]);
  });
});
