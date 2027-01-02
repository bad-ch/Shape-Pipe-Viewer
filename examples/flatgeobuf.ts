// FlatGeobuf read partially with HTTP range requests: of a file with all buildings of Switzerland only the header, the
// nodes of the spatial index around the view and the features below them are downloaded.
import TerrainLayer from 'spv/layer/Terrain';
import TileLayer from 'spv/layer/Tile';
import VectorLayer from 'spv/layer/Vector';
import FlatGeobuf from 'spv/source/FlatGeobuf';
import XYZ from 'spv/source/XYZ';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import type {Extent} from 'spv/extent';
import {createMap, type Example} from './common';
import SwisstopoTerrain from './dtm-swisstopo';

/** 704 MB, 2.6 million footprints with a spatial index (packed Hilbert R-tree). */
const BUILDINGS = 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/flatgeobuf/by_country/country_iso=CHE/CHE.fgb';

function style(color: string): Style {
  return new Style({fill: new Fill({color: `rgba(${color},0.6)`}), stroke: new Stroke({color: `rgb(${color})`, width: 1.5})});
}

/** By footprint area: up to `max` m². */
const SIZES = [
  {max: 60, style: style('255,214,0')},
  {max: 200, style: style('255,140,0')},
  {max: 800, style: style('230,60,40')},
  {max: Infinity, style: style('170,40,170')},
];

/** Skips the coarse, far away terrain tiles, whose buildings would be too small to see and cost many megabytes. */
const nearby = (extent: Extent): Extent[] => (extent[2] - extent[0] <= 4100 ? [extent] : []);

const example: Example = {
  id: 'source-flatgeobuf',
  group: '2D layer sources draped on a DTM',
  title: 'FlatGeobuf (partial HTTP reads)',
  description:
    'VectorLayer + FlatGeobuf: the building footprints of Switzerland (one file of 704 MB) read with HTTP range requests – the header, then the nodes of the spatial index which meet the view and the features below them. Coloured by area: yellow up to 60 m², orange up to 200 m², red up to 800 m², purple above; zoom in to see them – Bern.',
  create: (t) => {
    const buildings = new FlatGeobuf({
      url: BUILDINGS,
      columns: ['bf_source', 'area_in_meters'],
      strategy: nearby,
      // MiB of features kept; beyond it, what was left behind longest ago is unloaded
      memoryLimit: 256,
      attributions:
        'Buildings © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, Microsoft (ODbL), combined by <a href="https://source.coop/vida/google-microsoft-osm-open-buildings">VIDA</a>',
    });
    // read the header while the terrain is still loading; a failure is reported by the first load
    buildings.getMetadata().catch(() => {});
    return createMap(t, {
      center: [7.4474, 46.948],
      zoom: 16.5,
      headingDeg: -30,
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
          properties: {title: 'Buildings (FlatGeobuf)'},
          source: buildings,
          renderBuffer: 10,
          style: (feature: any) => SIZES.find((size) => feature.get('area_in_meters') <= size.max)?.style ?? SIZES[SIZES.length - 1].style,
        }),
      ],
    });
  },
};

export default example;
