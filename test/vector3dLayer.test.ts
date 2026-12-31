// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import * as THREE from 'three';
import OlMap from '../src/Map';
import View from '../src/View';
import Feature from '../src/Feature';
import {LineString, Point, Polygon} from '../src/geom/geometries';
import VectorSource from '../src/source/Vector';
import Vector3DLayer, {parseColor} from '../src/layer/Vector3D';
import Style, {Fill, Stroke} from '../src/style/Style';
import FontIcon from '../src/style/FontIcon';

function frameFor(map: OlMap, time = 0): any {
  return {
    time,
    index: 1,
    map,
    viewState: map.getView().getState(),
    size: [800, 600],
    pixelRatio: 1,
    origin: map.getOrigin(),
    verticalScale: map.getVerticalScale(),
    unitScale: map.getUnitScale(),
    extent: [-1000, -1000, 1000, 1000],
    requestRender: () => {},
  };
}

function setup(layerOptions: ConstructorParameters<typeof Vector3DLayer>[0] = {}) {
  const view = new View({center: [0, 0], zoom: 15, projection: 'EPSG:3857'});
  view.setVerticalScale(2);
  const map = new OlMap({controls: [], interactions: [], view});
  const source = new VectorSource();
  const layer = new Vector3DLayer({source, ...layerOptions});
  layer.attachToScene(map);
  return {map, source, layer};
}

function objects(map: OlMap) {
  const meshes: THREE.Mesh[] = [];
  const lines: THREE.Mesh[] = [];
  map.getSceneRoot().traverse((o: any) => {
    if (o.isLineSegments2) lines.push(o);
    else if (o.isMesh) meshes.push(o);
  });
  return {meshes, lines};
}

/** World positions of a mesh' vertices, converted back to map coordinates + height. */
function mapPositions(map: OlMap, mesh: THREE.Mesh): number[][] {
  map.getSceneRoot().updateMatrixWorld(true);
  const attr = mesh.geometry.getAttribute('position');
  const out: number[][] = [];
  for (let i = 0; i < attr.count; i++) out.push(map.fromScene(new THREE.Vector3().fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld)));
  return out;
}

describe('Vector3DLayer', () => {
  it('parses colours with alpha', () => {
    expect(parseColor('rgba(255, 0, 0, 0.25)')!.alpha).toBe(0.25);
    expect(parseColor([0, 255, 0, 0.5])!.alpha).toBe(0.5);
    expect(parseColor('#00ff0080')!.alpha).toBeCloseTo(128 / 255);
    expect(parseColor('#0000ff')!.color.getHexString()).toBe('0000ff');
  });

  it('places absolute heights and extrudes polygons with a flat roof', () => {
    const {map, source, layer} = setup({extrude: 'h', style: new Style({fill: new Fill({color: 'rgba(0,0,255,0.5)'}), stroke: new Stroke({color: '#f00', width: 3})})});
    const poly = new Feature({geometry: new Polygon([[[0, 0, 100], [100, 0, 100], [100, 100, 120], [0, 100, 100], [0, 0, 100]]]), h: 50});
    source.addFeature(poly);
    layer.renderScene(frameFor(map));
    const {meshes, lines} = objects(map);
    expect(meshes).toHaveLength(1);
    expect(lines).toHaveLength(1);
    const material = meshes[0].material as THREE.MeshLambertMaterial;
    expect(material.opacity).toBeCloseTo(0.5);
    expect(material.transparent).toBe(true);
    const pts = mapPositions(map, meshes[0]);
    // 2 roof triangles + 4 walls × 2 triangles
    expect(pts).toHaveLength(3 * (2 + 8));
    const heights = pts.map((p) => Math.round(p[2] * 1000) / 1000);
    expect(Math.min(...heights)).toBe(100);
    expect(Math.max(...heights)).toBe(150); // roof: lowest base + extrusion
    for (const p of pts.slice(0, 6)) expect(p[2]).toBeCloseTo(150, 3);
    expect(Math.min(...pts.map((p) => p[0]))).toBeCloseTo(0, 3);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(100, 3);
    // the roof faces up
    meshes[0].geometry.computeVertexNormals();
    expect(meshes[0].geometry.getAttribute('normal').getY(0)).toBeGreaterThan(0.99);
  });

  it('stands font icons on the ground, rotated and with a constant size in px', () => {
    // jsdom has no canvas: a context that accepts every call
    const context = new Proxy({} as any, {get: (t, p) => (p in t ? t[p] : p === 'measureText' ? () => ({}) : () => {})});
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const image = new FontIcon({glyph: 'x', font: 'serif', size: 30, rotationX: Math.PI / 2, rotationZ: Math.PI / 2, rotateWithView: true});
    const {map, source, layer} = setup({altitudeMode: 'clampToGround', style: new Style({image})});
    (map as any).getElevation = () => 500;
    source.addFeature(new Feature(new Point([100, 200])));
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2000, 0);
    camera.rotation.x = -Math.PI / 2; // straight down
    camera.updateMatrixWorld();
    const frame = {...frameFor(map), camera, sseFactor: 1};
    layer.renderScene(frame);
    const mesh = objects(map).meshes[0];
    mesh.updateWorldMatrix(true, false);
    const at = (x: number, y: number) => map.fromScene(new THREE.Vector3(x, y, 0).applyMatrix4(mesh.matrixWorld));
    const anchor = at(0, 0);
    expect(anchor[0]).toBeCloseTo(100);
    expect(anchor[1]).toBeCloseTo(200);
    expect(anchor[2]).toBeCloseTo(500);
    // flat (x) and turned to the east (z): the top of the icon points east, at the same height
    const top = at(0, 1);
    const size = (2000 - 500 * frame.verticalScale) * (30 / 600);
    expect(top[0] - anchor[0]).toBeCloseTo(size);
    expect(top[1]).toBeCloseTo(anchor[1]);
    expect(top[2]).toBeCloseTo(500);
    // lifted above the ground
    layer.setStyle(new Style({image: new FontIcon({glyph: 'x', font: 'serif', heightOffset: 25})}));
    layer.renderScene(frame);
    const lifted = objects(map).meshes[0];
    lifted.updateWorldMatrix(true, false);
    expect(map.fromScene(new THREE.Vector3().applyMatrix4(lifted.matrixWorld))[2]).toBeCloseTo(525);
    // following the view: turns with its rotation
    layer.setStyle(new Style({image: new FontIcon({glyph: 'x', font: 'serif', rotationX: Math.PI / 2})}));
    map.getView().setRotation(Math.PI / 2); // heading west
    layer.renderScene(frame);
    const turned = objects(map).meshes[0];
    turned.updateWorldMatrix(true, false);
    const west = map.fromScene(new THREE.Vector3(0, 1, 0).applyMatrix4(turned.matrixWorld));
    expect(west[0]).toBeLessThan(anchor[0]);
    expect(west[1]).toBeCloseTo(anchor[1]);
    layer.detachFromScene(map);
    expect(objects(map).meshes).toHaveLength(0);
    getContext.mockRestore();
  });

  it('keeps icons lying on a slope in place from frame to frame and when another icon is rotated', () => {
    const context = new Proxy({} as any, {get: (t, p) => (p in t ? t[p] : p === 'measureText' ? () => ({}) : () => {})});
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const {map, source, layer} = setup({
      altitudeMode: 'clampToGround',
      style: (f: any) => new Style({image: new FontIcon({glyph: 'x', font: 'serif', rotationX: f.get('rx'), alignToGround: f.get('flat')})}),
    });
    (map as any).getElevation = (c: number[]) => 500 + 0.3 * c[0] + 0.1 * c[1];
    const arrow = new Feature({geometry: new Point([100, 200]), rx: Math.PI / 2, flat: true});
    const sign = new Feature({geometry: new Point([300, 200]), rx: 0, flat: false});
    source.addFeatures([arrow, sign]);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 5000, 0);
    camera.rotation.x = -Math.PI / 2;
    camera.updateMatrixWorld();
    const frame = {...frameFor(map), camera, sseFactor: 1};
    const arrowPosition = () => objects(map).meshes[0].position.toArray();
    layer.renderScene(frame);
    const first = arrowPosition();
    for (let i = 0; i < 20; i++) layer.renderScene(frame);
    expect(arrowPosition()).toEqual(first);
    sign.set('rx', 0.5);
    source.changed();
    for (let i = 0; i < 20; i++) layer.renderScene(frame);
    expect(arrowPosition()).toEqual(first);
    layer.detachFromScene(map);
    getContext.mockRestore();
  });

  it('adds the terrain elevation for ground relative modes and densifies lines', () => {
    const {map, source, layer} = setup({altitudeMode: 'clampToGround', maxSegmentLength: 10, style: new Style({stroke: new Stroke({color: '#000', width: 2})})});
    (map as any).getElevation = (c: number[]) => 1000 + c[0];
    source.addFeature(new Feature(new LineString([[0, 0, 5000], [100, 0, 5000]])));
    layer.renderScene(frameFor(map));
    const {lines} = objects(map);
    expect(lines).toHaveLength(1);
    const start = (lines[0].geometry as any).attributes.instanceStart;
    expect(start.count).toBe(10);
    map.getSceneRoot().updateMatrixWorld(true);
    for (let i = 0; i < start.count; i++) {
      const p = map.fromScene(new THREE.Vector3().fromBufferAttribute(start, i).applyMatrix4(lines[0].matrixWorld));
      expect(p[2]).toBeCloseTo(1000 + p[0], 3); // Z ignored, on the ground
    }
    layer.setAltitudeMode('relativeToGround');
    layer.renderScene(frameFor(map));
    map.getSceneRoot().updateMatrixWorld(true);
    const p0 = map.fromScene(new THREE.Vector3().fromBufferAttribute((objects(map).lines[0].geometry as any).attributes.instanceStart, 0).applyMatrix4(objects(map).lines[0].matrixWorld));
    expect(p0[2]).toBeCloseTo(6000, 3);
    layer.detachFromScene(map);
    expect(map.getSceneRoot().children.some((c) => c.name === 'vector3d')).toBe(false);
  });
});
