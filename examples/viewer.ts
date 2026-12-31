import DirectionalLight from 'spv/light/DirectionalLight';
import SunLight from 'spv/light/SunLight';
import type SpvMap from 'spv/Map';
import {DEFAULT_HAZE} from './common';
import {downloadProgress, trackDownloads} from './download-progress';
import {layerSwitcher} from './layer-switcher';
import {examples} from './registry';

const id = new URLSearchParams(location.search).get('id') ?? examples[0].id;
const example = examples.find((e) => e.id === id) ?? examples[0];
const panel = document.getElementById('panel')!;
document.title = `Shape-Pipe-Viewer – ${example.title}`;
panel.innerHTML = `<h3>${example.title}</h3><div id="backend">Renderer: starting…</div><p>${example.description}</p><a href="./index.html">&larr; all examples</a><div id="progress"></div><div id="ctl"></div><div id="layers"></div><div id="status">loading…</div>
<div class="hint"></div>`;

function slider(host: HTMLElement, label: string, min: number, max: number, value: number, step: number, onInput: (v: number) => void): void {
  const l = document.createElement('label');
  const out = document.createElement('span');
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  out.textContent = String(Math.round(value * 10) / 10);
  input.addEventListener('input', () => {
    out.textContent = String(Math.round(+input.value * 10) / 10);
    onInput(+input.value);
  });
  l.append(label, input, out);
  host.appendChild(l);
  (l as any).sync = (v: number) => {
    input.value = String(v);
    out.textContent = String(Math.round(v * 10) / 10);
  };
}

function controls(map: SpvMap): void {
  const host = document.getElementById('ctl')!;
  const view = map.getView();
  const deg = 180 / Math.PI;
  const flat = map.getMode() === '2d';
  document.querySelector('#panel .hint')!.textContent = `Drag: pan · wheel: zoom · Shift+drag: zoom box · right/middle drag or Alt+Shift+drag: rotate${flat ? '' : ' & tilt'}`;
  if (!flat) slider(host, 'Tilt °', 0, 85, view.getTilt() * deg, 1, (v) => view.setTilt(v / deg));
  const tiltSlider: any = flat ? null : host.lastElementChild;
  slider(host, 'Heading °', -180, 180, -view.getRotation() * deg, 1, (v) => view.setRotation(-v / deg));
  const headingSlider: any = host.lastElementChild;
  const sync = () => {
    tiltSlider?.sync(view.getTilt() * deg);
    headingSlider.sync(-view.getRotation() * deg);
  };
  view.on('change:tilt', sync);
  view.on('change:rotation', sync);
  // the rest is about relief and depth, which a 2D map does not have
  if (flat) return;
  slider(host, 'Exaggeration', 1, 6, map.getExaggeration(), 0.1, (v) => map.setExaggeration(v));
  const sun = map.getLights().getArray().find((l): l is DirectionalLight => l instanceof DirectionalLight && !(l instanceof SunLight));
  if (sun) {
    slider(host, 'Sun azimuth', 0, 360, sun.getAzimuth(), 1, (v) => sun.setAzimuth(v));
    slider(host, 'Sun height', 5, 90, sun.getElevation(), 1, (v) => sun.setElevation(v));
  }
  const wf = document.createElement('label');
  wf.innerHTML = '<span>Wireframe</span><input type="checkbox"><span></span>';
  wf.querySelector('input')!.addEventListener('change', (e) => (map.getTerrain() as any)?.setWireframe((e.target as HTMLInputElement).checked));
  host.appendChild(wf);
  // haze: blur and fog beyond a distance (here a multiple of the camera distance to the view centre)
  const haze = map.getHaze() ?? DEFAULT_HAZE;
  const toggle = document.createElement('label');
  toggle.innerHTML = '<span>Haze</span><input type="checkbox"><span></span>';
  const enabled = toggle.querySelector('input')!;
  enabled.checked = !!map.getHaze();
  host.appendChild(toggle);
  const applyHaze = () => map.setHaze(enabled.checked ? {...haze} : null);
  enabled.addEventListener('change', applyHaze);
  slider(host, 'Sharp up to', 0.6, 6, haze.distance, 0.1, (v) => {
    haze.distance = v;
    enabled.checked = true;
    applyHaze();
  });
}

// before the example is created, so that its first requests are counted
downloadProgress(document.getElementById('progress')!, trackDownloads());

const status = document.getElementById('status')!;
const backend = document.getElementById('backend')!;
Promise.resolve(example.create(document.getElementById('map')!)).then(
  (map) => {
    (window as any).map = map;
    void map.whenRendererReady().then(() => {
      const name = map.getRendererBackend();
      backend.dataset.backend = name ?? '';
      backend.textContent = `Renderer: ${name === 'webgpu' ? 'WebGPU' : name === 'webgl' ? 'WebGL 2 (fallback)' : 'not available'}`;
    });
    controls(map);
    if (!example.ownLayerSwitcher) layerSwitcher(document.getElementById('layers')!, map);
    map.on('loadstart', () => (status.textContent = 'loading…'));
    map.on('loadend', () => {
      const v = map.getView();
      status.textContent = `ready · zoom ${v.getZoom()!.toFixed(1)} · terrain ${map.getTerrain()?.getSource()?.constructor.name}`;
    });
    map.render();
  },
  (err) => {
    status.textContent = 'error: ' + err;
    backend.hidden = true;
    console.error(err);
  },
);
