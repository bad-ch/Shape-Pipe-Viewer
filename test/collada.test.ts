// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import * as THREE from 'three';
import OlMap from '../src/Map';
import View from '../src/View';
import ColladaLayer from '../src/layer/Collada';
import {fromLonLat} from '../src/proj';
import Collada from '../src/source/Collada';

// jsdom replaces the URL class, so the path is relative to the project root
const sample = readFileSync(resolve('examples/data/lookout.dae'), 'utf8');
const source = new Collada({data: sample});

beforeAll(() => source.ready());
afterAll(() => source.dispose());

/** A triangle of 100 x 100 units in the ground plane of the up axis, with a camera and a light beside it. */
function triangle({unit = 1, up = 'Y_UP', asset = '', offset = 0} = {}): string {
  const x = offset;
  const corners = up === 'Z_UP' ? `${x} 0 0 ${x + 100} 0 0 ${x} 100 0` : `${x} 0 0 ${x + 100} 0 0 ${x} 0 -100`;
  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset>${asset}<unit meter="${unit}"/><up_axis>${up}</up_axis></asset>
  <library_cameras><camera id="camera"><optics><technique_common><perspective><yfov>45</yfov><aspect_ratio>1</aspect_ratio><znear>1</znear><zfar>100</zfar></perspective></technique_common></optics></camera></library_cameras>
  <library_lights><light id="light"><technique_common><point><color>1 1 1</color></point></technique_common></light></library_lights>
  <library_geometries><geometry id="g"><mesh>
    <source id="p"><float_array id="pa" count="9">${corners}</float_array><technique_common><accessor source="#pa" count="3" stride="3"><param type="float"/><param type="float"/><param type="float"/></accessor></technique_common></source>
    <vertices id="v"><input semantic="POSITION" source="#p"/></vertices>
    <triangles count="1"><input semantic="VERTEX" source="#v" offset="0"/><p>0 1 2</p></triangles>
  </mesh></geometry></library_geometries>
  <library_visual_scenes><visual_scene id="s">
    <node name="triangle"><instance_geometry url="#g"/></node>
    <node name="camera"><instance_camera url="#camera"/></node>
    <node name="light"><instance_light url="#light"/></node>
  </visual_scene></library_visual_scenes>
  <scene><instance_visual_scene url="#s"/></scene>
</COLLADA>`;
}

const location = (mode: string, altitude: number) =>
  `<coverage><geographic_location><longitude>8.5</longitude><latitude>47.3</latitude><altitude mode="${mode}">${altitude}</altitude></geographic_location></coverage>`;

async function load(data: string): Promise<Collada> {
  const result = new Collada({data});
  await result.ready();
  return result;
}

function setup(options: ConstructorParameters<typeof ColladaLayer>[0] = {source}) {
  const view = new View({center: fromLonLat([7.4381, 46.9189]), zoom: 19, projection: 'EPSG:3857'});
  view.setViewportSize([800, 600]);
  const map = new OlMap({controls: [], interactions: [], view});
  const layer = new ColladaLayer(options);
  map.addLayer(layer);
  return {map, layer};
}

const meshesOf = (object: THREE.Object3D): THREE.Mesh[] => {
  const meshes: THREE.Mesh[] = [];
  object.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
  return meshes;
};

const sizeOf = (object: THREE.Object3D): number[] => {
  object.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(object, true).getSize(new THREE.Vector3()).toArray();
};

describe('Collada source', () => {
  it('reads the model, its asset and its georeference', () => {
    expect(source.getState()).toBe('ready');
    expect(source.getAsset()).toMatchObject({title: 'Lookout tower and hut', author: 'Shape-Pipe-Viewer', unit: 1, upAxis: 'Z_UP'});
    expect(source.getSite()).toEqual({latitude: 46.9189, longitude: 7.4381, altitude: 0, altitudeMode: 'relativeToGround'});
    expect(source.getScene()!.getObjectByName('Lookout tower')).toBeDefined();
    expect(meshesOf(source.getScene()!).length).toBeGreaterThan(100);
    // foundation 3 m below ground, flag 24 m above it
    expect(sizeOf(source.getScene()!)[1]).toBeCloseTo(27, 3);
  });

  it('converts to metres and Y up, and leaves out cameras and lights', async () => {
    for (const up of ['Y_UP', 'Z_UP']) {
      const model = await load(triangle({unit: 0.01, up}));
      const size = sizeOf(model.getScene()!);
      expect(size[0]).toBeCloseTo(1);
      expect(size[1]).toBeCloseTo(0);
      expect(size[2]).toBeCloseTo(1);
      const kinds: string[] = [];
      model.getScene()!.traverse((o) => ((o as THREE.Camera).isCamera || (o as THREE.Light).isLight) && kinds.push(o.type));
      expect(kinds).toEqual([]);
      expect(model.getSite()).toBeNull();
      model.dispose();
    }
  });

  it('reads bytes and URLs', async () => {
    const bytes = new TextEncoder().encode(triangle());
    const fromBytes = new Collada({data: bytes.buffer as ArrayBuffer});
    await fromBytes.ready();
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(triangle()));
    const fromUrl = new Collada({url: '/models/a.dae', headers: {'X-Key': '1'}});
    await fromUrl.ready();
    expect(fetched).toHaveBeenCalledWith('/models/a.dae', {headers: {'X-Key': '1'}});
    fetched.mockResolvedValueOnce(new Response('', {status: 404}));
    await expect(new Collada({url: '/missing.dae'}).ready()).rejects.toThrow();
    fetched.mockRestore();
  });

  it('reports files that it cannot show', async () => {
    const fails = async (data: string | Uint8Array, message: string) => {
      const broken = new Collada({data});
      await expect(broken.ready()).rejects.toThrow(message);
      expect(broken.getState()).toBe('error');
      expect(broken.getScene()).toBeNull();
    };
    await fails('<!doctype html><title>404</title>', 'not a COLLADA file');
    await fails(new Uint8Array([0x50, 0x4b, 3, 4]), 'ZIP archive');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await fails('<COLLADA version="1.4.1"><asset></COLLADA>', 'could not be parsed');
    quiet.mockRestore();
    await fails('<COLLADA version="1.4.1"><asset/></COLLADA>', 'could not be parsed');
    await fails(triangle().replace('<instance_geometry url="#g"/>', ''), 'no geometry');
  });
});

describe('ColladaLayer', () => {
  it('places the model at its geographic location', () => {
    const {layer} = setup();
    const [x, y] = fromLonLat([7.4381, 46.9189]);
    expect(layer.getPosition()[0]).toBeCloseTo(x, 1);
    expect(layer.getPosition()[1]).toBeCloseTo(y, 1);
    expect(layer.getHeading()).toBe(0);
    const extent = layer.getBoundingExtent()!;
    // tower and hut are about 21 m wide, Web Mercator units are larger here
    expect(extent[2] - extent[0]).toBeGreaterThan(28);
    expect(extent[2] - extent[0]).toBeLessThan(40);
  });

  it('takes an absolute altitude of the file, else the options', async () => {
    const absolute = await load(triangle({asset: location('absolute', 512)}));
    expect(setup({source: absolute}).layer.getPosition()[2]).toBe(512);
    const relative = await load(triangle({asset: location('relativeToGround', 3)}));
    expect(setup({source: relative}).layer.getPosition()[2]).toBe(3);
    expect(setup({source: absolute, position: [100, 200, 30], heading: 1}).layer.getPosition()).toEqual([100, 200, 30]);
  });

  it('anchors a model far from its origin at its middle', async () => {
    const far = await load(triangle({offset: 500_000}));
    const extentAt = (anchor: 'auto' | 'origin') => setup({source: far, position: [0, 0, 0], anchor}).layer.getBoundingExtent()!;
    expect(Math.abs(extentAt('auto')[0])).toBeLessThan(200);
    expect(extentAt('origin')[0]).toBeCloseTo(500_000);
  });

  it('keeps the materials of the source when the layer opacity changes', () => {
    const first = setup().layer;
    const second = setup().layer;
    first.setOpacity(0.5);
    const materials = (object: THREE.Object3D) => meshesOf(object).flatMap((m) => [m.material].flat());
    expect(materials(first.getObject()).every((m) => m.transparent && m.opacity <= 0.5)).toBe(true);
    expect(materials(second.getObject()).some((m) => m.opacity === 1)).toBe(true);
    expect(materials(source.getScene()!).some((m) => m.opacity === 1)).toBe(true);
    first.setOpacity(1);
    // the glass stays translucent
    expect(materials(first.getObject()).some((m) => m.opacity === 1)).toBe(true);
    expect(materials(first.getObject()).some((m) => m.transparent && m.opacity === 0.6)).toBe(true);
  });

  it('shows a source when it is ready, and a new one in its place', async () => {
    const small = new Collada({data: triangle()});
    const {layer} = setup({source: small});
    expect(layer.getModel()).toBeNull();
    expect(layer.getBoundingExtent()).toBeNull();
    await small.ready();
    expect(meshesOf(layer.getObject())).toHaveLength(1);
    layer.setSource(source);
    expect(meshesOf(layer.getObject()).length).toBeGreaterThan(100);
    expect(layer.getPosition()[0]).toBeCloseTo(fromLonLat([7.4381, 46.9189])[0], 1);
    layer.setSource(null);
    expect(layer.getModel()).toBeNull();
  });
});
