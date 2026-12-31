// Country scale OGC 3D Tiles: every building, tree, bridge … of Switzerland (swisstopo, open data) on a DTM.
// Several `Tiles3DLayer`s streamed at once, with sun and shadows, picking of single objects, live statistics and a tour.
import * as THREE from 'three';
import TileLayer from 'spv/layer/Tile';
import Tiles3DLayer from 'spv/layer/Tiles3D';
import TerrainLayer from 'spv/layer/Terrain';
import AmbientLight from 'spv/light/AmbientLight';
import SunLight from 'spv/light/SunLight';
import type SpvMap from 'spv/Map';
import {fromLonLat} from 'spv/proj';
import OGC3DTiles from 'spv/source/OGC3DTiles';
import XYZ from 'spv/source/XYZ';
import {createMap, type Example} from './common';
import SwisstopoTerrain from './dtm-swisstopo';
import {Panel} from './tiles3d-panel';

const TILES = 'https://3d.geo.admin.ch';
const ATTR = '© <a href="https://www.swisstopo.admin.ch">swisstopo</a>';

type Dataset = {id: string; label: string; detail: string; color: string; url: string; sseFactor: number};

const DATASETS: Dataset[] = [
  {id: 'buildings', label: 'Buildings', detail: 'swissBUILDINGS3D – with attributes', color: '#d9c27a', url: `${TILES}/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json`, sseFactor: 1},
  {id: 'structures', label: 'Bridges & structures', detail: 'swissTLM3D – bridges, walls, dams …', color: '#9aa4ae', url: `${TILES}/ch.swisstopo.swisstlm3d.3d/v1/tileset.json`, sseFactor: 1},
  {id: 'vegetation', label: 'Trees', detail: 'Vegetation – instanced single trees', color: '#5f9e57', url: `${TILES}/ch.swisstopo.vegetation.3d/v1/tileset.json`, sseFactor: 1.5},
];

/** `[lon, lat, zoom, tilt°, heading°]` */
type Place = {name: string; view: [number, number, number, number, number]};

const PLACES: Place[] = [
  {name: 'Bern – old town', view: [7.4515, 46.948, 16.6, 62, 75]},
  {name: 'Zürich – Limmat', view: [8.5422, 47.3725, 16.4, 60, 350]},
  {name: 'Basel – Rhine bridges', view: [7.5883, 47.5606, 16.4, 60, 100]},
  {name: 'Geneva – harbour', view: [6.1502, 46.2063, 16.2, 62, 230]},
  {name: 'Lausanne – cathedral', view: [6.6355, 46.5225, 16.7, 62, 20]},
  {name: 'Lucerne – Chapel Bridge', view: [8.3075, 47.0517, 17, 58, 40]},
  {name: 'St. Gallen – abbey', view: [9.3767, 47.4235, 16.7, 58, 180]},
  {name: 'Lugano – lakefront', view: [8.9518, 46.0035, 16, 62, 320]},
  {name: 'Zermatt – village', view: [7.7475, 46.0207, 16.2, 66, 215]},
  {name: 'Landwasser Viaduct', view: [9.6757, 46.6808, 17.3, 58, 60]},
  {name: 'Grande Dixence dam', view: [7.4033, 46.0806, 15.2, 66, 180]},
];

/** `3d-tiles-renderer` plugin: tile meshes take part in the shadow pass. */
const shadowPlugin = () => ({
  name: 'EXAMPLE_SHADOWS',
  processTileModel(scene: THREE.Object3D): void {
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
    });
  },
});

const swisstopo = (layer: string) =>
  new TileLayer({
    source: new XYZ({url: `https://wmts.geo.admin.ch/1.0.0/${layer}/default/current/3857/{z}/{x}/{y}.jpeg`, maxZoom: 19, attributions: ATTR, crossOrigin: 'anonymous'}),
  });

type Picked = {title: string; properties: Record<string, unknown>};

/**
 * Picks single buildings / structures / trees under a pixel: the batch table of the tile holds the attributes, the
 * `_batchid` vertex attribute (or the instance id) says which object was hit. Hit meshes are highlighted. With the cut
 * box on, what it removed cannot be picked, but its cross-sections can.
 */
function createPicker(map: SpvMap, layers: Array<{dataset: Dataset; layer: Tiles3DLayer}>) {
  const raycaster = new THREE.Raycaster();
  const material = new THREE.MeshBasicMaterial({color: 0x00c8ff, transparent: true, opacity: 0.7, polygonOffset: true, polygonOffsetFactor: -2});
  let highlight: THREE.Mesh | null = null;

  const clear = () => {
    highlight?.removeFromParent();
    highlight?.geometry.dispose();
    highlight = null;
  };

  /** The dataset whose tiles hold a mesh. */
  const datasetOf = (mesh: THREE.Object3D): Dataset | undefined =>
    layers.find(({layer}) => {
      const group = layer.getTilesRenderer()?.group;
      for (let o: THREE.Object3D | null = mesh; o; o = o.parent) if (o === group) return true;
      return false;
    })?.dataset;

  /** A mesh of the triangles of one batch, sharing the vertices of the hit mesh. */
  const mark = (mesh: THREE.Mesh, ids: THREE.BufferAttribute, id: number) => {
    const index = mesh.geometry.index;
    const count = index ? index.count : ids.count;
    const triangles: number[] = [];
    for (let i = 0; i < count; i += 3) {
      const a = index ? index.getX(i) : i;
      if (Math.round(ids.getX(a)) !== id) continue;
      triangles.push(a, index ? index.getX(i + 1) : i + 1, index ? index.getX(i + 2) : i + 2);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', mesh.geometry.getAttribute('position'));
    geometry.setIndex(triangles);
    highlight = new THREE.Mesh(geometry, material);
    highlight.raycast = () => {};
    mesh.add(highlight);
    // the tiles group only propagates matrices when it moves itself
    highlight.updateWorldMatrix(false, false);
  };

  const pick = (pixel: number[]): Picked | null => {
    clear();
    const [width, height] = map.getSize()!;
    raycaster.setFromCamera(new THREE.Vector2((pixel[0] / width) * 2 - 1, 1 - (pixel[1] / height) * 2), map.getCamera());
    const cut = map.getCutBox();
    let best: (THREE.Intersection & {dataset: Dataset}) | null = null;
    for (const {dataset, layer} of layers) {
      const tiles = layer.getTilesRenderer();
      if (!tiles || !layer.getVisible()) continue;
      const hit = raycaster.intersectObject(tiles.group, true).find((h) => !cut?.contains(map, h.point));
      if (hit && (!best || hit.distance < best.distance)) best = {...hit, dataset};
    }
    const section = cut ? map.getCutSections().intersectRay(raycaster.ray, (mesh) => !!datasetOf(mesh)) : null;

    let mesh: THREE.Mesh;
    let dataset: Dataset;
    let instance: number | undefined;
    let id: number | undefined;
    if (section && (!best || section.distance <= best.distance)) {
      // the cross-sections of a batch are owned by the batch id
      mesh = section.mesh;
      dataset = datasetOf(mesh)!;
      id = typeof section.owner === 'number' ? section.owner : undefined;
    } else if (best) {
      mesh = best.object as THREE.Mesh;
      dataset = best.dataset;
      instance = best.instanceId;
      const batch = mesh.geometry.getAttribute('_batchid');
      // Draco quantizes the batch ids: they come back as floats close to the integer
      id = instance ?? (batch && best.face ? Math.round(batch.getX(best.face.a)) : undefined);
    } else {
      return null;
    }

    let owner: any = mesh;
    while (owner && !owner.batchTable) owner = owner.parent;
    const table = owner?.batchTable;
    const ids = (mesh.geometry.getAttribute('_batchid') ?? null) as THREE.BufferAttribute | null;
    if (ids && id !== undefined && instance === undefined) mark(mesh, ids, id);
    const data: Record<string, unknown> = table && id !== undefined && id < table.count ? {...table.getDataFromId(id)} : {};
    // swisstopo fills absent attributes with nothing: leave them out
    const properties = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== 'undefined'));
    return {title: dataset.label, properties};
  };

  return {pick, clear};
}

const example: Example = {
  id: 'source-ogc-3dtiles-switzerland',
  ownLayerSwitcher: true, // datasets and base map are switched in its panel
  group: 'OGC 3D Tiles on a DTM',
  title: 'OGC 3D Tiles: all of Switzerland',
  description:
    'Country-scale streaming: every building, tree, bridge and dam of Switzerland (three swisstopo tilesets at once) on the DTM with orthophoto. Sun and shadows, click for attributes, fly to places or take the tour.',
  create: (target) => {
    const layers = DATASETS.map((dataset) => ({
      dataset,
      layer: new Tiles3DLayer({
        source: new OGC3DTiles({url: dataset.url, attributions: ATTR}),
        maxScreenSpaceError: 16 * dataset.sseFactor,
        // the cache and the download queue are shared by all tile renderers
        cacheSize: 3000,
        cacheBytes: 1024 ** 3,
        maxConcurrentLoads: 24,
        plugins: [shadowPlugin()],
      }),
    }));
    const orthophoto = swisstopo('ch.swisstopo.swissimage');
    const nationalMap = swisstopo('ch.swisstopo.pixelkarte-farbe');
    nationalMap.setVisible(false);

    const start = PLACES[0];
    const [lon, lat, zoom, tiltDeg, headingDeg] = start.view;
    const map = createMap(target, {
      center: [lon, lat],
      zoom,
      tiltDeg,
      headingDeg,
      exaggeration: 1, // true proportions: exaggeration would stretch the buildings, too
      shadows: true,
      terrain: new TerrainLayer({source: new SwisstopoTerrain(), minDrapeZoom: 6, maxZoom: 18, drapeSize: 512}),
      layers: [orthophoto, nationalMap, ...layers.map((l) => l.layer)],
    });

    const sun = new SunLight({intensity: 2.2, castShadow: true, shadowMapSize: 4096});
    map.getLights().clear();
    map.addLight(new AmbientLight({intensity: 1.7}));
    map.addLight(sun);

    const view = map.getView();
    const flyTo = (place: Place, duration = 3500, done?: (complete: boolean) => void) => {
      const [x, y, z, tilt, heading] = place.view;
      view.flyTo({center: fromLonLat([x, y]), zoom: z, tilt: (tilt * Math.PI) / 180, rotation: (-heading * Math.PI) / 180, duration, callback: done});
    };

    // tour: fly to the next place, turn slowly around it, repeat until the user takes over
    let touring = 0;
    const stopTour = () => {
      if (!touring) return;
      touring = 0;
      panel.showTour(false);
    };
    const tour = () => {
      if (touring) return stopTour();
      const run = (touring = performance.now());
      panel.showTour(true);
      const visit = (i: number) => {
        const place = PLACES[i % PLACES.length];
        panel.showPlace(place.name);
        flyTo(place, 5000, () => {
          if (touring !== run) return;
          view.animate({rotation: view.getRotation() + Math.PI / 3, duration: 9000, easing: (t) => t}, () => {
            if (touring === run) visit(i + 1);
          });
        });
      };
      visit(1);
    };
    for (const type of ['pointerdown', 'wheel', 'keydown']) map.getViewport()!.addEventListener(type, stopTour, {passive: true});

    const picker = createPicker(map, layers);
    map.on('singleclick', (e: any) => {
      panel.showPicked(picker.pick(e.pixel));
      map.render();
    });

    const panel = new Panel(target, {
      datasets: layers.map(({dataset, layer}) => ({
        ...dataset,
        toggle: (on: boolean) => {
          picker.clear();
          panel.showPicked(null);
          layer.setVisible(on);
        },
        statistics: () => layer.getStatistics(),
        error: () => layer.getSource()!.getError(),
      })),
      places: PLACES.map((p) => p.name),
      goTo: (name) => {
        stopTour();
        flyTo(PLACES.find((p) => p.name === name)!);
      },
      tour,
      basemap: (name) => {
        orthophoto.setVisible(name === 'orthophoto');
        nationalMap.setVisible(name === 'map');
      },
      detail: (sse) => {
        for (const {dataset, layer} of layers) layer.setMaxScreenSpaceError(sse * dataset.sseFactor);
      },
      sun: (date) => {
        sun.setDate(date);
        map.render();
      },
      shadows: (on) => sun.setCastShadow(on),
    });

    return map;
  },
};

export default example;
