# Shape-Pipe-Viewer – 3D maps on three.js - API definition based on OpenLayers

TypeScript 3D map framework in [`src/`](./src) whose API follows OpenLayers 10 (`Map`, `View`, layers, sources,
interactions, controls, `proj`, `tilegrid`, …) and renders **only with three.js**. See [plan.md](./plan.md) for the
architecture, the compatibility matrix and the implementation progress.

## Live examples

Live: <https://bad-ch.github.io/Shape-Pipe-Viewer/> (a few examples need the dev server and run only locally).

## Install and how to start

```sh
npm install shape-pipe-viewer
```

```ts
import {Map, View, TerrainLayer, TileLayer, OSM, DTMGeoTIFFTile, fromLonLat, SunLight} from 'shape-pipe-viewer';

const map = new Map({
  target: 'map',
  layers: [
    new TerrainLayer({source: new DTMGeoTIFFTile({url: '/dem/{z}/{x}/{y}.tif', projection: 'EPSG:3857', tileSize: 512})}),
    new TileLayer({source: new OSM()}), // any 2D layer is draped on the terrain
  ],
  view: new View({center: fromLonLat([10.54, 46.51]), zoom: 12, tilt: 1}), // tilt in radians
  exaggeration: 1.5,
});
map.addLight(new SunLight({date: new Date()}));
map.getView().setCamera({position: [x, y, 3000], target: [x, y, 800]}); // camera in view projection, height in m
map.getView().flyTo({center, zoom: 14, tilt: 1.1, duration: 3000});
```

## 3D specific API

| Area | API |
|------|-----|
| Rendering | WebGPU, with an automatic fallback to WebGL 2 where the browser has no WebGPU; `Map#getRendererBackend`, `Map#whenRendererReady`, `rendererOptions: {forceWebGL: true}` ([details](doc/map-and-view.md#rendering-webgpu-and-webgl)) |
| 2D mode | `new Map({mode: '2d'})`: a flat map seen only from the top, without tilt, terrain and haze ([details](doc/map-and-view.md#2d-mode)) |
| Camera | `View#setTilt/setCenterElevation/setCamera/lookAt/setCameraPosition/flyTo/getCameraPosition`, `maxTilt`, `fov` |
| Haze | `new Map({haze: {distance: 2000}})` / `Map#setHaze`: everything farther than `distance` from the camera gets increasingly blurred and foggy (`range`, `units: 'meters' \| 'view'`, `blur`, `density`, `color`; `null` = all sharp) |
| Lights | `AmbientLight`, `DirectionalLight` (azimuth/elevation), `HemisphereLight`, `SunLight` (date + location); `Map#addLight` |
| Terrain | `TerrainLayer` (`gridSize`, `maxScreenSpaceError`, `drapeSize`, `minDrapeZoom`, `wireframe`, `prefetchLevels`, `maxConcurrentLoads`), `Map#getElevation`, `Map#getCoordinateFromPixel3D`, `Map#setExaggeration` |
| DTM sources | `DTMGeoTIFF`, `DTMCOG` (blocks decoded in a worker `pool`, kept in a `decodedCacheSize` MiB cache), `DTMGeoTIFFTile` (raster tiles of GeoTIFF; `reuseAncestors` samples deep terrain tiles from coarser data tiles), `DTMEsriAsciiGrid`, `DTMRaster`, `DTMFlat`, `DTMSwissALTI3D` (swisstopo km² COGs found via STAC, with a `fallback` DTM) |
| 2D on DTM | `TileLayer`, `ImageLayer`, `VectorLayer`, `VectorTileLayer` with XYZ, OSM, TileWMS, ImageWMS, WMTS, OGCMap, OGCMapTile, COG (aerial photos and satellite images), ImageArcGISRest, TileArcGISRest, ArcGISFeatures, WFS, OGCApiFeatures, GeoParquet, FlatGeobuf, OGCVectorTile, Protomaps (PMTiles), VectorSource |
| Clusters, heat maps | For the points of any vector source: `Cluster` (a source which wraps another one, [details](doc/sources.md#cluster)) and `HeatmapLayer` ([details](doc/layers.md#heatmaplayer)) |
| Vector formats | `GeoJSON`, `JSONFG` (OGC JSON-FG: circular arcs, compound curves, prisms, polyhedra), `GML` (2, 3.1 and 3.2: WFS responses, curves, solids), `KML` (with its styles), `GPX`, `WKT` (read and write) and `MVT` (read), as `format` of a vector (tile) source ([details](doc/vector-data.md#formats)) |
| GeoParquet | `GeoParquet`: partial reads with HTTP range requests, only the row groups around the view of a large file, unloaded again above a memory limit, geometries as WKB or GeoArrow, parsed by [hyparquet](https://github.com/hyparam/hyparquet) ([details](doc/sources.md#geoparquet)) |
| FlatGeobuf | `FlatGeobuf`: partial reads with HTTP range requests, only the index nodes and features around the view of a large file, unloaded again above a memory limit ([details](doc/sources.md#flatgeobuf)) |
| ArcGIS REST | Map and image services (`ImageArcGISRest`, `TileArcGISRest`, also cached tiles) and feature services (`ArcGISFeatures`, drawn with the symbology of the service) of ArcGIS Server and ArcGIS Online, with their legend graphics in the `Legend` control ([details](doc/sources.md#arcgis-rest-api)) |
| Editing | `Draw`, `Modify`, `Select` and `Snap` interactions for draped and 3D vector layers, with sketches as three.js geometry ([details](doc/interactions-and-controls.md#drawing-and-editing-features)) |
| 3D vectors | `Vector3DLayer`: features as three.js geometry instead of draped (`altitudeMode` absolute / relativeToGround / clampToGround, `extrude` for polygons, screen sized points, px wide lines); `FontIcon` style: symbol font icons standing on the ground with x/y/z rotation |
| 3D models | `ModelLayer` (any three.js object) and the `TranslateModel` interaction; models and `Vector3DLayer` polygons push the terrain away (`excavate: 'pit' \| 'tunnel' \| false`, `TerrainLayer#addExcavation`) |
| BIM | `IFCLayer` + `IFC` source (IFC2x3 / IFC4, parsed by [web-ifc](https://github.com/ThatOpen/engine_web-ifc)), `SelectElement` interaction: click an element for its attributes, type, materials, property sets and quantities ([details](doc/3d-content.md#ifclayer-bim)) |
| COLLADA | `ColladaLayer` + `Collada` source (`.dae`, read by the three.js `ColladaLoader`), placed by the geographic location of the file ([details](doc/3d-content.md#colladalayer)) |
| Cut box | `CutBoxControl`, `Map#setCutBox` with `CutBox`, `DragCutBox`: cuts a box out of terrain, 3D tiles, models, BIM and 3D vectors and shows the cross-sections ([details](doc/3d-content.md#cut-box)) |
| Line of sight | `LineOfSightControl`, `Map#setLineOfSight` with `LineOfSight`, `DragLineOfSight`: an eye which you drag over the map and lift; what it sees of terrain, 3D tiles, models, BIM and 3D vectors is tinted, computed on the GPU ([details](doc/3d-content.md#line-of-sight)) |
| 3D Tiles | `Tiles3DLayer` + `OGC3DTiles`, rendered by [3d-tiles-renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS) (b3dm, i3dm, pnts, cmpt, glb/gltf, implicit tiling, Draco/KTX2, plugins via `plugins: [...]`) |

Navigation: drag = pan, wheel / double click / `+` `-` = zoom to cursor, **Shift+drag = zoom box**,
right/middle drag or Alt+Shift+drag = rotate & tilt, pinch/twist on touch, arrow keys.

## Examples (one per source type, each combined with a DTM)

Live: <https://bad-ch.github.io/Shape-Pipe-Viewer/> (a few examples need the dev server and run only locally).

```
npm install
npm run dev          # http://localhost:5173/examples/index.html
```

The viewer shows the progress of the downloads ([`examples/download-progress.ts`](./examples/download-progress.ts)):
requests done and still running per data source, and the data received.

Every example has a layer switcher ([`examples/layer-switcher.ts`](./examples/layer-switcher.ts), named by the layer's `title` property)
and, next to the zoom buttons, buttons which cut a box out of the map to show cross-sections and show what can be seen
from a point.
`examples/registry.ts` lists them (DTM formats, XYZ, WMS tiled/image, WMTS, OGC API Maps/Map Tiles/Features/Vector Tiles,
Protomaps (PMTiles), WFS, ArcGIS map and feature services, a 2D mode map with WFS 1.1.0, GeoJSON vector, 3D GeoJSON vector, KML, GPX, WKT, GML, JSON-FG, OGC 3D Tiles, IFC, COLLADA, line of sight).
`format-kml`, `format-gpx` and `format-wkt` load a file of that format, open your own and save the features as KML, GPX,
WKT or GeoJSON ([details](doc/vector-data.md#kml-gpx-and-wkt)).
`draw`, `select-modify` and `draw-3d` show the `Draw`, `Select`, `Modify` and `Snap` interactions.
`format-gml` shows GML geometries from points to arcs and solids, `source-wfs-gml` a WFS with GML output
([details](doc/vector-data.md#gml)).
`format-jsonfg` shows one feature of every JSON-FG geometry type, curves and solids included
([details](doc/vector-data.md#json-fg)).
`source-arcgis-map`, `source-arcgis-map-tiled` and `source-arcgis-map-cached` show ArcGIS map services, `source-arcgis-features`
and `source-arcgis-features-classes` feature services with their symbology and legend
([details](doc/sources.md#arcgis-rest-api)).
`vector-cluster` clusters the earthquakes around Japan and `vector-heatmap` draws those of California as a heat map.
`source-geoparquet` shows the buildings of Switzerland out of one 383 MB GeoParquet file, of which only the parts around the
view are downloaded ([details](doc/sources.md#geoparquet)).
`source-flatgeobuf` shows the same buildings out of a 704 MB FlatGeobuf file, read through its spatial index
([details](doc/sources.md#flatgeobuf)).
`source-geoparquet-geoarrow` shows countries and cities from GeoParquet files with GeoArrow encoded geometries
([details](doc/sources.md#geoparquet-geometry-encodings)).
`line-of-sight` shows the analysis in a small village with a hill and a ridge, mixing terrain, a draped 2D layer, 3D
vectors, models, COLLADA and IFC.
`ifc` shows a building information model with the metadata of the clicked element; open your own `.ifc` file in it.
Its hide mode selects several elements and lets them disappear until you reset them.
`ifc-campus` is a large one (7 879 elements: structure, facade, rooms, furniture, building services, four basement
floors, buried utilities and boreholes) with a floor picker and a see-through ground (`node tools/make-sample-ifc.mjs` and `node tools/make-campus-ifc.mjs` regenerate the two models).
`collada` shows a lookout tower and a hut from a `.dae` file on a hill above Bern; turn, move or X-ray it, or open your own
file (`node tools/make-sample-collada.mjs` regenerates the model).
`vector-icons` puts Swiss LV95 (EPSG:2056) data on swissALTI3D: draped line and polygons, and symbol font icons that
stand on the ground, with a style panel.
`source-ogc-3dtiles-switzerland` streams every building, tree and bridge of Switzerland (swisstopo tilesets) with sun,
shadows, object picking and a tour. `wfs-select` shows how to select one or more features of a WFS
layer (click, Shift/Ctrl click, box). `vector-edit` creates,
modifies and deletes the points, lines and polygons of a GeoJSON file (open, drop or paste, then save), with property
editing, undo/redo and lengths and areas both planar and along the DTM surface. The dev server proxies the elevation buckets (no CORS) and hosts a small OGC API –
Maps / Tiles / WFS facade (`examples/ogcapi-mock.ts`) so that those examples work against stable backends.
`node tools/make-sample-data.mjs` regenerates the offline sample DTMs (`examples/data/colorado.tif|asc`).

## Scripts

`npm run typecheck` · `npm test` (vitest, node) · `npm run build` (library in `dist/`)

## Credits

The API and parts of the code follow [OpenLayers](https://openlayers.org/), © 2005-present OpenLayers Contributors,
BSD 2-Clause License. See [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
