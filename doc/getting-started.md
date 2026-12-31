# Getting started

## Run the repository

```sh
npm install
npm run dev        # opens http://localhost:5173/examples/index.html
```

Other scripts: `npm run typecheck`, `npm test`, `npm run build` (library output in `dist/`).

## Your first page

Create two files in the `examples/` folder. The dev server then serves your page at `http://localhost:5173/examples/hello.html`.

`examples/hello.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Hello Shape-Pipe-Viewer</title>
    <style>
      html, body { height: 100%; margin: 0; }
      #map { position: absolute; inset: 0; }
    </style>
  </head>
  <body>
    <div id="map"></div>
    <script type="module" src="./hello.ts"></script>
  </body>
</html>
```

The target element needs a width and a height, otherwise nothing is drawn.

`examples/hello.ts`: use any of the examples below.

## Example 1: a tilted OpenStreetMap

The ground is flat, because no elevation source is set.

```ts
import {Map, View, TileLayer, OSM, fromLonLat} from 'shape-pipe-viewer';

new Map({
  target: 'map',
  layers: [new TileLayer({source: new OSM()})],
  view: new View({
    center: fromLonLat([10.54, 46.51]), // [longitude, latitude]
    zoom: 12,
    tilt: 1, // radians
  }),
});
```

Drag to pan, use the wheel to zoom, and drag with the right mouse button to rotate and tilt.

## Example 2: add terrain

A `TerrainLayer` gives the map relief. All 2D layers are draped on it.

```ts
import {Map, View, TerrainLayer, TileLayer, OSM, DTMGeoTIFFTile, SunLight, AmbientLight, fromLonLat} from 'shape-pipe-viewer';

const terrain = new TerrainLayer({
  source: new DTMGeoTIFFTile({
    url: '/proxy/dem/{z}/{x}/{y}.tif', // proxied by the dev server, see vite.config.ts
    tileSize: 512,
    maxZoom: 13,
    noDataValue: -32768,
    attributions: 'Elevation: Mapzen Terrain Tiles',
  }),
});

new Map({
  target: 'map',
  layers: [terrain, new TileLayer({source: new OSM()})],
  view: new View({center: fromLonLat([7.658, 45.976]), zoom: 13, tilt: 1.1}),
  exaggeration: 1.5,
  lights: [new AmbientLight({intensity: 1.5}), new SunLight({intensity: 2})],
});
```

The elevation server sends no CORS headers, so a browser cannot call it directly. Outside this dev server you need your own proxy or an elevation service that allows cross-origin requests.

## Example 3: draw your own data

```ts
import {Map, View, TileLayer, OSM, VectorLayer, VectorSource, GeoJSON, Style, Fill, Stroke, CircleStyle, fromLonLat} from 'shape-pipe-viewer';

const geojson = {
  type: 'FeatureCollection',
  features: [
    {type: 'Feature', properties: {name: 'Route'}, geometry: {type: 'LineString', coordinates: [[7.75, 46.02], [7.70, 45.99], [7.66, 45.98]]}},
    {type: 'Feature', properties: {name: 'Summit'}, geometry: {type: 'Point', coordinates: [7.6586, 45.9763]}},
  ],
};

const features = new GeoJSON().readFeatures(geojson, {featureProjection: 'EPSG:3857'});

const vector = new VectorLayer({
  source: new VectorSource({features}),
  style: new Style({
    stroke: new Stroke({color: '#0057ff', width: 4}),
    image: new CircleStyle({radius: 8, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#000', width: 2})}),
  }),
});

new Map({
  target: 'map',
  layers: [new TileLayer({source: new OSM()}), vector],
  view: new View({center: fromLonLat([7.70, 45.99]), zoom: 12.5, tilt: 0.9}),
});
```

## Example 4: react to clicks and fly somewhere

```ts
import {Map, View, TileLayer, OSM, fromLonLat, toLonLat} from 'shape-pipe-viewer';

const map = new Map({
  target: 'map',
  layers: [new TileLayer({source: new OSM()})],
  view: new View({center: fromLonLat([8.54, 47.37]), zoom: 12}),
});

map.on('singleclick', (event: any) => {
  const [lon, lat] = toLonLat(event.coordinate);
  console.log(`clicked at ${lon.toFixed(5)}, ${lat.toFixed(5)}`);

  map.getView().flyTo({center: event.coordinate, zoom: 15, tilt: 1.1, duration: 2000});
});
```

## Next steps

- [Map and View](map-and-view.md) for the camera API
- [Sources](sources.md) for WMS, WMTS, WFS and OGC API data
- [`examples/registry.ts`](../examples/registry.ts) for one complete example per source type
