// GML (Geography Markup Language), the XML format of OGC and of WFS servers: a VectorSource loads a GML 3.2 file with
// points, lines, polygons, arcs, curved surfaces and solids. Areas are draped on the terrain, lines and points lie on it,
// solids are 3D. The panel lists the features, shows their GML and saves them as GML or GeoJSON.
import GeoJSON from 'spv/format/GeoJSON';
import GML from 'spv/format/GML';
import type SpvMap from 'spv/Map';
import type {Example} from './common';
import {createGeometryViewer, PROJECTION} from './geometry-viewer';
import {registerLV95} from './wfs-common';

const SAMPLE_URL = new URL('./data/sample-gml.gml', import.meta.url).href;

function create(target: HTMLElement): SpvMap {
  // the file is in Swiss LV95 (EPSG:2056)
  registerLV95();
  const format = new GML();
  const lv95 = new GML({dataProjection: 'EPSG:2056'});
  return createGeometryViewer(target, {
    url: SAMPLE_URL,
    format,
    accept: '.gml,.xml',
    center: [7.1104, 46.9855],
    zoom: 15.4,
    codeTitle: 'GML of the selected feature',
    describe: (feature) => {
      const geometry = feature.getGeometry();
      // one element per line
      return geometry ? lv95.writeGeometry(geometry, {featureProjection: PROJECTION, decimals: 1}).replace(/></g, '>\n<') : 'no geometry';
    },
    downloads: [
      // in the projection of the sample
      {label: 'GML (LV95)', name: 'features-lv95.gml', type: 'application/gml+xml', write: (features) => lv95.writeFeatures(features, {featureProjection: PROJECTION, decimals: 2})},
      {label: 'GML (WGS 84)', name: 'features.gml', type: 'application/gml+xml', write: (features) => format.writeFeatures(features, {featureProjection: PROJECTION, decimals: 7})},
      {label: 'GeoJSON', name: 'features.geojson', type: 'application/geo+json', write: (features) => new GeoJSON().writeFeatures(features, {featureProjection: PROJECTION})},
    ],
  });
}

const gml: Example = {
  id: 'format-gml',
  group: 'Vector file formats',
  title: 'GML 3.2 (curves, surfaces, solids)',
  description:
    'VectorSource with the GML format, which reads GML 2, 3.1 and 3.2: points, lines and polygons in Swiss LV95, arcs, circles, composite curves and curved surfaces (on the ground) and solids (3D). Open another GML file or a saved WFS response in the panel.',
  create,
};

export default gml;
