/// <reference types="vite/client" />
import SpvMap, {type MapMode} from 'spv/Map';
import View from 'spv/View';
import {fromLonLat} from 'spv/proj';
import type BaseLayer from 'spv/layer/Base';
import TerrainLayer from 'spv/layer/Terrain';
import TileLayer from 'spv/layer/Tile';
import OSM from 'spv/source/OSM';
import DTMGeoTIFFTile from 'spv/source/DTMGeoTIFFTile';
import ScaleLine from 'spv/control/ScaleLine';
import MousePosition from 'spv/control/MousePosition';
import CutBoxControl from 'spv/control/CutBox';
import LineOfSightControl, {type LineOfSightControlOptions} from 'spv/control/LineOfSight';
import type DTMSource from 'spv/source/DTM';
import type {HazeOptions} from 'spv/render/Haze';

export type Example = {
  id: string;
  group: string;
  title: string;
  description: string;
  /** Builds the map in `target`. */
  create: (target: HTMLElement) => SpvMap | Promise<SpvMap>;
  /** The example brings its own layer controls, so the viewer adds none. */
  ownLayerSwitcher?: boolean;
};

export type CreateMapOptions = {
  /** `[lon, lat]` of the view centre. */
  center: [number, number];
  /** View zoom (resolution based, at the orbit target). */
  zoom: number;
  tilt?: number;
  rotation?: number;
  /** Camera tilt/rotation in degrees (convenience). */
  tiltDeg?: number;
  headingDeg?: number;
  layers?: BaseLayer[];
  /** `'2d'`: a map seen only from the top, without DTM and 3D tools (default `'3d'`). */
  mode?: MapMode;
  /** DTM source, wrapped in a TerrainLayer. Default: worldwide AWS terrain tiles. */
  dtm?: DTMSource | null;
  terrain?: TerrainLayer;
  exaggeration?: number;
  /** Distance blur and fog (default {@link DEFAULT_HAZE}); `null` keeps everything sharp. */
  haze?: HazeOptions | null;
  /** Render shadows (needs a light with `castShadow`). */
  shadows?: boolean;
  /** Add OSM as bottom layer (default false). */
  osm?: boolean | number;
  /** The line of sight button: every 3D example has it, here it can be set up and switched on. */
  lineOfSight?: LineOfSightControlOptions;
};

/** Sharp up to 1.3 × the camera distance to the view centre, fully hazy at twice that (independent of the zoom). */
export const DEFAULT_HAZE: HazeOptions = {distance: 1.3, units: 'view'};

/** Worldwide elevation as GeoTIFF raster tiles (Mapzen/AWS Terrain Tiles, EPSG:3857, 512 px, proxied when run by the dev server). */
export function awsTerrainTiles(): DTMGeoTIFFTile {
  return new DTMGeoTIFFTile({
    // the proxy of the dev server re-uses connections; a static build reads the bucket directly (it allows CORS)
    url: `${import.meta.env.DEV ? '/proxy/dem' : 'https://s3.amazonaws.com/elevation-tiles-prod/geotiff'}/{z}/{x}/{y}.tif`,
    projection: 'EPSG:3857',
    tileSize: 512,
    maxZoom: 13,
    noDataValue: -32768,
    attributions: 'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/">Mapzen Terrain Tiles</a>',
  });
}

export function createMap(target: HTMLElement, o: CreateMapOptions): SpvMap {
  const layers: BaseLayer[] = [];
  const flat = o.mode === '2d';
  if (o.terrain) layers.push(o.terrain);
  else if (o.dtm !== null && !flat) layers.push(new TerrainLayer({source: o.dtm ?? awsTerrainTiles(), minDrapeZoom: 6, properties: {title: 'Terrain'}}));
  if (o.osm) layers.push(new TileLayer({source: new OSM(), opacity: typeof o.osm === 'number' ? o.osm : 1, properties: {title: 'OpenStreetMap'}}));
  layers.push(...(o.layers ?? []));
  const map = new SpvMap({
    target,
    mode: o.mode,
    // `?renderer=webgl` tries the fallback in a browser with WebGPU
    rendererOptions: {forceWebGL: new URLSearchParams(location.search).get('renderer') === 'webgl'},
    layers,
    shadows: o.shadows,
    exaggeration: o.exaggeration ?? 1.5,
    haze: o.haze === undefined ? DEFAULT_HAZE : o.haze,
    view: new View({
      center: fromLonLat(o.center),
      zoom: o.zoom,
      tilt: o.tilt ?? ((o.tiltDeg ?? 55) * Math.PI) / 180,
      rotation: o.rotation ?? (-(o.headingDeg ?? 0) * Math.PI) / 180,
    }),
  });
  map.addControl(new ScaleLine());
  if (!flat) {
    // cuts a box out of whatever the example shows
    map.addControl(new CutBoxControl());
    // shows what can be seen from an eye which can be dragged around
    map.addControl(new LineOfSightControl(o.lineOfSight));
  }
  map.addControl(new MousePosition({coordinateFormat: (c) => (c ? `${c[0].toFixed(5)}°, ${c[1].toFixed(5)}°` : ''), projection: 'EPSG:4326'}));
  return map;
}
