/// <reference types="vite/client" />
// Line of sight: an eye in a village, and everything it sees tinted green, the rest red. Drag the eye around, onto
// roofs or up a hill, and lift it. The scene mixes the kinds of data the map draws: a synthetic terrain (a DTM computed
// in memory) with a draped 2D layer, extruded 3D vectors, three.js models, a COLLADA tower and an IFC house.
import * as THREE from 'three';
import Feature from 'spv/Feature';
import {LineString, Polygon} from 'spv/geom/geometries';
import ColladaLayer from 'spv/layer/Collada';
import IFCLayer from 'spv/layer/IFC';
import ModelLayer from 'spv/layer/Model';
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import LineOfSight from 'spv/los/LineOfSight';
import {fromLonLat, getUnitsPerMeter} from 'spv/proj';
import Collada from 'spv/source/Collada';
import DTMRaster from 'spv/source/DTMRaster';
import IFC from 'spv/source/IFC';
import VectorSource from 'spv/source/Vector';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import {createMap, type Example} from './common';

const LON_LAT: [number, number] = [8.2, 46.8];
const CENTER = fromLonLat(LON_LAT);
/** Map units per metre at the centre (Web Mercator). */
const K = getUnitsPerMeter('EPSG:3857', CENTER);
const at = (east: number, north: number) => [CENTER[0] + east * K, CENTER[1] + north * K];

// ---- terrain -----------------------------------------------------------------------------------------------------------

const hill = (east: number, north: number, x: number, y: number, height: number, width: number) => height * Math.exp(-((east - x) ** 2 + (north - y) ** 2) / (2 * width ** 2));

/** Metres: a plain at 100 m with a hill in the north west and a ridge running north-south, 62 m east of the centre. */
function groundHeight(east: number, north: number): number {
  const ridge = 9 * Math.exp(-((east - 62) ** 2) / (2 * 9 ** 2)) * Math.exp(-((north / 70) ** 4));
  return 100 + hill(east, north, -95, 70, 24, 30) + ridge + 0.2 * Math.sin(east / 7) * Math.cos(north / 9);
}

function syntheticDtm(): DTMRaster {
  const size = 600; // 600 m, 1 m cells
  const data = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) data[j * size + i] = groundHeight(i + 0.5 - 300, 300 - (j + 0.5));
  }
  const [x0, y0] = at(-300, -300);
  const [x1, y1] = at(300, 300);
  return new DTMRaster({raster: {data, width: size, height: size, extent: [x0, y0, x1, y1]}, projection: 'EPSG:3857', fillValue: 100});
}

// ---- 2D layer draped on the terrain ------------------------------------------------------------------------------------

function ground(): VectorLayer {
  const source = new VectorSource();
  const area = (west: number, south: number, east: number, north: number, color: string) => {
    const feature = new Feature(new Polygon([[at(west, south), at(east, south), at(east, north), at(west, north), at(west, south)]]));
    feature.setStyle(new Style({fill: new Fill({color})}));
    source.addFeature(feature);
  };
  area(-3000, -3000, 3000, 3000, '#8fae6b'); // meadows, up to the horizon
  area(-11, -13, 13, 11, '#b9b2a4'); // the square
  for (const path of [
    [at(-120, -3), at(-10, -1), at(13, 0), at(120, -2)],
    [at(0, -120), at(1, -12), at(2, 11), at(6, 40), at(-10, 120)],
    [at(-10, 4), at(-50, 30), at(-95, 70)],
  ]) {
    const road = new Feature(new LineString(path));
    road.setStyle(new Style({stroke: new Stroke({color: '#cfc8b8', width: 5})}));
    source.addFeature(road);
  }
  return new VectorLayer({source, properties: {title: '2D layer (draped)'}});
}

// ---- 3D vectors --------------------------------------------------------------------------------------------------------

/** `[west, south, width, depth, height]` in metres. */
const BUILDINGS = [
  [-30, 8, 17, 11, 8],
  [-8, 15, 11, 12, 6],
  [16, 5, 12, 18, 10],
  [-28, -26, 14, 17, 7],
  [-6, -31, 18, 11, 5],
  [20, -24, 15, 16, 8],
  [27, 28, 6, 6, 22], // the church tower
  [-46, -12, 12, 20, 6],
];

function buildings(): Vector3DLayer {
  const features = BUILDINGS.map(([west, south, width, depth, height]) => {
    const feature = new Feature(new Polygon([[at(west, south), at(west + width, south), at(west + width, south + depth), at(west, south + depth), at(west, south)]]));
    feature.set('height', height);
    return feature;
  });
  return new Vector3DLayer({
    source: new VectorSource({features}),
    altitudeMode: 'clampToGround',
    extrude: 'height',
    style: new Style({fill: new Fill({color: '#e3d3b4'}), stroke: new Stroke({color: '#7d6c52', width: 1.5})}),
    properties: {title: 'Buildings (3D vectors)'},
  });
}

// ---- models (metres, Y up, -Z north) -----------------------------------------------------------------------------------

const material = (color: number) => new THREE.MeshStandardMaterial({color, roughness: 0.9});

/** A 3 m high wall in the south of the square. */
function wall(): ModelLayer {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(30, 3, 0.8), material(0x9a8f86));
  mesh.position.y = 1.5;
  const [x, y] = at(5, -42);
  return new ModelLayer({model: mesh, position: [x, y, groundHeight(5, -42)], excavate: false, properties: {title: 'Wall (model)'}});
}

/** Instanced trees on the way up the hill. */
function trees(): ModelLayer {
  const places: number[][] = [];
  for (let i = 0; i < 70; i++) {
    // a loose copse, the same every time
    const east = -62 + 30 * Math.sin(i * 2.4) * Math.sqrt(i / 70);
    const north = 14 + 20 * Math.cos(i * 2.4) * Math.sqrt(i / 70);
    places.push([east, north, 0.7 + 0.5 * ((i * 37) % 11) / 11]);
  }
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.25, 0.35, 2.4, 7).translate(0, 1.2, 0), material(0x6b4a2f), places.length);
  const crowns = new THREE.InstancedMesh(new THREE.ConeGeometry(2.2, 6, 9).translate(0, 5, 0), material(0x2f6b3a), places.length);
  const base = groundHeight(-62, 14);
  const matrix = new THREE.Matrix4();
  places.forEach(([east, north, size], i) => {
    matrix.makeScale(size, size, size).setPosition(east + 62, groundHeight(east, north) - base, 14 - north);
    trunks.setMatrixAt(i, matrix);
    crowns.setMatrixAt(i, matrix);
  });
  const group = new THREE.Group();
  group.add(trunks, crowns);
  const [x, y] = at(-62, 14);
  return new ModelLayer({model: group, position: [x, y, base], excavate: false, properties: {title: 'Trees (model)'}});
}

// ---- example -----------------------------------------------------------------------------------------------------------

/** Where the buttons put the eye: east and north of the centre, and the surface it stands on if not the ground. */
const SPOTS: Array<{label: string; east: number; north: number; base?: number}> = [
  {label: 'Village square', east: 2, north: -4},
  {label: 'On the church tower', east: 30, north: 31, base: groundHeight(30, 31) + 22},
  {label: 'Behind the ridge', east: 84, north: 4},
  {label: 'On the hill', east: -90, north: 62},
];

function create(target: HTMLElement) {
  const tower = new ColladaLayer({
    source: new Collada({url: new URL('./data/lookout.dae', import.meta.url).href}),
    position: at(-95, 70),
    properties: {title: 'Lookout tower (COLLADA)'},
  });
  const house = new IFCLayer({
    source: new IFC({url: new URL('./data/sample-house.ifc', import.meta.url).href, wasmUrl}),
    position: at(40, -44),
    hiddenTypes: ['IfcSpace'],
    properties: {title: 'House (IFC)'},
  });
  const lineOfSight = new LineOfSight({position: at(SPOTS[0].east, SPOTS[0].north), range: 150, hiddenColor: 'rgba(255, 59, 48, 0.35)'});
  const map = createMap(target, {
    center: LON_LAT,
    zoom: 19.1,
    tiltDeg: 52,
    headingDeg: 20,
    dtm: syntheticDtm(),
    exaggeration: 1,
    haze: null,
    layers: [ground(), buildings(), wall(), trees(), tower, house],
    lineOfSight: {lineOfSight, enabled: true},
  });
  map.getView().setCenterElevation(100);

  const host = document.getElementById('layers') ?? map.getOverlayContainerStopEvent();
  const hint = document.createElement('p');
  hint.textContent = 'Green is seen by the eye, red is not. Drag the eye (also onto roofs); drag the arrows next to it, or Shift+drag the eye, to lift it.';
  host.appendChild(hint);
  const buttons = document.createElement('p');
  for (const {label, east, north, base} of SPOTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.margin = '0 4px 4px 0';
    button.addEventListener('click', () => {
      lineOfSight.setPosition(at(east, north), base ?? null);
      lineOfSight.setHeight(1.7);
      map.getView().animate({center: at(east, north), duration: 600});
    });
    buttons.appendChild(button);
  }
  host.appendChild(buttons);
  return map;
}

const lineOfSightExample: Example = {
  id: 'line-of-sight',
  group: 'Analysis',
  title: 'Line of sight',
  description:
    'LineOfSight and LineOfSightControl: what can be seen from an eye which you drag over the map and lift, computed on the GPU for everything the map draws – terrain and its 2D layers, 3D vectors, three.js models, COLLADA, IFC (and 3D Tiles). Every other example has the eye button, too.',
  create,
};

export default lineOfSightExample;
