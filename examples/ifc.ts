/// <reference types="vite/client" />
// Building information models (IFC) on the terrain: click an element to see its metadata, show single floors, hide
// element classes or single elements, look inside with X-ray, make the ground see-through to see what is buried, or open
// your own .ifc file. A small house and a large campus.
import SelectElement from 'spv/interaction/SelectElement';
import IFCLayer from 'spv/layer/IFC';
import type SpvMap from 'spv/Map';
import IFC from 'spv/source/IFC';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import {createMap, type Example} from './common';
import {IFCPanel, type GroundMode} from './ifc-panel';

type Model = {
  id: string;
  title: string;
  description: string;
  url: string;
  /** Initial view. */
  center: [number, number];
  zoom: number;
  headingDeg: number;
  /** Classes hidden at the start. */
  hiddenTypes: string[];
};

/** Storeys of a building with this name hold utilities and soil layers: they stay in the ground. */
const BURIED = 'Underground · ';

const MODELS: Model[] = [
  {
    id: 'ifc',
    title: 'IFC building with element metadata',
    description:
      'IFC source and IFCLayer: a building information model, placed by the latitude, longitude and true north of its IfcSite. Click an element to see its attributes, type, materials, property sets and quantities.',
    url: new URL('./data/sample-house.ifc', import.meta.url).href,
    // flat farmland in the Grosses Moos, where its IfcSite says
    center: [7.106, 47.0045],
    zoom: 21,
    headingDeg: 30,
    hiddenTypes: ['IfcSpace'],
  },
  {
    id: 'ifc-campus',
    title: 'IFC campus: 7900 elements above and below ground',
    description:
      'A large model: an office tower with four basement floors, structure, curtain wall, furniture, heating, ventilation and sprinklers, a steel workshop hall, and buried utilities, a service tunnel, boreholes and geothermal probes. Pick a floor or "Underground only", make the ground see-through, click anything for its type, systems, zones, classification and property sets.',
    url: new URL('./data/campus.ifc', import.meta.url).href,
    center: [7.1103, 47.00595],
    zoom: 19.3,
    headingDeg: 25,
    // ceilings would hide the services from above
    hiddenTypes: ['IfcSpace', 'IfcCovering'],
  },
];

function zoomToModel(map: SpvMap, layer: IFCLayer): void {
  const extent = layer.getBoundingExtent();
  if (extent) map.getView().fit(extent, {padding: [120, 340, 80, 300], duration: 600});
}

function create(model: Model, target: HTMLElement): SpvMap {
  const source = new IFC({url: model.url, wasmUrl});
  /** Whether the storey of the current file is one of buried things. */
  const isBuried = (id: number | null) => layer.getSource()!.getStoreys().some((s) => s.id === id && s.name.startsWith(BURIED));
  // 'pit': ground that would stick through floors, and into the basements, is removed
  const layer: IFCLayer = new IFCLayer({
    source,
    excavate: 'pit',
    excavateFilter: (element) => !isBuried(element.storey),
    hiddenTypes: model.hiddenTypes,
    properties: {title: 'IFC model'},
  });
  const map = createMap(target, {center: model.center, zoom: model.zoom, tiltDeg: 55, headingDeg: model.headingDeg, osm: true, exaggeration: 1, haze: null, layers: [layer]});
  const select = new SelectElement();
  map.addInteraction(select);
  /** Panel after a change of the selection or of the hidden elements. */
  const refresh = () => {
    const selection = select.getSelection();
    const last = selection.at(-1);
    panel.showProperties(last ? last.layer.getSource()!.getElementProperties(last.element.id) : null);
    panel.showHiding(select.isMultiple(), selection.length, layer.getHiddenElements().length);
  };
  const hideSelected = () => {
    if (select.isMultiple()) layer.setElementsVisible(select.getSelection().map((s) => s.element.id), false);
  };

  const setGround = (mode: GroundMode) => {
    map.getTerrain()?.setOpacity(mode === 'see-through' ? 0.35 : 1);
    map.getTerrain()?.setVisible(mode !== 'hidden');
  };

  const panel: IFCPanel = new IFCPanel(map.getOverlayContainerStopEvent(), {
    openFile: (file) => void openFile(file),
    xray: (on) => layer.setOpacity(on ? 0.25 : 1),
    cutTerrain: (on) => layer.setExcavate(on ? 'pit' : false),
    typeVisible: (type, visible) => layer.setTypeVisible(type, visible),
    showStorey: (id) => {
      const storeys = layer.getSource()?.getStoreys() ?? [];
      const below = new Set(storeys.filter((s) => s.elevation < 0).map((s) => s.id));
      for (const other of [0, ...storeys.map((s) => s.id)]) {
        layer.setStoreyVisible(other, id === null || (id === 'underground' ? below.has(other) : id === other));
      }
      // buried things cannot be seen through solid ground
      if (panel.getGround() === 'solid' && (id === 'underground' || (typeof id === 'number' && isBuried(id)))) {
        panel.setGround('see-through');
        setGround('see-through');
      }
    },
    ground: setGround,
    zoomToModel: () => zoomToModel(map, layer),
    hideMode: (on) => {
      select.setMultiple(on);
      if (!on) select.clear();
      refresh();
    },
    hideSelected,
    resetHidden: () => layer.setElementsVisible(layer.getHiddenElements(), true),
  });

  async function load(ifc: IFC): Promise<void> {
    panel.showStatus('reading the model…');
    const start = performance.now();
    try {
      await ifc.ready();
    } catch (err) {
      panel.showStatus(String(err), true);
      panel.showTypes([], () => true);
      panel.showStoreys([], 0);
      return;
    }
    if (layer.getSource() !== ifc) return;
    const elements = ifc.getElements();
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    panel.showStatus(`${elements.length} elements, read in ${seconds} s.${ifc.getSite() ? '' : ' Not georeferenced: placed at the centre of the view.'}`);
    panel.showTypes(ifc.getElementTypes(), (type) => layer.isTypeVisible(type));
    panel.showStoreys(ifc.getStoreys(), elements.filter((e) => e.storey === null).length);
  }

  async function openFile(file: File): Promise<void> {
    const data = await file.arrayBuffer();
    select.clear();
    const previous = layer.getSource();
    const ifc = new IFC({data, wasmUrl});
    for (const type of layer.getHiddenTypes()) if (type !== 'IfcSpace') layer.setTypeVisible(type, true);
    layer.setSource(ifc);
    previous?.dispose();
    await load(ifc);
    zoomToModel(map, layer);
  }

  layer.addChangeListener('selected', refresh);
  layer.addChangeListener('hiddenElements', refresh);
  map.getTargetElement()!.addEventListener('keydown', (e) => e.key === 'Delete' && hideSelected());

  void load(source);
  return map;
}

const examples: Example[] = MODELS.map((model) => ({
  id: model.id,
  group: 'BIM',
  title: model.title,
  description: model.description,
  create: (target) => create(model, target),
}));

export default examples;
