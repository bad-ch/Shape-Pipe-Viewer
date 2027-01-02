import GeoJSON from 'spv/format/GeoJSON';
import MVT from 'spv/format/MVT';
import WMTSCapabilities from 'spv/format/WMTSCapabilities';
import ImageLayer from 'spv/layer/Image';
import TileLayer from 'spv/layer/Tile';
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import VectorTileLayer from 'spv/layer/VectorTile';
import COG from 'spv/source/COG';
import DTMCOG from 'spv/source/DTMCOG';
import DTMEsriAsciiGrid from 'spv/source/DTMEsriAsciiGrid';
import DTMGeoTIFF from 'spv/source/DTMGeoTIFF';
import DTMSwissALTI3D from 'spv/source/DTMSwissALTI3D';
import ImageWMS from 'spv/source/ImageWMS';
import OGCApiFeatures from 'spv/source/OGCApiFeatures';
import OGCMap from 'spv/source/OGCMap';
import OGCMapTile from 'spv/source/OGCMapTile';
import OGCVectorTile from 'spv/source/OGCVectorTile';
import Protomaps from 'spv/source/Protomaps';
import TileWMS from 'spv/source/TileWMS';
import VectorSource from 'spv/source/Vector';
import WFS from 'spv/source/WFS';
import WMTS, {optionsFromCapabilities} from 'spv/source/WMTS';
import XYZ from 'spv/source/XYZ';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import CircleStyle from 'spv/style/Circle';
import {awsTerrainTiles, createMap, type Example} from './common';
import tiles3d from './tiles3d';
import {protomapsStyle, PROTOMAPS_LAYERS} from './protomaps-style';
import {swisstopoBackground, swisstopoStyle, SWISSTOPO_VT_LAYERS} from './swisstopo-vt';
import {AV_ATTR, AV_WFS, detailedBbox, detailedTerrain, landCover, landCoverSource, registerLV95} from './wfs-common';
import tiles3dSwitzerland from './tiles3d-switzerland';
import wfsSelect from './wfs-select';
import wfs2d from './wfs-2d';
import elevationClick from './elevation-click';
import vectorEdit from './vector-edit';
import draw from './draw';
import selectModify from './select-modify';
import draw3d from './draw-3d';
import excavation from './excavation';
import tunnelXray from './tunnel-xray';
import vectorIcons from './vector-icons';
import vectorFormats from './vector-formats';
import jsonfg from './jsonfg';
import gml from './gml';
import ifc from './ifc';
import collada from './collada';
import lineOfSight from './line-of-sight';
import {arcgis} from './arcgis';
import geoparquet from './geoparquet';
import flatgeobuf from './flatgeobuf';
import geoparquetGeoArrow from './geoparquet-geoarrow';
import cluster from './cluster';
import heatmap from './heatmap';

const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const dtm: Example[] = [
  {
    id: 'dtm-geotiff-tiles',
    group: 'DTM formats (with OSM drape)',
    title: 'DTM: raster tiles of GeoTIFF',
    description: 'DTMGeoTIFFTile – quad-tree of small GeoTIFF files ({z}/{x}/{y}.tif), Longs Peak / Colorado Front Range.',
    create: (t) => createMap(t, {center: [-105.615, 40.255], zoom: 12.5, headingDeg: 20, osm: true}),
  },
  {
    id: 'dtm-cog',
    group: 'DTM formats (with OSM drape)',
    title: 'DTM: Cloud Optimized GeoTIFF',
    description: 'DTMCOG – Copernicus 30 m DEM (1°×1° COG, EPSG:4326) read with HTTP range requests and overviews; Ortler, Alps.',
    create: (t) =>
      createMap(t, {
        center: [10.545, 46.51],
        zoom: 12,
        headingDeg: 200,
        osm: true,
        dtm: new DTMCOG({
          url: '/proxy/copdem/Copernicus_DSM_COG_10_N46_00_E010_00_DEM/Copernicus_DSM_COG_10_N46_00_E010_00_DEM.tif',
          attributions: 'DEM: © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 (Copernicus DEM)',
        }),
      }),
  },
  {
    id: 'dtm-swissalti3d',
    group: 'DTM formats (with OSM drape)',
    title: 'DTM: swissALTI3D (swisstopo)',
    description:
      'DTMSwissALTI3D – the 2 m bare earth model of Switzerland, one COG per km² found in the STAC catalog of data.geo.admin.ch (AWS terrain tiles when zoomed out and across the border), draped with SWISSIMAGE, no exaggeration – Lauterbrunnen valley.',
    create: (t) =>
      createMap(t, {
        center: [7.908, 46.588],
        zoom: 14.5,
        headingDeg: 175,
        tiltDeg: 65,
        exaggeration: 1,
        dtm: new DTMSwissALTI3D({fallback: awsTerrainTiles()}),
        layers: [
          new TileLayer({
            properties: {title: 'SWISSIMAGE orthophoto'},
            source: new XYZ({
              url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
              maxZoom: 19,
              attributions: '© swisstopo SWISSIMAGE',
              crossOrigin: 'anonymous',
            }),
          }),
        ],
      }),
  },
  {
    id: 'dtm-geotiff',
    group: 'DTM formats (with OSM drape)',
    title: 'DTM: single GeoTIFF',
    description: 'DTMGeoTIFF – one local GeoTIFF file (EPSG:3857, 512×512, nodata) – Colorado Front Range.',
    create: (t) => createMap(t, {center: [-105.3, 39.9], zoom: 10, headingDeg: 0, osm: true, dtm: new DTMGeoTIFF({url: new URL('./data/colorado.tif', import.meta.url).href})}),
  },
  {
    id: 'dtm-esri-ascii',
    group: 'DTM formats (with OSM drape)',
    title: 'DTM: ESRI ASCII Grid',
    description: 'DTMEsriAsciiGrid – a plain-text .asc grid (ncols/nrows/xllcorner/cellsize/NODATA_value) in EPSG:3857.',
    create: (t) => createMap(t, {center: [-105.3, 39.9], zoom: 10, headingDeg: 0, osm: true, dtm: new DTMEsriAsciiGrid({url: new URL('./data/colorado.asc', import.meta.url).href, projection: 'EPSG:3857'})}),
  },
];

const raster: Example[] = [
  {
    id: 'source-xyz',
    group: '2D layer sources draped on a DTM',
    title: 'XYZ / OSM tile layer',
    description: 'TileLayer + XYZ (Esri World Imagery) on the worldwide GeoTIFF tile DTM – Matterhorn.',
    create: (t) =>
      createMap(t, {
        center: [7.658, 45.976],
        zoom: 13,
        headingDeg: 150,
        layers: [
          new TileLayer({
            properties: {title: 'Esri World Imagery'},
            source: new XYZ({
              url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
              maxZoom: 19,
              attributions: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
              crossOrigin: 'anonymous',
            }),
          }),
        ],
      }),
  },
  {
    id: 'source-cog',
    group: '2D layer sources draped on a DTM',
    title: 'COG (satellite image)',
    description:
      'TileLayer + COG: a Sentinel-2 true colour scene (10 m, 340 MB Cloud Optimized GeoTIFF, UTM 32N) of which only the visible overview tiles are fetched with HTTP range requests (206 Partial Content) – Ortler, Alps.',
    create: (t) =>
      createMap(t, {
        center: [10.545, 46.51],
        zoom: 12,
        headingDeg: 200,
        osm: true,
        layers: [
          new TileLayer({
            properties: {title: 'Sentinel-2 (19 Sep 2025)'},
            source: new COG({
              url: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/32/T/PS/2025/9/S2C_32TPS_20250919_0_L2A/TCI.tif',
              attributions: 'Contains modified Copernicus Sentinel data 2025',
            }),
          }),
        ],
      }),
  },
  {
    id: 'source-wms-tiled',
    group: '2D layer sources draped on a DTM',
    title: 'WMS (tiled)',
    description: 'TileLayer + TileWMS (swisstopo SWISSIMAGE orthophoto, WMS 1.3.0, 256 px tiles) – Matterhorn.',
    create: (t) =>
      createMap(t, {
        center: [7.6586, 45.9763],
        zoom: 13.5,
        headingDeg: 160,
        layers: [
          new TileLayer({
            properties: {title: 'SWISSIMAGE (WMS)'},
            source: new TileWMS({
              url: 'https://wms.geo.admin.ch/',
              params: {LAYERS: 'ch.swisstopo.images-swissimage', TILED: true, VERSION: '1.3.0', FORMAT: 'image/jpeg'},
              crossOrigin: 'anonymous',
              attributions: '© swisstopo',
            }),
          }),
        ],
      }),
  },
  {
    id: 'source-wms-image',
    group: '2D layer sources draped on a DTM',
    title: 'WMS (single image)',
    description: 'ImageLayer + ImageWMS (swisstopo national map, WMS 1.3.0) – Jungfrau region.',
    create: (t) =>
      createMap(t, {
        center: [7.9677, 46.5475],
        zoom: 12,
        headingDeg: 340,
        layers: [
          new ImageLayer({
            properties: {title: 'National map (WMS)'},
            source: new ImageWMS({
              url: 'https://wms.geo.admin.ch/',
              params: {LAYERS: 'ch.swisstopo.pixelkarte-farbe', VERSION: '1.3.0'},
              ratio: 1,
              crossOrigin: 'anonymous',
              attributions: '© swisstopo',
            }),
          }),
        ],
      }),
  },
  {
    id: 'source-wmts',
    group: '2D layer sources draped on a DTM',
    title: 'WMTS (from GetCapabilities)',
    description: 'TileLayer + WMTS configured with optionsFromCapabilities (basemap.at orthophoto) – Tyrol, Austria.',
    create: async (t) => {
      const text = await (await fetch('https://mapsneu.wien.gv.at/basemapneu/1.0.0/WMTSCapabilities.xml')).text();
      const caps = new WMTSCapabilities().read(text)!;
      const options = optionsFromCapabilities(caps, {layer: 'bmaporthofoto30cm', matrixSet: 'google3857'});
      return createMap(t, {center: [11.17, 47.35], zoom: 12.5, headingDeg: 20, layers: [new TileLayer({source: new WMTS(options!), properties: {title: 'basemap.at orthophoto'}})]});
    },
  },
  {
    id: 'source-ogcapi-maps',
    group: '2D layer sources draped on a DTM',
    title: 'OGC API – Maps',
    description: 'ImageLayer + OGCMap: bbox/width/height/crs image requests (local OGC API facade rendering OSM) – Zermatt.',
    create: (t) =>
      createMap(t, {
        center: [7.74, 46.02],
        zoom: 12.5,
        headingDeg: 30,
        layers: [new ImageLayer({source: new OGCMap({url: '/mock-ogcapi/collections/osm', attributions: OSM_ATTR}), properties: {title: 'OSM (OGC API Maps)'}})],
      }),
  },
  {
    id: 'source-ogcapi-map-tiles',
    group: '2D layer sources draped on a DTM',
    title: 'OGC API – Tiles (map tiles)',
    description: 'TileLayer + OGCMapTile ({tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}, local facade) – Zermatt.',
    create: (t) =>
      createMap(t, {
        center: [7.74, 46.02],
        zoom: 12.5,
        headingDeg: 210,
        layers: [new TileLayer({source: new OGCMapTile({url: '/mock-ogcapi/collections/osm/map/tiles/{tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}', attributions: OSM_ATTR}), properties: {title: 'OSM (OGC API map tiles)'}})],
      }),
  },
];

const vector: Example[] = [
  {
    id: 'source-wfs',
    group: '2D layer sources draped on a DTM',
    title: 'WFS 2.0.0',
    description: 'VectorLayer + WFS source (WFS 2.0.0 GetFeature with typeNames/count/startIndex paging, GeoJSON in EPSG:2056 / LV95, bbox strategy; geodienste.ch cadastral survey, land cover) – Bern.',
    create: (t) => {
      return createMap(t, {
        center: [7.4474, 46.948],
        zoom: 16.5,
        headingDeg: 20,
        osm: 0.6,
        terrain: detailedTerrain(),
        layers: [
          new VectorLayer({
            properties: {title: 'Land cover (WFS)'},
            source: landCoverSource(),
            renderBuffer: 10,
            style: (f: any) => landCover(f.get('Art')).style,
          }),
        ],
      });
    },
  },
  {
    id: 'source-wfs-gml',
    group: '2D layer sources draped on a DTM',
    title: 'WFS 2.0.0 with GML',
    description: 'VectorLayer + WFS source with GML 3.2 output, read by the GML format (GetFeature with typeNames/count/startIndex paging in EPSG:2056 / LV95, bbox strategy; geodienste.ch cadastral survey, land cover) – Basel old town.',
    create: (t) => {
      registerLV95();
      return createMap(t, {
        center: [7.5906, 47.5574],
        zoom: 16.5,
        headingDeg: 340,
        osm: 0.9,
        exaggeration: 1,
        terrain: detailedTerrain(),
        layers: [
          new VectorLayer({
            properties: {title: 'Land cover'},
            source: new WFS({
              url: AV_WFS,
              typeNames: 'ms:LCSF',
              version: '2.0.0',
              srsName: 'EPSG:2056',
              // a GML output format makes the source read with the GML format
              outputFormat: 'application/gml+xml; version=3.2',
              strategy: detailedBbox,
              pageSize: 1000,
              maxPages: 5,
              attributions: AV_ATTR,
            }),
            renderBuffer: 10,
            style: (f: any) => landCover(f.get('Art')).style,
          }),
        ],
      });
    },
  },
  {
    id: 'source-wfs-110',
    group: '2D layer sources draped on a DTM',
    title: 'WFS 1.1.0',
    description: 'VectorLayer + WFS source (WFS 1.1.0 GetFeature with typeName/maxFeatures, GeoJSON in EPSG:2056 / LV95, bbox strategy; geodienste.ch cadastral survey, land parcels) – Zürich old town.',
    create: (t) => {
      registerLV95();
      return createMap(t, {
        center: [8.5431, 47.3712],
        zoom: 16.5,
        headingDeg: 340,
        osm: 0.6,
        terrain: detailedTerrain(),
        layers: [
          new VectorLayer({
            properties: {title: 'Land parcels (WFS)'},
            source: new WFS({
              url: AV_WFS,
              typeName: 'ms:RESF',
              version: '1.1.0',
              srsName: 'EPSG:2056',
              outputFormat: 'application/json; subtype=geojson',
              strategy: detailedBbox,
              maxFeatures: 2000,
              attributions: AV_ATTR,
            }),
            renderBuffer: 10,
            style: new Style({fill: new Fill({color: 'rgba(255,190,60,0.25)'}), stroke: new Stroke({color: '#c2410c', width: 1.5})}),
          }),
        ],
      });
    },
  },
  {
    id: 'source-ogcapi-features',
    group: '2D layer sources draped on a DTM',
    title: 'OGC API – Features',
    description: 'VectorLayer + OGCApiFeatures (ldproxy zoomstack: surface water + railways, bbox + paging) – English Lake District.',
    create: (t) => {
      const water = new VectorLayer({
        properties: {title: 'Surface water'},
        source: new OGCApiFeatures({url: 'https://demo.ldproxy.net/zoomstack/collections/surfacewater', limit: 500, maxPages: 4}),
        style: new Style({fill: new Fill({color: 'rgba(40,120,255,0.65)'}), stroke: new Stroke({color: '#1d4fbf', width: 1})}),
      });
      const woods = new VectorLayer({
        properties: {title: 'Woodland'},
        source: new OGCApiFeatures({url: 'https://demo.ldproxy.net/zoomstack/collections/woodland', limit: 500, maxPages: 4}),
        style: new Style({fill: new Fill({color: 'rgba(30,120,40,0.35)'})}),
      });
      return createMap(t, {center: [-3.1, 54.5], zoom: 11.5, headingDeg: 340, osm: 0.9, layers: [woods, water]});
    },
  },
  {
    id: 'source-ogcapi-vector-tiles',
    group: '2D layer sources draped on a DTM',
    title: 'OGC API – Tiles (vector tiles, MVT)',
    description: 'VectorTileLayer + OGCVectorTile (ldproxy zoomstack) styled per MVT layer – Snowdonia / Lake District.',
    create: (t) => {
      const styles: Record<string, Style> = {
        surfacewater: new Style({fill: new Fill({color: '#7fb2ff'}), stroke: new Stroke({color: '#3d78d8', width: 1})}),
        woodland: new Style({fill: new Fill({color: 'rgba(60,140,60,0.55)'})}),
        greenspace: new Style({fill: new Fill({color: 'rgba(140,200,120,0.55)'})}),
        roads_local: new Style({stroke: new Stroke({color: '#ffffff', width: 1.5})}),
        roads_regional: new Style({stroke: new Stroke({color: '#f7c948', width: 2.5})}),
        roads_national: new Style({stroke: new Stroke({color: '#e8590c', width: 3})}),
        contours: new Style({stroke: new Stroke({color: 'rgba(120,80,40,0.6)', width: 0.8})}),
        local_buildings: new Style({fill: new Fill({color: '#9e8f86'})}),
      };
      return createMap(t, {
        center: [-3.08, 54.55],
        zoom: 12,
        headingDeg: 20,
        layers: [
          new VectorTileLayer({
            properties: {title: 'Zoomstack vector tiles'},
            source: new OGCVectorTile({url: 'https://demo.ldproxy.net/zoomstack/tiles/WebMercatorQuad', format: new MVT(), attributions: 'Contains OS data © Crown copyright and database right'}),
            style: (f: any) => styles[f.get('layer')] ?? null,
          }),
        ],
        osm: 0.9,
      });
    },
  },
  {
    id: 'source-ogcapi-vector-tiles-swisstopo',
    group: '2D layer sources draped on a DTM',
    title: 'OGC API – Tiles (vector tiles, swisstopo)',
    description:
      'VectorTileLayer + OGCVectorTile with the swisstopo base map (MVT), styled per layer and class, on swissALTI3D – Interlaken. swisstopo serves these tiles without OGC API, so a local facade provides the tileset and tile matrix set documents.',
    create: (t) =>
      createMap(t, {
        center: [7.86, 46.686],
        zoom: 13.5,
        headingDeg: 160,
        exaggeration: 1.2,
        dtm: new DTMSwissALTI3D({fallback: awsTerrainTiles()}),
        layers: [
          swisstopoBackground(),
          new VectorTileLayer({
            properties: {title: 'swisstopo vector tiles'},
            source: new OGCVectorTile({
              url: '/mock-ogcapi/collections/swisstopo-base/tiles/WebMercatorQuad',
              format: new MVT({layers: SWISSTOPO_VT_LAYERS}),
              attributions: '© swisstopo',
            }),
            style: swisstopoStyle,
          }),
        ],
      }),
  },
  {
    id: 'source-protomaps',
    group: '2D layer sources draped on a DTM',
    title: 'Protomaps (PMTiles basemap)',
    description:
      'VectorTileLayer + Protomaps: the OpenStreetMap basemap as vector tiles in one .pmtiles file, read with HTTP range requests without a tile server, styled per layer and kind, on swissALTI3D – Interlaken. The file is a small cut-out (zoom 0–15) of the planet, so there is no map far from it.',
    create: (t) =>
      createMap(t, {
        center: [7.86, 46.686],
        zoom: 13.8,
        headingDeg: 160,
        exaggeration: 1.2,
        dtm: new DTMSwissALTI3D({fallback: awsTerrainTiles()}),
        layers: [
          new VectorTileLayer({
            properties: {title: 'Protomaps basemap'},
            source: new Protomaps({url: new URL('./data/sample-protomaps.pmtiles', import.meta.url).href, format: new MVT({layers: PROTOMAPS_LAYERS})}),
            style: protomapsStyle,
          }),
        ],
      }),
  },
  {
    id: 'source-vector-geojson',
    group: '2D layer sources draped on a DTM',
    title: 'Vector (GeoJSON features)',
    description: 'VectorLayer + VectorSource with inline GeoJSON: polygon, route line and peaks, clamped on the terrain.',
    create: (t) => {
      const geojson = {
        type: 'FeatureCollection',
        features: [
          {type: 'Feature', properties: {kind: 'area'}, geometry: {type: 'Polygon', coordinates: [[[-105.66, 40.22], [-105.56, 40.22], [-105.56, 40.29], [-105.66, 40.29], [-105.66, 40.22]]]}},
          {type: 'Feature', properties: {kind: 'route'}, geometry: {type: 'LineString', coordinates: [[-105.6, 40.2], [-105.62, 40.23], [-105.6, 40.25], [-105.615, 40.255]]}},
          {type: 'Feature', properties: {kind: 'peak'}, geometry: {type: 'Point', coordinates: [-105.6151, 40.2549]}},
        ],
      };
      const source = new VectorSource({features: new GeoJSON().readFeatures(geojson, {featureProjection: 'EPSG:3857'})});
      return createMap(t, {
        center: [-105.61, 40.25],
        zoom: 12.3,
        headingDeg: 340,
        osm: true,
        layers: [
          new VectorLayer({
            properties: {title: 'GeoJSON features'},
            source,
            style: (f: any) => {
              switch (f.get('kind')) {
                case 'area':
                  return new Style({fill: new Fill({color: 'rgba(255,60,60,0.22)'}), stroke: new Stroke({color: '#d00', width: 2, lineDash: [8, 6]})});
                case 'route':
                  return new Style({stroke: new Stroke({color: '#0057ff', width: 4, lineCap: 'round'})});
                default:
                  return new Style({image: new CircleStyle({radius: 8, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#000', width: 2})})});
              }
            },
          }),
        ],
      });
    },
  },
];

const vector3d: Example[] = [
  {
    id: 'vector3d-geojson',
    group: '3D vectors (not draped)',
    title: 'Vector 3D (GeoJSON with heights)',
    description:
      'Vector3DLayer: GeoJSON features drawn as 3D geometry instead of being draped – a helicopter flight (LineString with Z), an extruded translucent airspace (Polygon at 3200 m + 1200 m extrusion) and summits (Points with Z), all absolute; the Hörnli route clamped to the ground – Matterhorn.',
    create: (t) => {
      const air = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {kind: 'flight'},
            geometry: {
              type: 'LineString',
              coordinates: [
                [7.7533, 46.0247, 1620], [7.735, 46.0, 2600], [7.705, 45.987, 3600], [7.675, 45.982, 4400], [7.6586, 45.9855, 4750],
                [7.646, 45.9763, 4750], [7.6586, 45.967, 4750], [7.671, 45.9763, 4700], [7.7, 45.995, 3700], [7.73, 46.015, 2500], [7.7533, 46.0247, 1620],
              ],
            },
          },
          {
            type: 'Feature',
            properties: {kind: 'airspace', height: 1200},
            geometry: {type: 'Polygon', coordinates: [[[7.7, 45.925, 3200], [7.745, 45.925, 3200], [7.755, 45.945, 3200], [7.715, 45.955, 3200], [7.7, 45.925, 3200]]]},
          },
          {type: 'Feature', properties: {kind: 'peak', name: 'Matterhorn'}, geometry: {type: 'Point', coordinates: [7.6586, 45.9763, 4478]}},
          {type: 'Feature', properties: {kind: 'peak', name: 'Dent d’Hérens'}, geometry: {type: 'Point', coordinates: [7.6053, 45.9703, 4171]}},
          {type: 'Feature', properties: {kind: 'peak', name: 'Breithorn'}, geometry: {type: 'Point', coordinates: [7.7489, 45.9411, 4164]}},
          {type: 'Feature', properties: {kind: 'peak', name: 'Ober Gabelhorn'}, geometry: {type: 'Point', coordinates: [7.6683, 46.0386, 4063]}},
        ],
      };
      const ground = {
        type: 'Feature',
        properties: {kind: 'trail'},
        geometry: {type: 'LineString', coordinates: [[7.7083, 45.9917], [7.695, 45.9875], [7.6806, 45.9819], [7.67, 45.979], [7.6586, 45.9763]]},
      };
      const format = new GeoJSON();
      const styles: Record<string, Style> = {
        flight: new Style({stroke: new Stroke({color: '#ff2d55', width: 4})}),
        airspace: new Style({fill: new Fill({color: 'rgba(0,140,255,0.25)'}), stroke: new Stroke({color: '#0a64c8', width: 2})}),
        peak: new Style({image: new CircleStyle({radius: 7, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#000', width: 2})})}),
      };
      return createMap(t, {
        center: [7.69, 45.975],
        zoom: 12.6,
        headingDeg: 250,
        tiltDeg: 62,
        osm: true,
        layers: [
          new Vector3DLayer({
            properties: {title: 'Flight, airspace, summits'},
            source: new VectorSource({features: format.readFeatures(air, {featureProjection: 'EPSG:3857'})}),
            altitudeMode: 'absolute',
            extrude: 'height',
            style: (f: any) => styles[f.get('kind')],
          }),
          new Vector3DLayer({
            properties: {title: 'Hörnli route'},
            source: new VectorSource({features: format.readFeatures(ground, {featureProjection: 'EPSG:3857'})}),
            altitudeMode: 'clampToGround',
            heightOffset: 5,
            style: new Style({stroke: new Stroke({color: '#00c853', width: 3})}),
          }),
        ],
      });
    },
  },
];

/** Need the dev server (its proxy or the mock OGC API), so the static build (GitHub Pages) leaves them out. */
const DEV_SERVER_ONLY = ['dtm-cog', 'source-ogcapi-maps', 'source-ogcapi-map-tiles', 'source-ogcapi-vector-tiles-swisstopo'];

const all: Example[] = [...dtm, ...raster, ...vector, ...arcgis, geoparquet, flatgeobuf, ...vector3d, cluster, heatmap, wfs2d, geoparquetGeoArrow, vectorIcons, ...vectorFormats, gml, jsonfg, ...tiles3d, tiles3dSwitzerland, wfsSelect, draw, selectModify, draw3d, vectorEdit, elevationClick, excavation, tunnelXray, ...ifc, collada, lineOfSight];

export const examples = import.meta.env.PROD ? all.filter((e) => !DEV_SERVER_ONLY.includes(e.id)) : all;
