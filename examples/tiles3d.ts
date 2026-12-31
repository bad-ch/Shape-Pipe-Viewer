import type * as THREE from 'three';
import TileLayer from 'spv/layer/Tile';
import Tiles3DLayer from 'spv/layer/Tiles3D';
import {fromLonLat} from 'spv/proj';
import OGC3DTiles from 'spv/source/OGC3DTiles';
import XYZ from 'spv/source/XYZ';
import {createMap, type Example} from './common';
import GSITerrain from './dtm-gsi';

const SAMPLES = 'https://raw.githubusercontent.com/CesiumGS/3d-tiles-samples/main/1.0';

/** Project PLATEAU (Japanese government open data): LOD2 buildings of Chiyoda, Tokyo, with photo textures. */
const PLATEAU =
  'https://assets.cms.plateau.reearth.io/assets/28/07d0a1-b6be-46ef-bd87-4f0683b5ef6e/13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod2/tileset.json';
/** The tiles carry ellipsoidal heights, the DTM heights above sea level: the geoid is this far above the ellipsoid in Tokyo. */
const TOKYO_GEOID = 36.7;

/** Longest texture side kept in memory: the source atlases have up to 4096 px, far more than is visible here. */
const MAX_TEXTURE_SIZE = 1024;

/** Replaces the image of a not yet uploaded texture by a smaller one. */
async function shrink(texture: THREE.Texture): Promise<void> {
  const image = texture.image as ImageBitmap;
  const scale = MAX_TEXTURE_SIZE / Math.max(image.width, image.height);
  if (scale >= 1) return;
  texture.image = await createImageBitmap(image, {resizeWidth: Math.round(image.width * scale), resizeHeight: Math.round(image.height * scale), resizeQuality: 'high'});
  texture.needsUpdate = true;
  image.close();
}

/**
 * `3d-tiles-renderer` plugin for the tile textures: shrinks them while a tile is loaded and can take them off the
 * materials (and put them back), for tiles which are there now as well as for those streamed in later.
 */
function tileTextures() {
  const maps = new Map<THREE.MeshStandardMaterial, THREE.Texture>();
  let enabled = true;
  const apply = (material: THREE.MeshStandardMaterial) => {
    material.map = enabled ? maps.get(material)! : null;
    material.needsUpdate = true;
  };
  return {
    name: 'EXAMPLE_TILE_TEXTURES',
    async processTileModel(scene: THREE.Object3D): Promise<void> {
      const materials: THREE.MeshStandardMaterial[] = [];
      scene.traverse((o) => {
        const material = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (material?.map) materials.push(material);
      });
      await Promise.all([...new Set(materials.map((m) => m.map!))].map(shrink));
      for (const material of materials) {
        maps.set(material, material.map!);
        material.addEventListener('dispose', () => maps.delete(material));
        apply(material);
      }
    },
    setEnabled(on: boolean): void {
      enabled = on;
      for (const material of maps.keys()) apply(material);
    },
  };
}

const tiles3d: Example[] = [
  {
    id: 'source-ogc-3dtiles',
    group: 'OGC 3D Tiles on a DTM',
    title: 'OGC 3D Tiles (ECEF tileset)',
    description: 'Tiles3DLayer + OGC3DTiles (Cesium discrete-LOD sample) placed on the GeoTIFF-tile DTM with OSM drape – Philadelphia.',
    create: (t) => {
      const source = new OGC3DTiles({url: `${SAMPLES}/TilesetWithDiscreteLOD/tileset.json`, attributions: '3D Tiles sample: Cesium'});
      const layer = new Tiles3DLayer({source, maxScreenSpaceError: 8, properties: {title: '3D Tiles'}});
      return createMap(t, {center: [-75.6124, 40.0436], zoom: 15.5, tiltDeg: 60, headingDeg: 30, osm: true, layers: [layer]});
    },
  },
  {
    id: 'source-ogc-3dtiles-implicit',
    group: 'OGC 3D Tiles on a DTM',
    title: 'OGC 3D Tiles 1.1 (implicit quadtree, local tileset)',
    description: 'Sparse implicit quadtree (1 m local tileset) placed at a map coordinate, scaled to 4 km and clamped to the GeoTIFF DTM – Colorado.',
    create: (t) => {
      const source = new OGC3DTiles({url: 'https://raw.githubusercontent.com/CesiumGS/3d-tiles-samples/main/1.1/SparseImplicitQuadtree/tileset.json'});
      const at = fromLonLat([-105.32, 39.86]);
      const layer = new Tiles3DLayer({properties: {title: '3D Tiles'}, source, placement: {coordinate: [at[0], at[1], 0], scale: 4000}, clampToTerrain: true, heightOffset: 50, maxScreenSpaceError: 16});
      return createMap(t, {center: [-105.3, 39.88], zoom: 11.5, tiltDeg: 55, headingDeg: 20, osm: true, layers: [layer]});
    },
  },
  {
    id: 'source-ogc-3dtiles-textured',
    group: 'OGC 3D Tiles on a DTM',
    title: 'OGC 3D Tiles with textures',
    description: 'Photo textured LOD2 buildings (b3dm, Draco, WebP textures) of Project PLATEAU on the DTM with the GSI orthophoto – Tokyo station. Switch the textures off to compare.',
    create: (t) => {
      const textures = tileTextures();
      const layer = new Tiles3DLayer({
        properties: {title: 'PLATEAU buildings'},
        source: new OGC3DTiles({url: PLATEAU, attributions: '3D city model: <a href="https://www.mlit.go.jp/plateau/">Project PLATEAU</a>, MLIT Japan'}),
        maxScreenSpaceError: 16,
        heightOffset: -TOKYO_GEOID,
        // textured tiles are big: with the default limit (0.4 GiB) not all tiles of a view fit and refinement stops
        cacheBytes: 1.5 * 1024 ** 3,
        plugins: [textures],
      });
      const orthophoto = new TileLayer({
        properties: {title: 'GSI orthophoto'},
        source: new XYZ({url: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg', maxZoom: 18, crossOrigin: 'anonymous', attributions: 'Orthophoto: GSI Japan'}),
      });
      const map = createMap(t, {center: [139.7645, 35.6815], zoom: 17.6, tiltDeg: 55, headingDeg: 300, exaggeration: 1, dtm: new GSITerrain(), layers: [orthophoto, layer]});

      const toggle = document.createElement('label');
      toggle.style.cssText = 'position:absolute;z-index:5;right:10px;top:44px;background:rgba(255,255,255,.92);border-radius:8px;padding:8px 12px;box-shadow:0 2px 10px rgba(0,0,0,.25);cursor:pointer';
      toggle.innerHTML = '<input type="checkbox" checked> Building textures';
      toggle.querySelector('input')!.addEventListener('change', (e) => {
        textures.setEnabled((e.target as HTMLInputElement).checked);
        map.render();
      });
      t.parentElement!.appendChild(toggle);
      return map;
    },
  },
];

export default tiles3d;
