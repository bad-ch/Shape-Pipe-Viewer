// 2D map: seen only from the top, with cadastral data of a WFS 1.1.0 as GeoJSON.
import VectorLayer from 'spv/layer/Vector';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {AV_ATTR, AV_WFS, DedupedWFS, detailedBbox, landCover, registerLV95} from './wfs-common';

/** WFS 1.1.0: `typeName` and `maxFeatures`; `outputFormat` asks the service for JSON instead of GML. */
function cadastralSource(typeName: string): DedupedWFS {
  return new DedupedWFS({
    url: AV_WFS,
    typeName,
    version: '1.1.0',
    srsName: 'EPSG:2056',
    outputFormat: 'application/json; subtype=geojson',
    strategy: detailedBbox,
    maxFeatures: 2000,
    attributions: AV_ATTR,
  });
}

const example: Example = {
  id: 'wfs-2d',
  group: '2D map (top view only)',
  title: '2D map: WFS 1.1.0 with JSON',
  description:
    'A map in 2D mode (mode: \'2d\'): seen only from the top, without terrain and tilt. Land cover and land parcels from a WFS 1.1.0 with GeoJSON output in EPSG:2056 / LV95 (geodienste.ch cadastral survey) over OpenStreetMap – Zürich old town. Zoom in for the WFS data.',
  create: (target) => {
    registerLV95();
    return createMap(target, {
      mode: '2d',
      center: [8.5431, 47.3712],
      zoom: 17,
      osm: true,
      layers: [
        new VectorLayer({
          properties: {title: 'Land cover (WFS)'},
          source: cadastralSource('ms:LCSF'),
          renderBuffer: 10,
          style: (f: any) => landCover(f.get('Art')).style,
        }),
        new VectorLayer({
          properties: {title: 'Land parcels (WFS)'},
          source: cadastralSource('ms:RESF'),
          renderBuffer: 10,
          style: new Style({stroke: new Stroke({color: '#c2410c', width: 1.5})}),
        }),
      ],
    });
  },
};

export default example;
