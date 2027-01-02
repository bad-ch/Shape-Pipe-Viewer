// GeoParquet with GeoArrow encoded geometries (GeoParquet 1.1 `multipolygon` and `point` instead of WKB): the Natural
// Earth countries and cities of the sample data of GeoArrow, https://github.com/geoarrow/geoarrow-data
import VectorLayer from 'spv/layer/Vector';
import GeoParquet from 'spv/source/GeoParquet';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';

/** Served with CORS and range requests; the tag keeps the files as they are. */
const DATA = 'https://raw.githubusercontent.com/geoarrow/geoarrow-data/v0.2.0/natural-earth/files';

const ATTRIBUTION = 'Countries and cities: <a href="https://www.naturalearthdata.com">Natural Earth</a>, as GeoParquet by <a href="https://github.com/geoarrow/geoarrow-data">geoarrow-data</a>';

function countryStyle(color: string): Style {
  return new Style({fill: new Fill({color: `rgba(${color},0.35)`}), stroke: new Stroke({color: `rgb(${color})`, width: 1.5})});
}

/** By the attribute `continent`. */
const CONTINENTS: Record<string, Style> = {
  Africa: countryStyle('217,119,6'),
  Asia: countryStyle('220,38,38'),
  Europe: countryStyle('37,99,235'),
  'North America': countryStyle('22,163,74'),
  'South America': countryStyle('147,51,234'),
  Oceania: countryStyle('8,145,178'),
};
const OTHER = countryStyle('100,116,139');

const CITY = new Style({image: new CircleStyle({radius: 4, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#000', width: 1})})});

const example: Example = {
  id: 'source-geoparquet-geoarrow',
  group: '2D map (top view only)',
  title: 'GeoParquet (GeoArrow encoding)',
  description:
    'VectorLayer + GeoParquet with geometries in GeoArrow encoding (nested x / y columns instead of WKB): the Natural Earth countries (multipolygon), coloured by continent, and cities (point), read from two files in the sample data of GeoArrow.',
  create: (target) =>
    createMap(target, {
      mode: '2d',
      center: [15, 30],
      zoom: 3,
      osm: true,
      layers: [
        new VectorLayer({
          properties: {title: 'Countries (GeoArrow multipolygon)'},
          source: new GeoParquet({url: `${DATA}/natural-earth_countries_native.parquet`, attributions: ATTRIBUTION}),
          style: (feature: any) => CONTINENTS[feature.get('continent')] ?? OTHER,
        }),
        new VectorLayer({
          properties: {title: 'Cities (GeoArrow point)'},
          source: new GeoParquet({url: `${DATA}/natural-earth_cities_native.parquet`}),
          style: CITY,
        }),
      ],
    }),
};

export default example;
