// Swiss LV95 (EPSG:2056) points, a line and polygons on swissALTI3D. The line and the polygons are draped on the
// terrain; the points are not: they are symbol font icons standing on the ground, each with its own x/y/z rotation
// and an optional height above the ground. The "Style" section of the panel changes symbols, colours, size and placement.
import type Feature from 'spv/Feature';
import GeoJSON from 'spv/format/GeoJSON';
import TileLayer from 'spv/layer/Tile';
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import type SpvMap from 'spv/Map';
import DTMSwissALTI3D from 'spv/source/DTMSwissALTI3D';
import VectorSource from 'spv/source/Vector';
import XYZ from 'spv/source/XYZ';
import Fill from 'spv/style/Fill';
import FontIcon from 'spv/style/FontIcon';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {awsTerrainTiles, createMap, type Example} from './common';
import {registerLV95} from './wfs-common';

// ---- symbol font -------------------------------------------------------------------------------------------------------

const FONT = "'Material Symbols Outlined'";
/** The ligature names used as glyphs; the font request only downloads these (they have to be sorted). */
const GLYPHS = ['camping', 'info', 'local_parking', 'navigation', 'photo_camera', 'restaurant', 'train', 'warning', 'water_drop'];
const FONT_CSS = `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@48,500,1,0&icon_names=${GLYPHS.join(',')}&display=block`;

/** Declares the web font and waits for it: canvas text (the icon textures) does not do that by itself. */
async function loadSymbolFont(): Promise<void> {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FONT_CSS;
  const loaded = new Promise((resolve, reject) => {
    link.onload = resolve;
    link.onerror = () => reject(new Error('the symbol font could not be loaded'));
  });
  document.head.appendChild(link);
  await loaded;
  await document.fonts.load(`32px ${FONT}`, GLYPHS.join(' '));
}

// ---- styles ------------------------------------------------------------------------------------------------------------

/** What the panel changes; rotations (degrees) and the offset (metres) are added to the ones of each feature. */
const settings = {
  size: 36,
  rotation: [0, 0, 0],
  offset: 0,
  lineColor: '#ffd43b',
  lineWidth: 4,
  fillColor: '#40c057',
  fillOpacity: 0.35,
};

const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Point features: `icon` (glyph), `color`, `rx`/`ry`/`rz` (degrees), `fixed` (to the map), `anchor: 'center'`, `offset` (metres above ground). */
function iconStyle(feature: Feature): Style | null {
  if (feature.getGeometry()?.getType() !== 'Point') return null;
  const [rx, ry, rz] = ['rx', 'ry', 'rz'].map((key, i) => rad((Number(feature.get(key)) || 0) + settings.rotation[i]));
  return new Style({
    image: new FontIcon({
      glyph: feature.get('icon'),
      font: FONT,
      size: settings.size,
      color: '#fff',
      background: new Fill({color: feature.get('color')}),
      stroke: new Stroke({color: '#fff', width: 2}),
      anchor: feature.get('anchor') === 'center' ? [0.5, 0.5] : [0.5, 1],
      heightOffset: (Number(feature.get('offset')) || 0) + settings.offset,
      rotationX: rx,
      rotationY: ry,
      rotationZ: rz,
      rotateWithView: !!feature.get('fixed'),
      // icons tipped (nearly) flat follow the slope, which would cut them otherwise
      alignToGround: Math.abs(rx) > rad(60),
    }),
  });
}

function rgba(hex: string, alpha: number): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(alpha);
}

/** Lines and polygons; points get no style here: they are drawn by the 3D layer. */
function drapeStyle(feature: Feature): Style | null {
  switch (feature.get('kind')) {
    case 'trail':
      return new Style({stroke: new Stroke({color: settings.lineColor, width: settings.lineWidth}), zIndex: 1});
    case 'camping':
      return new Style({fill: new Fill({color: rgba(settings.fillColor, settings.fillOpacity)}), stroke: new Stroke({color: settings.fillColor, width: 3})});
    case 'protected':
      return new Style({fill: new Fill({color: 'rgba(250,82,82,0.25)'}), stroke: new Stroke({color: '#e03131', width: 2.5, lineDash: [8, 6]})});
    default:
      return null;
  }
}

// ---- panel -------------------------------------------------------------------------------------------------------------

function field<T extends HTMLElement>(host: HTMLElement, label: string, input: T): HTMLOutputElement {
  const row = document.createElement('label');
  const span = document.createElement('span');
  span.textContent = label;
  const out = document.createElement('output');
  row.append(span, input, out);
  host.appendChild(row);
  return out;
}

function input(type: string, attributes: Record<string, string | number> = {}): HTMLInputElement {
  const element = document.createElement('input');
  element.type = type;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

function slider(host: HTMLElement, label: string, min: number, max: number, step: number, value: number, onInput: (v: number) => void) {
  const element = input('range', {min, max, step});
  const out = field(host, label, element);
  const set = (v: number) => {
    element.value = String(v);
    out.value = String(v);
  };
  set(value);
  element.addEventListener('input', () => {
    out.value = element.value;
    onInput(Number(element.value));
  });
  return set;
}

function colorInput(host: HTMLElement, label: string, value: string, onInput: (v: string) => void): HTMLInputElement {
  const element = input('color');
  element.value = value;
  element.addEventListener('input', () => onInput(element.value));
  field(host, label, element);
  return element;
}

function heading(host: HTMLElement, text: string): void {
  const h = document.createElement('h4');
  h.textContent = text;
  host.appendChild(h);
}

function stylePanel(map: SpvMap, icons: VectorSource, shapes: VectorSource): void {
  const host = document.createElement('div');
  host.className = 'icon-style';
  const style = document.createElement('style');
  style.textContent = '.icon-style select { min-width: 0; width: 100% } .icon-style input[type=color] { width: 100%; height: 22px; padding: 0 }';
  host.appendChild(style);
  (document.getElementById('layers') ?? map.getOverlayContainerStopEvent()).appendChild(host);
  const points = icons.getFeatures();
  // apart, so that a change of an icon does not redraw the textures of the terrain
  const redraw = () => icons.changed();
  const redrape = () => shapes.changed();

  heading(host, 'Style: icons');
  const target = document.createElement('select');
  target.add(new Option('all icons', ''));
  points.forEach((f, i) => target.add(new Option(f.get('name'), String(i))));
  field(host, 'Icon', target);
  const selected = (): Feature | undefined => (target.value === '' ? undefined : points[Number(target.value)]);
  const apply = (key: string, value: unknown) => {
    for (const f of selected() ? [selected()!] : points) f.set(key, value);
    redraw();
  };

  const symbol = document.createElement('select');
  for (const glyph of GLYPHS) symbol.add(new Option(glyph.replace('_', ' '), glyph));
  symbol.addEventListener('change', () => apply('icon', symbol.value));
  field(host, 'Symbol', symbol);
  const color = colorInput(host, 'Colour', '#1c6dd0', (v) => apply('color', v));
  const rotations = ['rx', 'ry', 'rz'].map((key, i) =>
    // beyond 90° about x or y the icons swing below their ground point
    slider(host, `Rotate ${'XYZ'[i]} °`, i < 2 ? -90 : -180, i < 2 ? 90 : 180, 5, 0, (v) => {
      const feature = selected();
      if (feature) feature.set(key, v);
      else settings.rotation[i] = v;
      redraw();
    }),
  );
  const offset = slider(host, 'Above m', 0, 100, 2, 0, (v) => {
    const feature = selected();
    if (feature) feature.set('offset', v);
    else settings.offset = v;
    redraw();
  });
  const fixed = input('checkbox');
  fixed.addEventListener('change', () => apply('fixed', fixed.checked));
  field(host, 'Fixed to map', fixed);
  slider(host, 'Size px', 16, 80, 2, settings.size, (v) => {
    settings.size = v;
    redraw();
  });

  /** Shows the values of the chosen icon; for "all icons" rotations and height are the common offsets. */
  const sync = () => {
    const feature = selected();
    symbol.value = feature?.get('icon') ?? '';
    color.value = feature?.get('color') ?? '#1c6dd0';
    fixed.indeterminate = !feature && points.some((f) => f.get('fixed')) && !points.every((f) => f.get('fixed'));
    fixed.checked = feature ? !!feature.get('fixed') : points.every((f) => f.get('fixed'));
    rotations.forEach((set, i) => set(feature ? Number(feature.get(['rx', 'ry', 'rz'][i])) || 0 : settings.rotation[i]));
    offset(feature ? Number(feature.get('offset')) || 0 : settings.offset);
  };
  target.addEventListener('change', sync);
  sync();

  heading(host, 'Style: line and polygon');
  colorInput(host, 'Line', settings.lineColor, (v) => {
    settings.lineColor = v;
    redrape();
  });
  slider(host, 'Width px', 1, 12, 1, settings.lineWidth, (v) => {
    settings.lineWidth = v;
    redrape();
  });
  colorInput(host, 'Campsite', settings.fillColor, (v) => {
    settings.fillColor = v;
    redrape();
  });
  slider(host, 'Opacity', 0, 1, 0.05, settings.fillOpacity, (v) => {
    settings.fillOpacity = v;
    redrape();
  });
}

// ---- example -----------------------------------------------------------------------------------------------------------

const example: Example = {
  id: 'vector-icons',
  group: '3D vectors (not draped)',
  title: 'Symbol font icons on the ground (LV95)',
  description:
    'EPSG:2056 vector data on swissALTI3D: the line and the polygons are draped, the point icons (Material Symbols) are not – they stand on the ground and can be rotated about x, y and z – Lauterbrunnen.',
  create: async (target) => {
    registerLV95();
    const [response] = await Promise.all([fetch(new URL('./data/lv95-icons.geojson', import.meta.url).href), loadSymbolFont().catch((e) => console.warn(e))]);
    if (!response.ok) throw new Error(`sample data: ${response.status}`);
    // LV95 in, the projection of the view (Web Mercator) out
    const features = new GeoJSON({dataProjection: 'EPSG:2056'}).readFeatures(await response.json(), {featureProjection: 'EPSG:3857'});
    const isPoint = (f: Feature) => f.getGeometry()?.getType() === 'Point';
    const icons = new VectorSource({features: features.filter(isPoint)});
    const shapes = new VectorSource({features: features.filter((f) => !isPoint(f))});

    const map = createMap(target, {
      center: [7.9085, 46.5928],
      zoom: 16,
      headingDeg: 195,
      tiltDeg: 58,
      exaggeration: 1,
      dtm: new DTMSwissALTI3D({fallback: awsTerrainTiles()}),
      layers: [
        new TileLayer({
          properties: {title: 'SWISSIMAGE orthophoto'},
          source: new XYZ({
            url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
            maxZoom: 19,
            attributions: '© swisstopo SWISSIMAGE',
            crossOrigin: 'anonymous',
          }),
        }),
        new VectorLayer({properties: {title: 'Trail and areas (draped)'}, source: shapes, style: drapeStyle}),
        new Vector3DLayer({properties: {title: 'Icons (on the ground)'}, source: icons, altitudeMode: 'clampToGround', style: iconStyle}),
      ],
    });
    stylePanel(map, icons, shapes);
    return map;
  },
};

export default example;
