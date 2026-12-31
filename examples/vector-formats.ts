// KML, GPX and WKT as data sources: a VectorSource loads a file with `url` + `format`. The panel opens or drops other
// files of these formats (and GeoJSON) and saves the features in any of them.
import type Feature from 'spv/Feature';
import GeoJSON from 'spv/format/GeoJSON';
import GML from 'spv/format/GML';
import GPX from 'spv/format/GPX';
import JSONFG from 'spv/format/JSONFG';
import KML from 'spv/format/KML';
import WKT from 'spv/format/WKT';
import {LineString, MultiLineString, MultiPoint, Point} from 'spv/geom/geometries';
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import type SpvMap from 'spv/Map';
import VectorSource from 'spv/source/Vector';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';

type FormatName = 'KML' | 'GPX' | 'WKT' | 'GML' | 'JSON-FG' | 'GeoJSON';

const PROJECTION = 'EPSG:3857';

const FORMATS = {
  KML: {extensions: ['.kml'], format: new KML(), type: 'application/vnd.google-earth.kml+xml'},
  GPX: {extensions: ['.gpx'], format: new GPX(), type: 'application/gpx+xml'},
  // WKT names no projection: these files are in longitude and latitude
  WKT: {extensions: ['.wkt', '.txt'], format: new WKT({dataProjection: 'EPSG:4326'}), type: 'text/plain'},
  GML: {extensions: ['.gml', '.xml'], format: new GML(), type: 'application/gml+xml'},
  // before GeoJSON: `.fg.json` also ends with `.json`
  'JSON-FG': {extensions: ['.fg.json', '.jsonfg'], format: new JSONFG(), type: 'application/geo+json'},
  GeoJSON: {extensions: ['.geojson', '.json'], format: new GeoJSON(), type: 'application/geo+json'},
};

const CSS = `
.fmt-panel{position:absolute;z-index:4;right:10px;top:44px;width:260px;max-height:calc(100% - 104px);overflow:auto;box-sizing:border-box;
  background:rgba(255,255,255,.94);border-radius:12px;box-shadow:0 10px 30px rgba(10,30,55,.25);padding:12px 14px;color:#16263a;font:13px/1.4 system-ui,sans-serif}
.fmt-panel h4{margin:12px 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7b8f}
.fmt-panel h4:first-child{margin-top:0}
.fmt-panel input[type=file]{width:100%;margin:0 0 6px;font:inherit}
.fmt-panel button{font:inherit;padding:4px 8px;margin:0 4px 4px 0;border:1px solid #d3dce6;border-radius:7px;background:#fff;color:inherit;cursor:pointer}
.fmt-panel ul{margin:0;padding:0;list-style:none}
.fmt-panel li{display:flex;justify-content:space-between;gap:8px;padding:2px 0;cursor:pointer}
.fmt-panel li span{color:#6b7b8f;font-size:12px;white-space:nowrap}
.fmt-panel li:hover b{text-decoration:underline}
.fmt-panel li b{font-weight:400;overflow-wrap:anywhere}
.fmt-panel p{margin:4px 0 0;color:#6b7b8f}
.fmt-panel p.error{color:#b00020}
`;

function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, content = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  parent.appendChild(node);
  return node;
}

const dot = (color: string, radius = 6) => new CircleStyle({radius, fill: new Fill({color}), stroke: new Stroke({color: '#fff', width: 2})});

/** For features which bring no style of their own: all but KML. */
const POINT_STYLE = new Style({image: dot('#e8590c')});
const LINE_STYLE = new Style({stroke: new Stroke({color: '#0057ff', width: 4})});
const TRACK_STYLE = new Style({stroke: new Stroke({color: '#ff2d55', width: 4})});
const AREA_STYLE = new Style({fill: new Fill({color: 'rgba(124,58,237,0.3)'}), stroke: new Stroke({color: '#6d28d9', width: 2}), image: dot('#e8590c')});

function styleOf(feature: Feature): Style {
  const geometry = feature.getGeometry();
  if (geometry instanceof Point || geometry instanceof MultiPoint) return POINT_STYLE;
  if (geometry instanceof LineString) return LINE_STYLE;
  if (geometry instanceof MultiLineString) return TRACK_STYLE;
  return AREA_STYLE;
}

type Setup = {
  file: string;
  format: 'KML' | 'GPX' | 'WKT';
  center: [number, number];
  zoom: number;
  headingDeg: number;
  /** Lines and points as 3D geometry on the ground instead of being draped. */
  threeD?: boolean;
};

function create(setup: Setup, target: HTMLElement): SpvMap {
  // the data source: the file is requested and read when the layer is drawn
  const source = new VectorSource({
    url: new URL(`./data/${setup.file}`, import.meta.url).href,
    format: FORMATS[setup.format].format,
  });
  const properties = {title: `${setup.format} features`};
  const layer = setup.threeD
    ? new Vector3DLayer({properties, source, style: styleOf, altitudeMode: 'clampToGround', heightOffset: 8})
    : new VectorLayer({properties, source, style: styleOf});
  const map = createMap(target, {center: setup.center, zoom: setup.zoom, headingDeg: setup.headingDeg, osm: true, exaggeration: 1.2, layers: [layer]});

  const host = map.getOverlayContainerStopEvent();
  element(host, 'style', CSS);
  const panel = element(host, 'div');
  panel.className = 'fmt-panel';

  element(panel, 'h4', 'Open or drop a file');
  const input = element(panel, 'input');
  input.type = 'file';
  input.accept = Object.values(FORMATS).flatMap((f) => f.extensions).join(',');
  const status = element(panel, 'p', 'loading…');

  element(panel, 'h4', 'Save as');
  const save = element(panel, 'div');
  for (const name of Object.keys(FORMATS) as FormatName[]) element(save, 'button', name).addEventListener('click', () => download(name));

  element(panel, 'h4', 'Features');
  const list = element(panel, 'ul');

  const zoomTo = (extent: number[], maxZoom: number) => map.getView().fit(extent, {padding: [80, 300, 80, 80], maxZoom, duration: 600});

  const showFeatures = () => {
    const features = source.getFeatures();
    status.className = '';
    status.textContent = `${features.length} feature${features.length === 1 ? '' : 's'}`;
    list.replaceChildren();
    for (const feature of features) {
      const geometry = feature.getGeometry();
      const item = element(list, 'li');
      element(item, 'b', String(feature.get('name') ?? '(no name)'));
      element(item, 'span', geometry?.getType() ?? 'no geometry');
      if (geometry) item.addEventListener('click', () => zoomTo(geometry.getExtent(), 15));
    }
  };
  const fail = (error: unknown) => {
    status.className = 'error';
    status.textContent = String(error);
  };
  source.on('featuresloadend', showFeatures);
  source.on('featuresloaderror', (e: any) => fail(e.error));

  async function open(file: File): Promise<void> {
    const name = file.name.toLowerCase();
    const found = Object.values(FORMATS).find((f) => f.extensions.some((e) => name.endsWith(e)));
    if (!found) return fail(`Unknown file type: ${file.name}`);
    try {
      const features = found.format.readFeatures(await file.text(), {featureProjection: PROJECTION});
      source.clear();
      source.addFeatures(features);
      showFeatures();
      if (features.some((f) => f.getGeometry())) zoomTo(source.getExtent(), 16);
    } catch (error) {
      fail(error);
    }
  }

  function download(name: FormatName): void {
    const {format, type, extensions} = FORMATS[name];
    const text = format.writeFeatures(source.getFeatures(), {featureProjection: PROJECTION, dataProjection: 'EPSG:4326'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], {type}));
    link.download = `features${extensions[0]}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  input.addEventListener('change', () => {
    if (input.files?.[0]) void open(input.files[0]);
    input.value = '';
  });
  target.addEventListener('dragover', (e) => e.preventDefault());
  target.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files[0];
    if (file) void open(file);
  });

  return map;
}

const GROUP = 'Vector file formats';

const vectorFormats: Example[] = [
  {
    id: 'format-kml',
    group: GROUP,
    title: 'KML',
    description:
      'VectorSource with the KML format: placemarks with the styles of the file (polygon with a hole, line, coloured points), draped on the terrain – Interlaken. Open or drop your own .kml, .gpx, .wkt or .geojson file and save it in another format.',
    create: (t) => create({file: 'sample-interlaken.kml', format: 'KML', center: [7.861, 46.687], zoom: 14.3, headingDeg: 340}, t),
  },
  {
    id: 'format-gpx',
    group: GROUP,
    title: 'GPX',
    description:
      'VectorSource with the GPX format: a track with two segments, a route and waypoints as 3D vectors on the ground – Zermatt to the Hörnlihütte. Open or drop your own .gpx file and save it as KML, WKT or GeoJSON.',
    create: (t) => create({file: 'sample-zermatt.gpx', format: 'GPX', center: [7.713, 46.0], zoom: 12.6, headingDeg: 240, threeD: true}, t),
  },
  {
    id: 'format-wkt',
    group: GROUP,
    title: 'WKT (Well-Known Text)',
    description:
      'VectorSource with the WKT format: polygons, multi polygons, a line and points from a text file in longitude and latitude, draped on the terrain – Lauterbrunnen valley.',
    create: (t) => create({file: 'sample-lauterbrunnen.wkt', format: 'WKT', center: [7.907, 46.59], zoom: 13.6, headingDeg: 180}, t),
  },
];

export default vectorFormats;
