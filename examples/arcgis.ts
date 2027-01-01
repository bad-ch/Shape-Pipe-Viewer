// ArcGIS REST API (ArcGIS Server / ArcGIS Online): map services as images or tiles, feature services as vectors, each
// with the legend graphics of the service metadata.
import type SpvMap from 'spv/Map';
import Legend from 'spv/control/Legend';
import ImageLayer from 'spv/layer/Image';
import TerrainLayer from 'spv/layer/Terrain';
import TileLayer from 'spv/layer/Tile';
import VectorLayer from 'spv/layer/Vector';
import ArcGISFeatures from 'spv/source/ArcGISFeatures';
import ImageArcGISRest from 'spv/source/ImageArcGISRest';
import TileArcGISRest from 'spv/source/TileArcGISRest';
import XYZ from 'spv/source/XYZ';
import {awsTerrainTiles, createMap, type CreateMapOptions, type Example} from './common';

const GROUP = 'ArcGIS REST (ArcGIS Server / ArcGIS Online)';

const TRANSPORTATION = 'https://carto.nationalmap.gov/arcgis/rest/services/transportation/MapServer';
const GEOLOGY = 'https://services.ga.gov.au/gis/rest/services/GA_Surface_Geology/MapServer';
const USGS_TOPO = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer';
const SANTA_MONICA = 'https://services3.arcgis.com/GVgbJbqm8hXASVYi/arcgis/rest/services';
const WILDFIRES = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0';

function imagery(): TileLayer {
  return new TileLayer({
    properties: {title: 'Esri World Imagery'},
    source: new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      attributions: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
      crossOrigin: 'anonymous',
    }),
  });
}

function withLegend(target: HTMLElement, options: CreateMapOptions): SpvMap {
  const map = createMap(target, options);
  map.addControl(new Legend());
  return map;
}

/** A layer of a feature service, drawn with the symbology of the service. */
function featureLayer(title: string, url: string): VectorLayer<ArcGISFeatures> {
  const source = new ArcGISFeatures({url});
  return new VectorLayer({properties: {title}, source, style: source.getStyleFunction()});
}

export const arcgis: Example[] = [
  {
    id: 'source-arcgis-map',
    group: GROUP,
    title: 'ArcGIS MapService (single image)',
    description: 'ImageLayer + ImageArcGISRest: a dynamic map service (export), with its legend graphics – roads, railways, trails and airports of the USGS National Map (LAYERS: show:26), Boulder / Colorado Front Range.',
    create: (t) =>
      withLegend(t, {
        center: [-105.28, 39.99],
        zoom: 13,
        headingDeg: 290,
        layers: [
          imagery(),
          new ImageLayer({
            properties: {title: 'Transportation'},
            // the large scale features, without the label layers
            source: new ImageArcGISRest({url: TRANSPORTATION, params: {LAYERS: 'show:26'}, attributions: 'USGS The National Map'}),
          }),
        ],
      }),
  },
  {
    id: 'source-arcgis-map-tiled',
    group: GROUP,
    title: 'ArcGIS MapService (tiled export)',
    description:
      'TileLayer + TileArcGISRest: tiles exported by a map service, one of its layers chosen with LAYERS: show:11 and the legend of that layer – surface geology of Australia 1:1M (Geoscience Australia), Wilpena Pound / Flinders Ranges.',
    create: (t) =>
      withLegend(t, {
        center: [138.58, -31.55],
        zoom: 12,
        headingDeg: 30,
        layers: [
          imagery(),
          new TileLayer({
            properties: {title: 'Surface geology (lithology)'},
            opacity: 0.65,
            source: new TileArcGISRest({url: GEOLOGY, params: {LAYERS: 'show:11'}, attributions: '© Commonwealth of Australia (Geoscience Australia), CC BY 4.0'}),
          }),
        ],
      }),
  },
  {
    id: 'source-arcgis-map-cached',
    group: GROUP,
    title: 'ArcGIS MapService (cached tiles)',
    description: 'TileLayer + TileArcGISRest with cached: true: the prerendered tiles of a cached map service (tile/{z}/{y}/{x}) – USGS Topo, Grand Canyon.',
    create: (t) =>
      createMap(t, {
        center: [-112.11, 36.09],
        zoom: 13,
        headingDeg: 340,
        layers: [
          new TileLayer({
            properties: {title: 'USGS Topo'},
            source: new TileArcGISRest({url: USGS_TOPO, cached: true, maxZoom: 16, attributions: 'USGS The National Map'}),
          }),
        ],
      }),
  },
  {
    id: 'source-arcgis-features',
    group: GROUP,
    title: 'ArcGIS FeatureService',
    description:
      'VectorLayer + ArcGISFeatures: polygons, lines and points of feature services hosted on ArcGIS Online, queried by extent (paged), drawn and listed in the legend after the renderer of each layer – parks, trails and trailheads of the Santa Monica Mountains.',
    create: (t) =>
      withLegend(t, {
        center: [-118.8, 34.1],
        zoom: 13,
        headingDeg: 20,
        osm: 0.85,
        layers: [
          featureLayer('Parks and open space', `${SANTA_MONICA}/Parks_and_Open_Space/FeatureServer/0`),
          featureLayer('Trails', `${SANTA_MONICA}/Trails/FeatureServer/0`),
          featureLayer('Trailheads', `${SANTA_MONICA}/Trailheads/FeatureServer/0`),
        ],
      }),
  },
  {
    id: 'source-arcgis-features-classes',
    group: GROUP,
    title: 'ArcGIS FeatureService (unique values)',
    description: 'VectorLayer + ArcGISFeatures with a unique value renderer: one symbol and legend entry per incident type – current wildfire incidents in the western USA (WFIGS, live data).',
    create: (t) =>
      withLegend(t, {
        center: [-117.5, 36.5],
        zoom: 6.5,
        tiltDeg: 20,
        osm: true,
        // drapes the coarsest terrain tiles too (no `minDrapeZoom`), so that the map stays when zoomed out
        terrain: new TerrainLayer({source: awsTerrainTiles(), properties: {title: 'Terrain'}}),
        layers: [featureLayer('Wildfire incidents', WILDFIRES)],
      }),
  },
];
