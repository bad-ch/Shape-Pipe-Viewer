// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import * as THREE from 'three';
import SpvMap from '../src/Map';
import View from '../src/View';
import ModelLayer from '../src/layer/Model';
import TerrainLayer from '../src/layer/Terrain';
import Excavation from '../src/terrain/Excavation';
import {collectTriangles, createFootprint, outlineFootprint, sampleFootprint} from '../src/terrain/footprint';

const footprintOf = (object: THREE.Object3D, size = 128) => createFootprint(collectTriangles(object), size)!;
const box = (w: number, h: number, d: number) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d));

describe('footprint', () => {
  it('knows the lowest and highest surface of each column', () => {
    const fp = footprintOf(box(10, 4, 6));
    expect(sampleFootprint(fp, 0, 0)).toEqual([-2, 2]);
    expect(sampleFootprint(fp, 4.9, 2.9)).toEqual([-2, 2]);
    expect(sampleFootprint(fp, 5.3, 0)).toBeNull();
  });

  it('follows shapes that are not rectangles and keeps their holes', () => {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(5, 1, 16, 64).rotateX(Math.PI / 2));
    const fp = footprintOf(torus, 256);
    expect(sampleFootprint(fp, 5, 0)).not.toBeNull();
    expect(sampleFootprint(fp, 0, 0)).toBeNull(); // the hole
    expect(sampleFootprint(fp, 4.6, 4.6)).toBeNull(); // corner of the bounding box
    const loops = outlineFootprint(fp);
    expect(loops).toHaveLength(2);
    const radii = loops.map((l) => l.reduce((s, [x, z]) => s + Math.hypot(x, z), 0) / l.length).sort((a, b) => a - b);
    expect(radii[0]).toBeCloseTo(4, 0);
    expect(radii[1]).toBeCloseTo(6, 0);
  });

  it('covers surfaces without any area seen from above', () => {
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 5, 48, 1, true));
    const fp = footprintOf(shaft);
    expect(sampleFootprint(fp, 2.99, 0)).toEqual([-2.5, 2.5]);
    expect(sampleFootprint(fp, 0, 0)).toBeNull();
  });

  it('works in object coordinates, with child transforms, instances and excluded children', () => {
    const root = new THREE.Group();
    root.position.set(1000, 50, -1000);
    root.rotation.y = 1;
    const instances = new THREE.InstancedMesh(new THREE.BoxGeometry(2, 2, 2), undefined, 2);
    instances.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-5, 0, 0));
    instances.setMatrixAt(1, new THREE.Matrix4().makeTranslation(5, 3, 0));
    const excluded = box(2, 2, 2);
    excluded.position.set(20, 0, 0);
    excluded.userData.excavate = false;
    root.add(instances, excluded);
    const fp = footprintOf(root, 256);
    expect(sampleFootprint(fp, -5, 0)).toEqual([-1, 1]);
    expect(sampleFootprint(fp, 5, 0)![1]).toBeCloseTo(4);
    expect(sampleFootprint(fp, 0, 0)).toBeNull();
    expect(sampleFootprint(fp, 20, 0)).toBeNull();
  });
});

describe('Excavation', () => {
  it('removes everything above a pit, but only the inside of a tunnel', () => {
    const object = box(10, 4, 10);
    const excavation = new Excavation({object, resolution: 64});
    const contains = (y: number) => excavation.contains(new THREE.Vector3(0, y, 0));
    expect([contains(-3), contains(0), contains(10)]).toEqual([false, true, true]);
    excavation.setMode('tunnel');
    expect([contains(-3), contains(0), contains(10)]).toEqual([false, true, false]);
    object.visible = false;
    expect(contains(0)).toBe(false);
  });

  it('follows the object without computing the footprint again', () => {
    const object = box(2, 2, 2);
    const excavation = new Excavation({object, resolution: 32});
    const footprint = excavation.getFootprint();
    object.position.set(100, 0, 0);
    expect(excavation.contains(new THREE.Vector3(100, 0, 0))).toBe(true);
    expect(excavation.contains(new THREE.Vector3(0, 0, 0))).toBe(false);
    expect(excavation.getFootprint()).toBe(footprint);
    excavation.update();
    expect(excavation.getFootprint()).not.toBe(footprint);
  });
});

describe('ModelLayer', () => {
  function setup() {
    const view = new View({center: [0, 0], zoom: 18, projection: 'EPSG:3857'});
    view.setVerticalScale(1);
    const map = new SpvMap({controls: [], interactions: [], view});
    return {map, terrain: map.getTerrain() as TerrainLayer};
  }

  it('registers on the terrain unless excavating is switched off', () => {
    const {map, terrain} = setup();
    const layer = new ModelLayer({model: box(4, 2, 4), position: [0, 0, -5]});
    map.addLayer(layer);
    expect(terrain.getExcavations()).toEqual([layer.getExcavation()]);
    const ground = (x: number) => map.toScene([x, 0, 0]);
    expect(layer.getExcavation().contains(ground(0))).toBe(true);
    layer.setPosition([50, 0, -5]);
    expect(layer.getExcavation().contains(ground(0))).toBe(false);
    expect(layer.getExcavation().contains(ground(50))).toBe(true);
    layer.setExcavate(false);
    expect(terrain.getExcavations()).toEqual([]);
    layer.setExcavate('tunnel');
    expect(terrain.getExcavations()).toHaveLength(1);
    expect(layer.getExcavation().contains(ground(50))).toBe(false); // 5 m below ground: stays covered
    map.removeLayer(layer);
    expect(terrain.getExcavations()).toEqual([]);
  });

  it('draws walls from a buried pit up to the ground', () => {
    const {map, terrain} = setup();
    const layer = new ModelLayer({model: box(4, 2, 4), position: [0, 0, -5], excavationResolution: 64});
    map.addLayer(layer);
    const walls = () => map.getSceneRoot().getObjectByName('excavation-walls') as THREE.Mesh | undefined;
    terrain.updateExcavations(map);
    const geometry = walls()!.geometry;
    geometry.computeBoundingBox();
    const world = geometry.boundingBox!.clone().translate(walls()!.position);
    expect(world.min.y).toBeCloseTo(-6); // lowest surface of the model
    expect(world.max.y).toBeCloseTo(0); // the ground
    expect(world.max.x).toBeGreaterThanOrEqual(2); // never inside the model
    expect(world.max.x).toBeLessThan(2.4);
    layer.setPosition([0, 0, 5]); // above the ground: nothing to dig
    terrain.updateExcavations(map);
    expect(walls()!.visible).toBe(false);
    layer.setExcavate('tunnel');
    terrain.updateExcavations(map);
    expect(walls()).toBeUndefined();
  });
});
