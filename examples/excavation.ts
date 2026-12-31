// 3D models that push the terrain away: move them with the mouse, lower them into the ground, run a tunnel through a
// hill. The terrain is synthetic (a DTM computed in memory), so the example works offline.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import Feature from 'spv/Feature';
import {LineString, Polygon} from 'spv/geom/geometries';
import TranslateModel from 'spv/interaction/TranslateModel';
import ModelLayer from 'spv/layer/Model';
import VectorLayer from 'spv/layer/Vector';
import type SpvMap from 'spv/Map';
import {fromLonLat, getUnitsPerMeter} from 'spv/proj';
import DTMRaster from 'spv/source/DTMRaster';
import VectorSource from 'spv/source/Vector';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import type {ExcavationMode} from 'spv/terrain/Excavation';
import {createMap, type Example} from './common';

const LON_LAT: [number, number] = [8.2, 46.8];
const CENTER = fromLonLat(LON_LAT);
/** Map units per metre at the centre (Web Mercator). */
const K = getUnitsPerMeter('EPSG:3857', CENTER);
const at = (east: number, north: number, height: number) => [CENTER[0] + east * K, CENTER[1] + north * K, height];

// ---- terrain -----------------------------------------------------------------------------------------------------------

/** Height in metres: a gently waving plain at 100 m with a ridge running north-south, 25 m east of the centre. */
function groundHeight(east: number, north: number): number {
  const ridge = 12 * Math.exp(-((east - 25) ** 2) / (2 * 8 ** 2)) * Math.exp(-((north / 40) ** 4));
  return 100 + ridge + 0.25 * Math.sin(east / 6) * Math.cos(north / 8);
}

function syntheticDtm(): DTMRaster {
  const size = 800; // 400 m, 0.5 m cells
  const cell = 0.5;
  const data = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) data[j * size + i] = groundHeight(-200 + (i + 0.5) * cell, 200 - (j + 0.5) * cell);
  }
  const [x0, y0] = at(-200, -200, 0);
  const [x1, y1] = at(200, 200, 0);
  return new DTMRaster({raster: {data, width: size, height: size, extent: [x0, y0, x1, y1]}, projection: 'EPSG:3857', fillValue: 100});
}

/**
 * A 2D layer draped on the terrain: a meadow with a 4 m grid, so that the holes are easy to see. It covers only the
 * middle of the scene on purpose: it shows that ground which no 2D layer paints turns black (instead of keeping the
 * terrain colour) as soon as any layer is draped.
 */
function meadow(): VectorLayer {
  const source = new VectorSource();
  const half = 48;
  const ring = [at(-half, -half, 0), at(half, -half, 0), at(half, half, 0), at(-half, half, 0), at(-half, -half, 0)].map((c) => [c[0], c[1]]);
  const grass = new Feature(new Polygon([ring]));
  grass.setStyle(new Style({fill: new Fill({color: '#86a861'})}));
  source.addFeature(grass);
  const line = new Style({stroke: new Stroke({color: 'rgba(40,60,20,0.35)', width: 1})});
  for (let v = -half; v <= half; v += 4) {
    for (const [a, b] of [
      [at(v, -half, 0), at(v, half, 0)],
      [at(-half, v, 0), at(half, v, 0)],
    ]) {
      const feature = new Feature(new LineString([a.slice(0, 2), b.slice(0, 2)]));
      feature.setStyle(line);
      source.addFeature(feature);
    }
  }
  return new VectorLayer({source, properties: {title: 'Meadow'}});
}

// ---- models (metres, Y up, -Z north) -----------------------------------------------------------------------------------

const material = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({color, roughness: 0.8, side: THREE.DoubleSide, ...extra});

/** Flat shape `(x, north)` extruded upwards from `y`. */
function slab(shape: THREE.Shape, height: number, y: number, color: number): THREE.Mesh {
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: height, bevelEnabled: false, curveSegments: 48});
  geometry.rotateX(-Math.PI / 2).translate(0, y, 0);
  return new THREE.Mesh(geometry, material(color));
}

/** Points of a closed outline, moved outwards by `distance` (counter clockwise outlines). */
function offset(points: THREE.Vector2[], distance: number): THREE.Vector2[] {
  return points.map((p, i) => {
    const t = points[(i + 1) % points.length].clone().sub(points[(i + points.length - 1) % points.length]).normalize();
    return new THREE.Vector2(p.x + t.y * distance, p.y - t.x * distance);
  });
}

function band(inner: THREE.Vector2[], outer: THREE.Vector2[]): THREE.Shape {
  const shape = new THREE.Shape(outer);
  shape.holes.push(new THREE.Path(inner.slice().reverse()));
  return shape;
}

/** A free form swimming pool, 2 m deep; the origin is at the bottom of the basin. */
function kidneyPool(): THREE.Group {
  const curve = new THREE.Shape();
  curve.moveTo(-6, 0);
  curve.bezierCurveTo(-6.5, -4.5, -1, -4.5, 1, -2.8);
  curve.bezierCurveTo(3, -1.2, 7, -3, 6.5, 0.8);
  curve.bezierCurveTo(6, 4.8, -5.5, 4.5, -6, 0);
  const inner = curve.getSpacedPoints(160).slice(0, -1);
  const outer = offset(inner, 0.3);
  const water = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(inner)), material(0x2f9fe0, {transparent: true, opacity: 0.3, depthWrite: false}));
  water.geometry.rotateX(-Math.PI / 2).translate(0, 1.7, 0);
  water.userData.excavate = false;
  const board = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.12, 0.7), material(0xd96b2b));
  board.position.set(-6.8, 2.25, 0);
  board.userData.excavate = false; // sticks out over the meadow: must not dig there
  const pool = new THREE.Group();
  pool.add(slab(new THREE.Shape(outer), 0.25, -0.25, 0x7fc8e8), slab(band(inner, outer), 2, 0, 0xbfe4f2), slab(band(inner, offset(inner, 0.55)), 0.15, 2, 0xf2efe6), water, board);
  return pool;
}

/** A ring shaped basin: the island in the middle keeps its ground. */
function ringPool(): THREE.Group {
  const circle = (r: number) => Array.from({length: 96}, (_, i) => new THREE.Vector2(r * Math.cos((i / 96) * 2 * Math.PI), r * Math.sin((i / 96) * 2 * Math.PI)));
  const pool = new THREE.Group();
  pool.add(slab(band(circle(2.5), circle(6)), 0.25, -0.25, 0x6fbfd8), slab(band(circle(5.7), circle(6)), 1.4, 0, 0xd8eef5), slab(band(circle(2.5), circle(2.8)), 1.4, 0, 0xd8eef5));
  return pool;
}

function knot(): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.TorusKnotGeometry(2.4, 0.7, 200, 24), material(0xb0449a, {roughness: 0.4}));
  mesh.geometry.rotateX(-Math.PI / 2);
  return mesh;
}

/** A 26 m horseshoe shaped tunnel tube running east-west; the origin is in the middle of its roadway. */
function tunnel(): THREE.Group {
  const horseshoe = <T extends THREE.Path>(path: T, half: number, floor: number, clockwise = false): T => {
    const points = [new THREE.Vector2(-half, floor), new THREE.Vector2(half, floor)];
    for (let i = 0; i <= 32; i++) points.push(new THREE.Vector2(half * Math.cos((i / 32) * Math.PI), 2 + half * Math.sin((i / 32) * Math.PI)));
    path.setFromPoints(clockwise ? points.reverse() : points);
    return path;
  };
  const shape = horseshoe(new THREE.Shape(), 3.5, -0.4);
  shape.holes.push(horseshoe(new THREE.Path(), 3, 0, true));
  const geometry = new THREE.ExtrudeGeometry(shape, {depth: 26, bevelEnabled: false});
  geometry.rotateY(Math.PI / 2).translate(-13, 0, 0);
  const road = new THREE.Mesh(new THREE.BoxGeometry(26, 0.05, 4.5), material(0x3b3f45));
  road.position.y = 0.03;
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, material(0xb9b4a8)), road);
  return group;
}

// ---- panel -------------------------------------------------------------------------------------------------------------

function field(host: HTMLElement, label: string, input: HTMLElement): HTMLOutputElement {
  const row = document.createElement('label');
  const span = document.createElement('span');
  span.textContent = label;
  const out = document.createElement('output');
  row.append(span, input, out);
  host.appendChild(row);
  return out;
}

function range(min: number, max: number, step: number): HTMLInputElement {
  const input = document.createElement('input');
  Object.assign(input, {type: 'range', min: String(min), max: String(max), step: String(step)});
  return input;
}

function modelPanel(host: HTMLElement, map: SpvMap, layer: ModelLayer): void {
  const section = document.createElement('div');
  const title = document.createElement('h4');
  title.textContent = layer.get('title');
  section.appendChild(title);
  section.className = 'excavation-model';
  host.appendChild(section);

  const mode = document.createElement('select');
  mode.innerHTML = '<option value="pit">pit (open)</option><option value="tunnel">tunnel</option><option value="">off</option>';
  mode.value = layer.getExcavate() || '';
  mode.addEventListener('change', () => layer.setExcavate((mode.value || false) as ExcavationMode | false));
  field(section, 'Push away', mode);

  const walls = document.createElement('input');
  walls.type = 'checkbox';
  walls.checked = layer.getExcavation().getWalls();
  walls.addEventListener('change', () => layer.getExcavation().setWalls(walls.checked));
  field(section, 'Earth walls', walls);

  // height of the model origin above the original ground
  const height = range(-10, 10, 0.1);
  const heightOut = field(section, 'Height m', height);
  const ground = () => {
    const [x, y] = layer.getPosition();
    return groundHeight((x - CENTER[0]) / K, (y - CENTER[1]) / K);
  };
  const sync = () => {
    const above = layer.getPosition()[2] - ground();
    height.value = String(above);
    heightOut.value = above.toFixed(1);
  };
  height.addEventListener('input', () => {
    const [x, y] = layer.getPosition();
    layer.setPosition([x, y, ground() + Number(height.value)]);
  });
  layer.addChangeListener('position', sync);
  sync();

  const heading = range(-180, 180, 1);
  heading.value = String((layer.getHeading() * 180) / Math.PI);
  heading.addEventListener('input', () => layer.setHeading((Number(heading.value) * Math.PI) / 180));
  field(section, 'Turn °', heading);
}

/** Loads a `.glb` file and puts it in the middle of the view. */
async function addGltf(map: SpvMap, host: HTMLElement, file: File): Promise<void> {
  const gltf = await new GLTFLoader().parseAsync(await file.arrayBuffer(), '');
  const [x, y] = map.getView().getCenter()!;
  // resting on the ground, whatever the origin of the file is
  const bottom = new THREE.Box3().setFromObject(gltf.scene).min.y;
  const position = [x, y, (map.getElevation([x, y]) ?? 100) - bottom];
  const layer = new ModelLayer({model: gltf.scene, position, properties: {title: file.name}});
  map.addLayer(layer);
  modelPanel(host, map, layer);
}

// ---- example -----------------------------------------------------------------------------------------------------------

const excavationExample: Example = {
  id: 'excavation',
  group: '3D models on the terrain',
  title: 'Models that push the terrain away',
  description: 'Drag the models with the mouse, Shift+drag to lower them into the ground: the terrain makes room in exactly their shape. Pools dig open pits, the tunnel only opens its portals.',
  ownLayerSwitcher: true,
  create: (target) => {
    const models = [
      new ModelLayer({model: kidneyPool(), position: at(-12, -4, groundHeight(-12, -4) + 1.5), properties: {title: 'Swimming pool'}}),
      new ModelLayer({model: ringPool(), position: at(-14, 16, groundHeight(-14, 16) - 1), properties: {title: 'Ring pool'}}),
      new ModelLayer({model: knot(), position: at(2, -17, groundHeight(2, -17) + 3.5), properties: {title: 'Torus knot'}}),
      new ModelLayer({model: tunnel(), position: at(25, 0, 100), excavate: 'tunnel', properties: {title: 'Tunnel'}}),
    ];
    const drape = meadow();
    const map = createMap(target, {center: LON_LAT, zoom: 20, tiltDeg: 50, dtm: syntheticDtm(), exaggeration: 1, haze: null, layers: [drape, ...models]});
    map.getView().setCenterElevation(100);
    map.addInteraction(new TranslateModel());

    const host = document.getElementById('layers') ?? map.getOverlayContainerStopEvent();
    const hint = document.createElement('p');
    hint.textContent = 'Drag a model to move it, Shift+drag to move it up and down.';
    host.appendChild(hint);
    const style = document.createElement('style');
    style.textContent = '#layers select, #layers input[type=file] { min-width: 0; width: 100% }';
    host.appendChild(style);
    const draped = document.createElement('input');
    draped.type = 'checkbox';
    draped.checked = true;
    draped.addEventListener('change', () => drape.setVisible(draped.checked));
    field(host, '2D layer', draped);
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.glb';
    const message = field(host, 'Own .glb', file);
    file.addEventListener('change', () => {
      if (file.files?.[0]) addGltf(map, host, file.files[0]).catch((err) => (message.value = String(err)));
    });
    for (const layer of models) modelPanel(host, map, layer);
    return map;
  },
};

export default excavationExample;
