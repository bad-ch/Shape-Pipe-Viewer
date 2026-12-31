// Shared view of the examples with every kind of geometry (JSON-FG, GML): a VectorSource loaded from a file, areas
// draped on the terrain, lines and points lying on it, solids in 3D, numbered like the list of a panel which shows,
// opens and saves the features.
import Feature from 'spv/Feature';

import {Point} from 'spv/geom/geometries';
import {MultiPolyhedron, MultiPrism, Polyhedron, Prism} from 'spv/geom/solids';
import TerrainLayer from 'spv/layer/Terrain';
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import type SpvMap from 'spv/Map';
import VectorSource, {type FeatureFormat} from 'spv/source/Vector';
import Fill from 'spv/style/Fill';
import FontIcon from 'spv/style/FontIcon';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {awsTerrainTiles, createMap} from './common';

export const PROJECTION = 'EPSG:3857';

const CSS = `
.geo-panel{position:absolute;z-index:4;right:10px;top:44px;width:300px;max-height:calc(100% - 104px);overflow:auto;box-sizing:border-box;
  background:rgba(255,255,255,.95);border-radius:12px;box-shadow:0 10px 30px rgba(10,30,55,.25);padding:12px 14px;color:#16263a;font:13px/1.4 system-ui,sans-serif}
.geo-panel h4{margin:12px 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7b8f}
.geo-panel h4:first-child{margin-top:0}
.geo-panel input[type=file]{width:100%;margin:0 0 6px;font:inherit}
.geo-panel button{font:inherit;padding:4px 8px;margin:0 4px 4px 0;border:1px solid #d3dce6;border-radius:7px;background:#fff;color:inherit;cursor:pointer}
.geo-panel ol{margin:0;padding:0 0 0 22px;max-height:230px;overflow:auto}
.geo-panel li{cursor:pointer;padding:1px 0}
.geo-panel li:hover{text-decoration:underline}
.geo-panel li.selected{font-weight:600}
.geo-panel pre{margin:0;max-height:200px;overflow:auto;background:#f2f5f8;border-radius:7px;padding:8px;font:11px/1.35 ui-monospace,monospace;white-space:pre-wrap;word-break:break-all}
.geo-panel p{margin:4px 0 0;color:#6b7b8f}
.geo-panel p.error{color:#b00020}
`;

function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, content = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  parent.appendChild(node);
  return node;
}

/** One colour for each `featureType`. */
const COLORS: Record<string, string> = {
  point: '#e8590c',
  line: '#0057ff',
  area: '#7c3aed',
  mixed: '#0f766e',
  arc: '#d6006c',
  curve: '#b45309',
  'curved area': '#15803d',
  mast: '#dc2626',
  wall: '#c2410c',
  building: '#2563eb',
};

/** Creates the style of a `featureType` once. */
function byType(create: (color: string, featureType: string) => Style): (feature: Feature) => Style {
  const styles = new Map<string, Style>();
  return (feature) => {
    const featureType = feature.get('featureType');
    let style = styles.get(featureType);
    if (!style) styles.set(featureType, (style = create(COLORS[featureType] ?? '#475569', featureType)));
    return style;
  };
}

/** The areas: painted into the terrain texture. */
const fillStyle = byType((color) => new Style({fill: new Fill({color: `${color}66`})}));

/** Lines, outlines and points: 3D objects on the ground, with sizes in screen pixels at every zoom. */
const lineStyle = byType(
  (color) =>
    new Style({
      stroke: new Stroke({color, width: 5}),
      // a disc lying on the ground
      image: new FontIcon({glyph: ' ', font: 'sans-serif', size: 32, anchor: [0.5, 0.5], background: new Fill({color}), stroke: new Stroke({color: '#fff', width: 3}), rotationX: Math.PI / 2, alignToGround: true}),
    }),
);

const solidStyle = byType((color, featureType) => new Style({fill: new Fill({color}), stroke: new Stroke({color: '#14213d', width: featureType === 'mast' ? 5 : 1.5})}));

const isSolid = (feature: Feature) => {
  const g = feature.getGeometry();
  return g instanceof Prism || g instanceof MultiPrism || g instanceof Polyhedron || g instanceof MultiPolyhedron;
};

export type GeometryViewerOptions = {
  /** The file which is loaded first. */
  url: string;
  /** Reads it, and the files opened later. */
  format: FeatureFormat;
  /** `accept` of the file input. */
  accept: string;
  /** View at the start. */
  center: [number, number];
  zoom: number;
  /** Title and text of the box which shows the selected feature. */
  codeTitle: string;
  describe: (feature: Feature) => string;
  /** The "save as" buttons; `write` gets the features in web mercator. */
  downloads: {label: string; name: string; type: string; write: (features: Feature[]) => string}[];
};

export function createGeometryViewer(target: HTMLElement, options: GeometryViewerOptions): SpvMap {
  const {format} = options;
  const source = new VectorSource({url: options.url, format});
  // three views of one source: areas are draped on the ground, lines and points lie on it, solids keep their heights
  const draped = new VectorLayer({
    properties: {title: 'Areas'},
    source,
    style: (f: Feature) => (isSolid(f) ? null : fillStyle(f)),
  });
  const lines = new Vector3DLayer({
    properties: {title: 'Curves, lines and points'},
    source,
    altitudeMode: 'clampToGround',
    // close to the ground, and in short pieces so that the terrain does not cut into the wide lines
    heightOffset: 0.5,
    maxSegmentLength: 5,
    style: (f: Feature) => (isSolid(f) ? null : lineStyle(f)),
  });
  const solids = new Vector3DLayer({
    properties: {title: 'Solids'},
    source,
    altitudeMode: 'absolute',
    style: (f: Feature) => (isSolid(f) ? solidStyle(f) : null),
  });
  // a number at the south side of every feature, as in the list
  const labels = new VectorSource();
  const numbers = new Vector3DLayer({
    properties: {title: 'Numbers'},
    source: labels,
    altitudeMode: 'clampToGround',
    style: (f: Feature) =>
      new Style({image: new FontIcon({glyph: f.get('label'), font: 'system-ui, sans-serif', fontWeight: '600', size: 26, color: '#fff', background: new Fill({color: '#14213d'})})}),
  });

  // Draped layers are textures on the terrain tiles. By default the tiles stop refining two levels below the elevation
  // data (here z15, about 3 m per texel), which is blurred when zoomed in: refine further and use larger textures.
  const terrain = new TerrainLayer({source: awsTerrainTiles(), minDrapeZoom: 6, maxZoom: 21, drapeSize: 512, properties: {title: 'Terrain'}});
  const map = createMap(target, {center: options.center, zoom: options.zoom, tiltDeg: 52, headingDeg: 0, osm: 0.75, exaggeration: 1, haze: null, terrain, layers: [draped, lines, solids, numbers]});

  const host = map.getOverlayContainerStopEvent();
  element(host, 'style', CSS);
  const panel = element(host, 'div');
  panel.className = 'geo-panel';
  element(panel, 'h4', 'Geometry types');
  const list = element(panel, 'ol');
  const status = element(panel, 'p', 'loading…');
  element(panel, 'h4', options.codeTitle);
  const code = element(panel, 'pre', 'Click a feature in the list.');
  element(panel, 'h4', 'Open a file');
  const input = element(panel, 'input');
  input.type = 'file';
  input.accept = options.accept;
  element(panel, 'h4', 'Save as');
  const save = element(panel, 'div');

  for (const {label, name, type, write} of options.downloads) {
    element(save, 'button', label).addEventListener('click', () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([write(source.getFeatures())], {type}));
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  }

  const zoomTo = (extent: number[]) => map.getView().fit(extent, {padding: [140, 360, 140, 340], maxZoom: 17.2, duration: 600});

  const show = () => {
    const features = source.getFeatures();
    status.className = '';
    status.textContent = `${features.length} features`;
    list.replaceChildren();
    code.textContent = 'Click a feature in the list.';
    labels.clear();
    features.forEach((feature, i) => {
      const geometry = feature.getGeometry();
      const item = element(list, 'li', String(feature.get('name') ?? geometry?.getType() ?? 'no geometry'));
      item.addEventListener('click', () => {
        list.querySelector('.selected')?.classList.remove('selected');
        item.classList.add('selected');
        code.textContent = options.describe(feature);
        if (geometry) zoomTo(geometry.getExtent());
      });
      if (!geometry) return;
      const [minX, minY, maxX] = geometry.getExtent();
      labels.addFeature(new Feature({geometry: new Point([(minX + maxX) / 2, minY - 45]), label: String(i + 1)}));
    });
  };
  const fail = (error: unknown) => {
    status.className = 'error';
    status.textContent = String(error);
  };
  source.on('featuresloadend', show);
  source.on('featuresloaderror', (e: any) => fail(e.error));

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const features = format.readFeatures(await file.text(), {featureProjection: PROJECTION});
      source.clear();
      source.addFeatures(features);
      show();
      if (features.some((f) => f.getGeometry())) zoomTo(source.getExtent());
    } catch (error) {
      fail(error);
    }
  });

  return map;
}
