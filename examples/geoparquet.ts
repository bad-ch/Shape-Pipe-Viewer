// GeoParquet read partially with HTTP range requests: of a file with all buildings of Switzerland only the footer and the
// row groups around the view are downloaded.
import TerrainLayer from 'spv/layer/Terrain';
import TileLayer from 'spv/layer/Tile';
import VectorLayer from 'spv/layer/Vector';
import GeoParquet from 'spv/source/GeoParquet';
import XYZ from 'spv/source/XYZ';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import type {Extent} from 'spv/extent';
import {createMap, type Example} from './common';
import SwisstopoTerrain from './dtm-swisstopo';

/** 383 MB, 2.6 million footprints, sorted by geohash in row groups of 5000 with a bounding box column. */
const BUILDINGS = 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/geoparquet/by_country/country_iso=CHE/CHE.parquet';

function style(color: string): Style {
  return new Style({fill: new Fill({color: `rgba(${color},0.55)`}), stroke: new Stroke({color: `rgb(${color})`, width: 1.5})});
}

/** By origin of the footprint. */
const OSM_BUILDING = style('255,140,0');
const MICROSOFT_BUILDING = style('0,190,255');

/** Skips the coarse, far away terrain tiles, whose buildings would be too small to see and cost many megabytes. */
const nearby = (extent: Extent): Extent[] => (extent[2] - extent[0] <= 4100 ? [extent] : []);

const example: Example = {
  id: 'source-geoparquet',
  group: '2D layer sources draped on a DTM',
  title: 'GeoParquet (partial HTTP reads)',
  description:
    'VectorLayer + GeoParquet: the building footprints of Switzerland (one file of 383 MB) read with HTTP range requests – only the footer and the row groups whose bounding box meets the view. Orange: OpenStreetMap, blue: Microsoft; zoom in to see them – Lucerne.',
  create: (t) => {
    const buildings = new GeoParquet({
      url: BUILDINGS,
      // only these attributes are downloaded, besides the geometry
      columns: ['bf_source', 'area_in_meters'],
      strategy: nearby,
      // MiB of features kept; beyond it, what was left behind longest ago is unloaded
      memoryLimit: 256,
      attributions:
        'Buildings © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Microsoft (ODbL), combined by <a href="https://source.coop/vida/google-microsoft-osm-open-buildings">VIDA</a>',
    });
    // read the footer (1 MiB) while the terrain is still loading; a failure is reported by the first load
    buildings.getMetadata().catch(() => {});
    return createMap(t, {
      center: [8.3065, 47.052],
      zoom: 16.5,
      headingDeg: 20,
      exaggeration: 1,
      terrain: new TerrainLayer({source: new SwisstopoTerrain(), minDrapeZoom: 6, maxZoom: 18, drapeSize: 512, properties: {title: 'Terrain'}}),
      layers: [
        new TileLayer({
          properties: {title: 'SWISSIMAGE'},
          source: new XYZ({
            url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
            maxZoom: 20,
            crossOrigin: 'anonymous',
            attributions: '© <a href="https://www.swisstopo.admin.ch">swisstopo</a>',
          }),
        }),
        new VectorLayer({
          properties: {title: 'Buildings (GeoParquet)'},
          source: buildings,
          renderBuffer: 10,
          style: (feature: any) => (feature.get('bf_source') === 'osm' ? OSM_BUILDING : MICROSOFT_BUILDING),
        }),
      ],
    });
  },
};

export default example;
