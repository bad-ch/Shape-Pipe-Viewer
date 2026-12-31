// JSON-FG, the OGC extension of GeoJSON: every geometry type of it, from points to circular arcs, prisms and polyhedra,
// loaded by a VectorSource. Areas are draped on the terrain, lines and points lie on it, solids are 3D. The panel lists the features,
// shows their JSON and saves them as JSON-FG (with curves and solids) or GeoJSON (curves as lines).
import GeoJSON from 'spv/format/GeoJSON';
import JSONFG from 'spv/format/JSONFG';
import type SpvMap from 'spv/Map';
import type {Example} from './common';
import {createGeometryViewer, PROJECTION} from './geometry-viewer';
import {registerLV95} from './wfs-common';

const SAMPLE_URL = new URL('./data/sample-jsonfg.json', import.meta.url).href;

function create(target: HTMLElement): SpvMap {
  // the file is in Swiss LV95 (EPSG:2056)
  registerLV95();
  const format = new JSONFG();
  const writeOptions = {featureProjection: PROJECTION, decimals: 7};
  return createGeometryViewer(target, {
    url: SAMPLE_URL,
    format,
    accept: '.json,.geojson,.jsonfg',
    center: [7.1104, 46.9925],
    zoom: 15.4,
    codeTitle: 'JSON-FG of the selected feature',
    describe: (feature) => {
      const written = new JSONFG({dataProjection: 'EPSG:2056', fallback: false}).writeFeatureObject(feature, {...writeOptions, decimals: 1});
      return JSON.stringify(written.place ?? written.geometry);
    },
    downloads: [
      // in the projection of the sample
      {label: 'JSON-FG (LV95)', name: 'features-lv95.fg.json', type: 'application/geo+json', write: (features) => new JSONFG({dataProjection: 'EPSG:2056'}).writeFeatures(features, {...writeOptions, decimals: 2})},
      {label: 'JSON-FG (WGS 84)', name: 'features.fg.json', type: 'application/geo+json', write: (features) => format.writeFeatures(features, writeOptions)},
      {label: 'GeoJSON', name: 'features.geojson', type: 'application/geo+json', write: (features) => new GeoJSON().writeFeatures(features, {featureProjection: PROJECTION})},
    ],
  });
}

const jsonfg: Example = {
  id: 'format-jsonfg',
  group: 'Vector file formats',
  title: 'JSON-FG (all geometry types)',
  description:
    'VectorSource with the JSON-FG format: one feature of every geometry type – GeoJSON types in Swiss LV95, circular strings, compound curves, curve polygons, multi curves and surfaces (on the ground), prisms and polyhedra (3D). Cut the hollow block open with the cut box.',
  create,
};

export default jsonfg;
