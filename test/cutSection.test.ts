import {readFileSync} from 'node:fs';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import * as THREE from 'three';
import CutBox, {MIN_CUT_SIZE} from '../src/cut/CutBox';
import {chainSegments, clipSegment, clipTriangles, fillLoops, isBottomless, joinChains, sliceTriangles, type Axis} from '../src/cut/section';
import {cutColor, forEachSolidMesh, solidsOf} from '../src/cut/solids';
import {sectionGround, type Ground} from '../src/cut/terrainSection';
import IFCLayer from '../src/layer/IFC';
import TerrainLayer from '../src/layer/Terrain';
import SpvMap from '../src/Map';
import {fromLonLat} from '../src/proj';
import DTMFlat from '../src/source/DTMFlat';
import IFC, {type IFCElement} from '../src/source/IFC';
import View from '../src/View';

/** The corners of a geometry, three per triangle. */
function corners(...geometries: THREE.BufferGeometry[]): number[] {
  return geometries.flatMap((g) => Array.from((g.index ? g.toNonIndexed() : g).getAttribute('position').array as ArrayLike<number>));
}

/** Cuts the triangles with `coords[axis] = offset` and returns the chains of the section. */
function section(coords: number[], axis: Axis, offset: number) {
  const segments: number[] = [];
  sliceTriangles(coords, null, 0, coords.length / 3, axis, offset, segments);
  return chainSegments(segments);
}

/** The total area of triangles given as `u, v` corners. */
function area(triangles: number[]): number {
  let sum = 0;
  for (let i = 0; i < triangles.length; i += 6) {
    const [a, b, c, d, e, f] = triangles.slice(i, i + 6);
    sum += Math.abs((c - a) * (f - b) - (e - a) * (d - b)) / 2;
  }
  return sum;
}

const box = (w: number, h: number, d: number, x = 0) => new THREE.BoxGeometry(w, h, d).translate(x, 0, 0);
/** The same surfaces seen from the other side. */
const reversed = (g: THREE.BufferGeometry) => {
  const out = g.toNonIndexed();
  const position = out.getAttribute('position').array as Float32Array;
  for (let i = 0; i < position.length; i += 9) {
    const b = position.slice(i + 3, i + 6);
    position.copyWithin(i + 3, i + 6, i + 9);
    position.set(b, i + 6);
  }
  return out;
};
/** A box without one of its sides: groups are +x, -x, +y, -y, +z, -z. */
const without = (side: number) => {
  const g = new THREE.BoxGeometry(4, 2, 4);
  const index = Array.from(g.index!.array).filter((_, i) => Math.floor(i / 6) !== side);
  g.setIndex(index);
  return g;
};

describe('cross-sections', () => {
  it('cuts a closed solid into one filled loop', () => {
    const {loops, open} = section(corners(box(4, 2, 6)), 0, 0.5);
    expect([loops.length, open.length]).toEqual([1, 0]);
    expect(area(fillLoops(loops))).toBeCloseTo(2 * 6);
  });

  it('keeps the holes of hollow solids', () => {
    const {loops} = section(corners(box(4, 4, 4), reversed(box(2, 2, 2))), 0, 0.5);
    expect(loops).toHaveLength(2);
    expect(area(fillLoops(loops))).toBeCloseTo(16 - 4);
  });

  it('merges solids that touch and counts surfaces with two sides once', () => {
    const touching = section(corners(box(2, 2, 2, -1), box(2, 2, 2, 1)), 2, 0);
    expect(touching.loops).toHaveLength(1);
    expect(area(fillLoops(touching.loops))).toBeCloseTo(4 * 2);

    const doubled = section(corners(box(4, 2, 2), reversed(box(4, 2, 2))), 0, 0);
    expect(doubled.loops).toHaveLength(1);
    expect(area(fillLoops(doubled.loops))).toBeCloseTo(4);
  });

  it('closes walls under a roof, but not open-topped shapes', () => {
    const house = section(corners(without(3)), 0, 0);
    expect(house.loops).toEqual([]);
    expect(house.open).toHaveLength(1);
    expect(isBottomless(house.open[0])).toBe(true);
    const trough = section(corners(without(2)), 0, 0);
    expect(trough.open).toHaveLength(1);
    expect(isBottomless(trough.open[0])).toBe(false);
  });

  it('joins chains whose ends nearly meet', () => {
    const {loops, open} = joinChains(
      [
        [0, 0, 1, 0, 1, 1],
        [1.01, 1, 0, 1, 0, 0.005],
      ],
      0.02,
    );
    expect([loops.length, open.length]).toEqual([1, 0]);
    expect(area(fillLoops(loops))).toBeCloseTo(1, 1);
  });

  it('clips triangles and segments to a face', () => {
    const out: number[] = [];
    clipTriangles([-10, -10, 10, -10, 0, 10], 1, 2, out);
    expect(area(out)).toBeCloseTo(2 * 4);
    expect(clipSegment(-5, 0, 5, 0, 1, 1)).toEqual([-1, 0, 1, 0]);
    expect(clipSegment(-5, 3, 5, 3, 1, 1)).toBeNull();
  });
});

describe('solids of meshes', () => {
  it('cuts the objects of a batched mesh each on its own', () => {
    const merged = corners(box(1, 1, 1, -3), box(1, 1, 1, 3));
    // the triangles of the two boxes take turns
    const positions: number[] = [];
    const ids: number[] = [];
    for (let t = 0; t < 12; t++) {
      for (const b of [0, 1]) {
        positions.push(...merged.slice((b * 12 + t) * 9, (b * 12 + t) * 9 + 9));
        ids.push(b + 4, b + 4, b + 4);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('_batchid', new THREE.Float32BufferAttribute(ids, 1));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({color: 0xff0000}));
    const {index, solids} = solidsOf(mesh);
    expect(solids.map((s) => [s.owner, s.count])).toEqual([
      [4, 36],
      [5, 36],
    ]);
    expect([solids[0].box!.min.x, solids[1].box!.min.x]).toEqual([-3.5, 2.5]);
    const segments: number[] = [];
    sliceTriangles(geometry.getAttribute('position').array, index, solids[1].start, solids[1].count, 2, 0, segments);
    const {loops} = chainSegments(segments);
    expect(loops).toHaveLength(1);
    expect(Math.min(...loops[0].filter((_, i) => i % 2 === 0))).toBeCloseTo(2.5);
    expect(cutColor(geometry, solids[0], index)!.color.r).toBeCloseTo(0.75);
  });

  it('skips what says so, hidden objects and fat lines', () => {
    const root = new THREE.Group();
    const [shown, hidden, excluded] = [new THREE.Mesh(), new THREE.Mesh(), new THREE.Mesh()];
    hidden.visible = false;
    excluded.userData.cut = false;
    const child = new THREE.Mesh();
    excluded.add(child);
    root.add(shown, hidden, excluded);
    const visited: THREE.Object3D[] = [];
    forEachSolidMesh(root, (m) => visited.push(m));
    expect(visited).toEqual([shown]);
  });
});

/** Flat ground at `level`, optionally with a round pit. */
function ground(level: number, pit?: {radius: number; floor: number}): Ground {
  return {
    height: () => level,
    profile: () => [0, 1, level, level],
    holes: (x, y) => (pit && Math.hypot(x, y) < pit.radius ? [[pit.floor, Infinity]] : []),
    hasHoles: !!pit,
    range: [level, level],
  };
}

describe('cross-sections of the ground', () => {
  // 10 m wide, 6 m high and 8 m deep, its centre at height 100
  const cutBox = {half: new THREE.Vector3(5, 3, 4), height: 100, toMap: (x: number, z: number) => [x, -z]};
  const areas = (g: Ground) => sectionGround(g, cutBox).map((s) => area(s.triangles));

  it('fills the sides up to the ground and the bottom below it', () => {
    // faces: east, west, top, bottom, south, north
    const [east, west, top, bottom, south, north] = areas(ground(101));
    expect([top, bottom]).toEqual([0, 80]);
    expect([east, west]).toEqual([8 * 4, 8 * 4]);
    expect([south, north]).toEqual([10 * 4, 10 * 4]);
    expect(areas(ground(110))).toEqual([48, 48, 80, 80, 60, 60]);
    expect(areas(ground(90))).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('leaves out what excavations removed', () => {
    const [east, , , bottom] = areas(ground(101, {radius: 2, floor: 90}));
    expect(bottom).toBeCloseTo(80 - Math.PI * 4, 0);
    expect(east).toBe(32);
    // a pit reaching the side of the box
    const wide = areas(ground(101, {radius: 6, floor: 99}));
    expect(wide[0]).toBeCloseTo(8 * 4 - 2 * Math.sqrt(36 - 25) * 2, 0);
  });
});

describe('cut box and terrain', () => {
  /** A map over flat ground at height 0, drawn once. */
  async function flat() {
    const view = new View({center: [0, 0], zoom: 2, projection: 'EPSG:3857'});
    view.setVerticalScale(1);
    const map = new SpvMap({controls: [], interactions: [], view});
    const terrain = new TerrainLayer({source: new DTMFlat(), maxZoom: 1});
    map.addLayer(terrain);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1e6, 0);
    for (let index = 1; index <= 4; index++) {
      const frame = {index, map, viewState: view.getState(), size: [800, 600], sseFactor: 1, unitScale: 1, verticalScale: 1, camera};
      terrain.renderScene({...frame, frustum: {intersectsBox: () => true}, requestRender: () => {}} as any);
      await new Promise((resolve) => setTimeout(resolve));
    }
    return {map, terrain};
  }
  const down = [0, 0, -1];

  it('hits the cross-section of the ground where the box reaches into it', async () => {
    const {map, terrain} = await flat();
    const at = (x: number) => terrain.intersectRay([x, 2e5, 1e6], down, map)![2];
    expect(at(2e5)).toBeCloseTo(0, 0);
    // from 3000 m below to 1000 m above the ground
    const cut = new CutBox({center: [0, 0, -1000], size: [1e6, 1e6, 4000]});
    map.setCutBox(cut);
    expect(at(2e5)).toBeCloseTo(-3000, 0);
    expect(at(2e6)).toBeCloseTo(0, 0);
    // a box in the air changes nothing
    cut.setCenter([0, 0, 5000]);
    expect(at(2e5)).toBeCloseTo(0, 0);
  });

  it('draws soil on the sides and the bottom of the box', async () => {
    const {map} = await flat();
    map.setCutBox(new CutBox({center: [0, 0, -1000], size: [1e6, 1e6, 4000]}));
    map.getCutSections().update(map, map.getCutBox());
    const ground = map.getCutSections().group.getObjectByName('cut-ground') as THREE.Mesh;
    const position = ground.geometry.getAttribute('position');
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let sum = 0;
    for (let i = 0; i < position.count; i += 3) {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, i + 1);
      c.fromBufferAttribute(position, i + 2);
      sum += b.sub(a).cross(c.sub(a)).length() / 2;
    }
    // a floor of 1000 × 1000 km and four sides 3 km high
    expect(sum / (1e12 + 4 * 1e6 * 3000)).toBeCloseTo(1, 3);
  });
});

const source = new IFC({data: new Uint8Array(readFileSync(new URL('../examples/data/sample-house.ifc', import.meta.url)))});
beforeAll(() => source.ready());
afterAll(() => source.dispose());

/** The sample house with a cut box over it which removes everything above `from` metres of the model. */
function house(from = 1.5) {
  const view = new View({center: fromLonLat([7.106, 47.0045]), zoom: 21, projection: 'EPSG:3857'});
  view.setViewportSize([800, 600]);
  view.setVerticalScale(1.47);
  const map = new SpvMap({controls: [], interactions: [], view});
  const layer = new IFCLayer({source});
  map.addLayer(layer);
  layer.getObject().updateMatrixWorld(true);
  const [x, y] = layer.getPosition();
  const base = layer.getPosition()[2] ?? 0;
  const cut = new CutBox({center: [x, y, base + from + 10], size: [60, 60, 20]});

  const sections = map.getCutSections();
  const update = () => {
    map.setCutBox(cut);
    // no waiting between the updates of a test
    sections['duration_'] = 0;
    sections.update(map, map.getCutBox());
  };
  /** The vertices of the visible cross-sections. */
  const drawn = () => sections.group.children.reduce((n, c) => n + (c.name === 'cut-cap' && c.visible ? (c as THREE.Mesh).geometry.getAttribute('position').count : 0), 0);
  /** A ray looking straight down on a point of the model: metres east and south of its origin. */
  const above = (east: number, south: number) => {
    layer['model3d_']!.updateWorldMatrix(true, false);
    const point = new THREE.Vector3(east, 0, south).applyMatrix4(layer['model3d_']!.matrixWorld);
    return new THREE.Ray(point.setY(point.y + 100), new THREE.Vector3(0, -1, 0));
  };
  return {map, layer, cut, update, drawn, above};
}

const byName = (name: string): IFCElement => source.getElements().find((e) => e.name === name)!;

describe('cut box', () => {
  it('keeps its size above the smallest, and knows what is inside and which way a ray goes through it', () => {
    const {map} = house();
    const b = new CutBox({center: [...fromLonLat([7.106, 47.0045]), 10], size: [4, 0, -3]});
    expect(b.getSize()).toEqual([4, MIN_CUT_SIZE, MIN_CUT_SIZE]);
    b.setSize([10, 4, 2]);
    const inside = map.toScene(b.getCenter());
    expect(b.contains(map, inside)).toBe(true);
    // 10 m east-west, 4 m north-south: turned a quarter, the long side runs north-south
    const k = b.getMatrix(map).elements[0];
    const north = inside.clone().add(new THREE.Vector3(0, 0, -3 * k));
    expect(b.contains(map, north)).toBe(false);
    b.setHeading(Math.PI / 2);
    expect(b.contains(map, north)).toBe(true);

    const [enter, exit] = b.intersectRay(map, new THREE.Ray(inside.clone().add(new THREE.Vector3(0, 100, 0)), new THREE.Vector3(0, -1, 0)))!;
    // 2 m high in a view exaggerated 1.47 times
    expect(exit - enter).toBeCloseTo(2 * 1.47, 3);
    expect(b.intersectRay(map, new THREE.Ray(inside.clone().add(new THREE.Vector3(100, 100, 0)), new THREE.Vector3(0, -1, 0)))).toBeNull();
  });

  it('draws the cross-sections of a BIM model and removes them again', () => {
    const t = house();
    t.update();
    expect(t.drawn()).toBeGreaterThan(100);
    t.cut.setCenter([t.cut.getCenter()[0] + 500, t.cut.getCenter()[1], t.cut.getCenter()[2]]);
    t.update();
    expect(t.drawn()).toBe(0);
    t.map.setCutBox(null);
    t.map.getCutSections().update(t.map, null);
    expect(t.map.getCutSections().group.children).toEqual([]);
  });

  it('picks the cross-section of an element, not what was removed', () => {
    const t = house();
    // the south wall between a window and the door, and the northern half of the roof
    const wall = () => t.layer.intersectRay(t.above(4.5, -0.15))?.element.name;
    const roof = () => t.layer.intersectRay(t.above(6, -6))?.element.name;
    expect([wall(), roof()]).toEqual(['Roof slope south', 'Roof slope north']);
    t.update();
    expect(wall()).toBe('GF wall south');
    expect(roof()).not.toMatch(/Roof/);
    // hidden elements leave no cross-section behind
    t.layer.setElementsVisible([byName('GF wall south').id], false);
    t.update();
    expect(wall()).not.toBe('GF wall south');
  });
});
