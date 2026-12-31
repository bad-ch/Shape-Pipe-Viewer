// A COLLADA model on the terrain, placed by the geographic location in the file: turn it, move it with the mouse, look
// through it, let it dig into the ground, or open your own .dae file.
import TranslateModel from 'spv/interaction/TranslateModel';
import ColladaLayer from 'spv/layer/Collada';
import type SpvMap from 'spv/Map';
import {toLonLat} from 'spv/proj';
import Collada from 'spv/source/Collada';
import {createMap, type Example} from './common';

const CSS = `
.dae-panel{position:absolute;z-index:4;right:10px;top:44px;width:270px;max-height:calc(100% - 104px);overflow:auto;box-sizing:border-box;
  background:rgba(255,255,255,.94);border-radius:12px;box-shadow:0 10px 30px rgba(10,30,55,.25);padding:12px 14px;color:#16263a;font:13px/1.4 system-ui,sans-serif}
.dae-panel h4{margin:12px 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7b8f}
.dae-panel h4:first-child{margin-top:0}
.dae-panel input[type=file],.dae-panel input[type=range]{width:100%;margin:0 0 6px;font:inherit}
.dae-panel button{font:inherit;padding:4px 8px;border:1px solid #d3dce6;border-radius:7px;background:#fff;color:inherit;cursor:pointer}
.dae-panel label{display:flex;gap:6px;align-items:center;margin-top:4px;cursor:pointer}
.dae-panel table{width:100%;border-collapse:collapse;font-size:12px}
.dae-panel th{font-weight:400;text-align:left;color:#6b7b8f;padding:1px 8px 1px 0;vertical-align:top}
.dae-panel td{padding:1px 0;text-align:right;overflow-wrap:anywhere}
.dae-panel p{margin:4px 0 0;color:#6b7b8f}
.dae-panel p.error{color:#b00020}
`;

function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, content = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  parent.appendChild(node);
  return node;
}

function checkbox(parent: HTMLElement, title: string, onChange: (on: boolean) => void): void {
  const label = element(parent, 'label');
  const box = element(label, 'input');
  box.type = 'checkbox';
  label.append(title);
  box.addEventListener('change', () => onChange(box.checked));
}

function create(target: HTMLElement): SpvMap {
  let source = new Collada({url: new URL('./data/lookout.dae', import.meta.url).href});
  const layer = new ColladaLayer({source, properties: {title: 'COLLADA model'}});
  // on the Gurten, a hill above Bern
  const map = createMap(target, {center: [7.4382, 46.91888], zoom: 19.5, tiltDeg: 68, headingDeg: 330, osm: true, exaggeration: 1, haze: null, layers: [layer]});
  const move = new TranslateModel({layers: [layer]});
  move.setActive(false);
  map.addInteraction(move);

  const host = map.getOverlayContainerStopEvent();
  element(host, 'style', CSS);
  const panel = element(host, 'div');
  panel.className = 'dae-panel';

  element(panel, 'h4', 'Model');
  const file = element(panel, 'input');
  file.type = 'file';
  file.accept = '.dae';
  file.addEventListener('change', () => file.files?.[0] && void openFile(file.files[0]));
  const zoom = () => {
    const extent = layer.getBoundingExtent();
    if (extent) map.getView().fit(extent, {padding: [160, 320, 100, 300], maxZoom: 20, duration: 600});
  };
  element(panel, 'button', 'Zoom to model').addEventListener('click', zoom);
  const status = element(panel, 'p');

  element(panel, 'h4', 'View');
  checkbox(panel, 'X-ray', (on) => layer.setOpacity(on ? 0.3 : 1));
  checkbox(panel, 'Cut terrain', (on) => layer.setExcavate(on ? 'pit' : false));
  checkbox(panel, 'Move with the mouse (Shift: up and down)', (on) => move.setActive(on));

  element(panel, 'h4', 'Heading');
  const heading = element(panel, 'input');
  heading.type = 'range';
  heading.min = '-180';
  heading.max = '180';
  heading.value = '0';
  heading.addEventListener('input', () => layer.setHeading((Number(heading.value) * Math.PI) / 180));

  element(panel, 'h4', 'File');
  const info = element(panel, 'table');
  element(panel, 'h4', 'Position');
  const position = element(panel, 'p');

  const showPosition = () => {
    const [x, y, height] = layer.getPosition();
    const [lon, lat] = toLonLat([x, y], map.getView().getProjection());
    position.textContent = `${lat.toFixed(5)}°, ${lon.toFixed(5)}°, ${height.toFixed(1)} m`;
  };
  layer.addChangeListener('position', showPosition);

  const row = (key: string, value: string) => {
    if (!value) return;
    const tr = element(info, 'tr');
    element(tr, 'th', key);
    element(tr, 'td', value);
  };

  async function load(model: Collada): Promise<void> {
    status.className = '';
    status.textContent = 'reading the model…';
    info.replaceChildren();
    try {
      await model.ready();
    } catch (err) {
      status.className = 'error';
      status.textContent = String(err);
      return;
    }
    if (layer.getSource() !== model) return;
    const asset = model.getAsset()!;
    status.textContent = model.getSite() ? '' : 'Not georeferenced: placed at the centre of the view.';
    let triangles = 0;
    layer.getModel()!.traverse((object: any) => {
      if (object.isMesh) triangles += (object.geometry.index ?? object.geometry.attributes.position).count / 3;
    });
    row('Title', asset.title);
    row('Author', asset.author);
    row('Written by', asset.authoringTool);
    row('Created', asset.created.slice(0, 10));
    row('Unit', `${asset.unit} m`);
    row('Up axis', asset.upAxis.replace('_UP', ''));
    row('Triangles', String(Math.round(triangles)));
    showPosition();
  }

  async function openFile(chosen: File): Promise<void> {
    const data = await chosen.arrayBuffer();
    const previous = source;
    source = new Collada({data});
    // a file without georeference goes to what is looked at, not to where the last one was
    layer.setSource(source);
    previous.dispose();
    heading.value = '0';
    await load(source);
    zoom();
  }

  void load(source);
  return map;
}

const collada: Example = {
  id: 'collada',
  group: '3D models',
  title: 'COLLADA model',
  description:
    'Collada source and ColladaLayer: a lookout tower and a hut from a .dae file, placed by the geographic location of its asset and standing on the terrain. Turn and move it, look through it, or open your own .dae file.',
  create,
};

export default collada;
