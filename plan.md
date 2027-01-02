# spv – OpenLayers‑compatible 3D map framework on three.js

> **Resume instructions:** read the *Progress* section (bottom), pick the first unchecked item,
> implement it, tick it and add a line to the *Log*. Everything is runnable at every milestone:
> `npm run typecheck`, `npm test`, `npm run dev` (demo at `/examples/index.html`).

## 1. Goals

* A TypeScript 3D map framework in `src/` that follows the **OpenLayers 10 API** (see `openlayers/src/ol`) as
  closely as possible (same module layout, class names, option names, events, default exports),
  rendering **only with three.js** (`WebGPURenderer` with its WebGL 2 fallback, `Scene`, `PerspectiveCamera`, `*Light`).
* **DTM** (digital terrain model) is a first class layer: formats GeoTIFF, raster tiles of GeoTIFF, COG, ESRI ASCII Grid.
* 3D specific API where OpenLayers has no equivalent: tilt/heading camera, camera setters, lights, terrain, elevation sampling.
* Navigation: pan, zoom (wheel, +/-, double click), zoom box (Shift+drag), rotate/tilt (Alt+Shift+drag / right drag / middle drag), pinch, keyboard.
* OGC services stay 2D and are **draped on the DTM** (WMS, WFS, WMTS, OGC API Features / Maps / Vector Tiles).
* **OGC 3D Tiles** layer + source (tileset.json 1.0/1.1, b3dm/glb/gltf/i3dm‑as‑glb, pnts, external tilesets).

## 2. Compatibility matrix (OpenLayers → spv)

| OpenLayers module            | spv module (`src/…`)           | Notes |
|------------------------------|---------------------------------|-------|
| `ol/Map`                     | `Map.ts`                        | same options/methods; renders with three.js; extra: `getScene/getCamera/getRenderer/getLights/addLight/getTerrain/getElevation/getCoordinateFromPixel3D` |
| `ol/View`                    | `View.ts`                       | `center/resolution/zoom/rotation/projection/constraints/fit/animate` identical; extra `tilt`, `centerElevation`, camera setters (`setCamera`, `lookAt`, `setPosition`, `flyTo`) |
| `ol/Observable, Object, Collection, events/*` | same                | 1:1 API |
| `ol/proj*`, `ol/extent`, `ol/coordinate`, `ol/tilegrid*` | same        | EPSG:3857/4326 built in, others through `proj4` (`register`) |
| `ol/layer/Base,Layer,Group`  | `layer/Base.ts, Layer.ts, Group.ts` | opacity, visible, zIndex, extent, min/maxZoom/Resolution |
| `ol/layer/Tile, Image, Vector, VectorTile` | same          | **draped** on terrain (canvas composition per terrain tile) |
| `ol/source/*`                | same names where an OL source exists (XYZ, OSM, TileWMS, ImageWMS, WMTS, OGCMap, OGCMapTile, OGCVectorTile, Vector, …) | |
| — (3D only)                  | `layer/Terrain.ts`, `layer/Tiles3D.ts`, `source/DTM*.ts`, `source/OGC3DTiles.ts`, `light/*`, `camera` in `View` | |
| `ol/interaction/*`           | `interaction/*`                 | DragPan, MouseWheelZoom, DragZoom (zoom box), DragRotate (+tilt), DoubleClickZoom, KeyboardPan/Zoom, PinchZoom, Draw, Modify, Select, Snap |
| `ol/control/*`               | `control/*`                     | Zoom, Attribution, Rotate (+tilt), MousePosition (+elevation), ScaleLine |

Default exports and file names mirror OpenLayers (`import TileLayer from 'spv/layer/Tile'`);
`src/index.ts` also provides named exports.

## 3. Architecture

```
Map ──owns──> THREE.WebGLRenderer, THREE.Scene, THREE.PerspectiveCamera, ambient/sun lights (Collection<Light>)
 │  view: View  (orbit camera model: center[x,y] + centerElevation + resolution + rotation + tilt)
 │  layers: Collection<BaseLayer>
 │  render loop (requestAnimationFrame, on‑demand) → layer.render(frameState)
 ├─ TerrainLayer  (quad‑tree LOD, screen‑space‑error, skirts, per‑tile DTM sampling, per‑tile draped texture)
 │      └ DTMSource  (GeoTIFF | COG | GeoTIFF tiles | ESRI ASCII Grid | Flat)   → ElevationTile (Float32 grid)
 ├─ 2D layers (Tile, Image, Vector, VectorTile)  → `Layer.drawTo(ctx, request)` composited by the terrain
 └─ Tiles3DLayer (OGC 3D Tiles; local ENU⇄projection linearisation, SSE traversal, GLTFLoader)
```

* **World frame:** three.js `x = easting`, `y = elevation × verticalScale`, `z = −northing`, relative to a floating
  origin (`Map.getOrigin()`), re‑based automatically when the view centre moves far away (float32 precision).
* **Camera model:** orbit around the `target` (`center`, `centerElevation`). `resolution` = map units per pixel at the
  target (⇒ distance = resolution·H/2/tan(fov/2)); `rotation` is OL style (clockwise, radians), `tilt` 0 = nadir.
  Free camera setters convert position/lookAt to this model.
* **Vertical scale:** `Map({verticalScale: 'auto'|number})`, `auto` compensates the Mercator point scale (EPSG:3857).
* **Draping:** each terrain tile asks the visible 2D layers to paint the tile extent onto a canvas
  (`Layer.drawTo`) → `CanvasTexture`. Tile layers reproject on the fly (coarse transform grid + bilinear).
* **DTM sampling:** terrain vertices are generated in the *map projection*; each vertex is transformed to the DTM CRS and
  bilinearly sampled ⇒ no raster warping, any CRS combination works.

## 4. 3D specific API (first version)

```ts
// View
view.setTilt(rad) / getTilt();  view.setCenterElevation(m);  view.setMaxTilt(rad)
view.setCamera({ position:[x,y,z], target:[x,y,z] | heading, tilt, fov })   // position/target in view projection, z = metres
view.lookAt(coord, elevation?);  view.getCameraPosition();  view.flyTo({center, resolution|zoom, tilt, rotation, duration})
// Map
map.addLight(light) / getLights();  map.getTerrain();  map.getElevation(coord);  map.setVerticalScale(n)
// Layers/sources
new TerrainLayer({ source: new DTMGeoTIFF({url}), wireframe, color, minDrapeZoom })   // vertical exaggeration: Map option / map.setExaggeration()
new DTMGeoTIFF / DTMCOG / DTMGeoTIFFTile / DTMEsriAsciiGrid / DTMFlat
new Tiles3DLayer({ source: new OGC3DTiles({ url }) })
// Lights
new AmbientLight, DirectionalLight, HemisphereLight, SunLight({date, shadow})  → map.addLight()
```

## 5. Dependencies

`three`, `3d-tiles-renderer` (NASA-AMMOS 3DTilesRendererJS: OGC 3D Tiles loading/traversal/parsing), `geotiff` (GeoTIFF/COG incl. HTTP range + overviews), `proj4` (CRS), `pbf` + `@mapbox/vector-tile` (MVT), `pmtiles` (Protomaps archives).
Dev: `typescript`, `vite`, `vitest`, `jsdom`.

## 6. Progress  (update while working!)

Legend: `[ ]` open · `[~]` in progress · `[x]` done

### Phase 0 – Scaffolding
- [x] package.json, tsconfig, vite config (dev proxy, OGC mock plugin), vitest config, folder `src/`
- [x] example app `examples/index.html` + `viewer.html` (panel: tilt, heading, exaggeration, sun, wireframe)

### Phase 1 – Core (OL parity)
- [x] events, Observable, Object, Collection, util, math, easing
- [x] extent, coordinate, size
- [x] proj (Projection, 3857, 4326, proj4 register, transforms, `getUnitsPerMeter`)
- [x] tilegrid (TileGrid, createXYZ, …)
- [x] Feature, geom, style (minimal), format/GeoJSON, format/JSONFG (curves and solids in geom/curves and geom/solids), format/KML, format/GPX, format/WKT

### Phase 2 – Map, View, navigation, lights
- [x] View (orbit camera, constraints, animate, fit, camera setters, flyTo)
- [x] Map (three.js renderer, render loop, floating origin, events, coordinate⇄pixel, `getElevation`)
- [x] interactions (DragPan, MouseWheelZoom, DragZoom/zoom box, DoubleClickZoom, DragRotate(+tilt), PinchZoom, KeyboardPan/Zoom)
- [x] editing interactions (Draw, Modify, Select, Snap) with three.js sketches, examples draw / select-modify / draw-3d
- [x] controls (Zoom, Attribution, Rotate, MousePosition (+elevation), ScaleLine)
- [x] lights (Ambient, Directional, Hemisphere, Sun)

### Phase 3 – DTM & terrain
- [x] ElevationTile / raster sampling helpers (`source/DTM.ts`)
- [x] DTM sources: Flat, GeoTIFF, COG, GeoTIFF tiles, ESRI ASCII Grid
- [x] TerrainLayer (quadtree LOD, skirts, normals, drape, inherited parent textures)
- [x] elevation query (`map.getElevation`) + centerElevation follow

### Phase 4 – 2D layers & OGC services (draped)
- [x] layer Base/Layer/Group/Tile/Image/Vector/VectorTile with `drawTo`
- [x] sources: XYZ, OSM, TileWMS, ImageWMS, WMTS, OGCMap (API Maps), OGCMapTile, COG (aerial/satellite imagery, range requests)
- [x] sources: Vector + WFS + OGC API Features, OGCVectorTile (MVT), Protomaps (PMTiles)
- [x] canvas vector renderer (Point/Line/Polygon, Style/Fill/Stroke/Circle)

### Phase 5 – OGC 3D Tiles
- [x] tileset metadata (root bounds, URL/headers/query parameters) in `source/OGC3DTiles`; loading, SSE traversal, ADD/REPLACE, b3dm/i3dm/pnts/cmpt/glb, implicit tiling by **3d-tiles-renderer** (NASA-AMMOS 3DTilesRendererJS)
- [x] ECEF/local → map projection placement (`tiles3d/placement`, one double-precision matrix; vertical scale split into a parent group so that the library sees a ~uniform scale)
- [x] Tiles3DLayer (wraps `TilesRenderer`, Draco/KTX2/extra plugins, opacity/unlit/point size, clampToTerrain) + OGC3DTiles source

### Phase 6 – Verification
- [x] unit tests (`npm test`: proj, tilegrid, View camera math, sun, DTM parsers/sampling, OGC URL builders, 3D tiles) – 136 passing
- [x] browser smoke test (Chromium): DTM formats, XYZ, WMS tiled/image, WMTS, OGC API Maps/Tiles/Features/Vector Tiles, WFS, GeoJSON, 3D Tiles
- [x] README with API overview
- [x] one example per layer-source type, combined with a DTM (`examples/registry.ts`, 15 examples)

### Next steps / known issues (pick up here)
- [ ] Visible lighting seams at terrain tile borders (normals computed per tile; fetch 1-cell overscan or blend edge normals)
- [ ] Interaction QA with real pointer input (pan/zoom-to-cursor/zoom box/tilt were verified by unit-testing the View math only)
- [ ] Terrain tile count at high tilt is large (≈70–140 tiles): add horizon/distance cap, `maxScreenSpaceError` tuning, texture memory budget
- [ ] `forEachFeatureAtPixel` / feature picking (draped vectors) and `Overlay`
- [ ] 3D Tiles: picking/feature metadata (available via 3d-tiles-renderer plugins), exact per-vertex ECEF warp (was removed with the own renderer; `local` linearisation only)
- [ ] `PinchRotate`, kinetic tuning, touch device testing
- [ ] Examples that need unstable public services (ahocevar.com WMS/WFS, gnosis.earth OGC API) were replaced by swisstopo / ldproxy / local facade

### Future / out of scope for v1
Terrain‑RGB/quantized‑mesh, extruded 3D vectors,
shadows on terrain, Text style, globe (ECEF) mode, GPU displacement, picking of 3D Tiles features.

## 7. Log
- 2026‑12‑21: plan written, project scaffolding (`package.json`, dependencies installed). Note: `src` was an empty
  *file* in the workspace – replaced by a folder.
- 2026‑12‑21: DTM sources done (`source/DTMFlat`, `DTMRaster`, `DTMEsriAsciiGrid`, `DTMGeoTIFF`, `DTMCOG`, `DTMGeoTIFFTile`; tests `test/dtm*.test.ts`).
- 2026‑12‑21: draped layers done: `layer/Tile|Image|Vector|VectorTile` (`isDrapeable()`/`drawTo`, group opacity, abort, `change` on opacity/visible/style/source), `render/reproject.ts` (lookup grid + affine triangles), `render/canvas.ts`.
- 2026‑12‑21: raster sources done: `source/Tile|UrlTile|TileImage|XYZ|OSM|TileWMS|wms|Image|ImageWMS|WMTS|OGCMap|ogcMapUtil|OGCMapTile|ogcTileUtil`, `tilegrid/WMTS`, `format/WMTSCapabilities`, helpers `uri|tileurlfunction|net|xml|Tile|ImageTile`.
- 2026‑12‑21: vector sources done: `source/Vector|WFS|OGCApiFeatures|VectorTile|OGCVectorTile`, `format/MVT`, `loadingstrategy`, `VectorTile`; tests `test/ogc-*.test.ts`.
- 2026‑12‑21: canvas vector renderer done: `render/canvasVector.ts` (even-odd polygons, Multi*, GeometryCollection, zIndex, style functions).
- 2026-12-21: OGC 3D Tiles done: source/OGC3DTiles (parseTileset, resolveUri, bounding volumes incl. region->OBB, external tilesets, 1.0/1.1; implicit tiling warns + skipped), tiles3d/Tileset (SSE, ADD/REPLACE, queue, LRU, abort), tiles3d/loaders (b3dm/i3dm/pnts/cmpt/glb/gltf, Draco/Meshopt/KTX2 opt-in), tiles3d/placement (ECEF->scene local linearisation, optional exact 'vertex' mode, local-metre tilesets via placement option), layer/Tiles3D; tests test/tiles3d*.test.ts. Note: new Map() in node needs controls: [] and interactions: [] (default controls use document).
- 2026-12-21: core (events/proj/tilegrid/geom/style), View (orbit camera), Map (three.js loop, floating origin), interactions, controls, lights, TerrainLayer + examples app (15 examples) done; fixes found in browser testing: terrain stall on superseded drapes, tiles without children not drawn, class-field init order in Layer ctor, comma-encoding of bbox (ldproxy), WFS/OGC Maps facades. Library build (`vite build`) + 136 unit tests green.

- 2026-12-21: OGC 3D Tiles switched to 3d-tiles-renderer 0.5.5 (NASA-AMMOS): removed the own `tiles3d/Tileset` + `loaders` (and their tests); `Tiles3DLayer` now drives `TilesRenderer` (camera/resolution per frame, group matrix from placement, plugins: GLTFExtensions (Draco/KTX2), ImplicitTiling, user plugins). Implicit tiling now works (new example `source-ogc-3dtiles-implicit`). The library's LRU cache/queues are shared singletons, tuned only when `cacheSize`/`cacheBytes`/`maxConcurrentLoads` are given.
- 2026-12-29: IFC (BIM): `source/IFC` (web-ifc: geometry, IfcSite georeference, property/quantity sets, types, materials), `layer/IFC` (one group per element, highlight, hide classes; extends ModelLayer), `interaction/SelectElement`, example `ifc` with sample house (`tools/make-sample-ifc.mjs`), tests `test/ifc.test.ts`.
- 2026-12-29: large IFC example `ifc-campus` (`tools/make-campus-ifc.mjs`); IFC geometry merged per class/storey/colour, storeys, rooms, classifications, systems and zones. Open: parsing in a worker, instancing (memory), IfcMapConversion.
- 2026-12-29: `ifc-campus` has four basement floors and buried data (utilities, service tunnel, boreholes, geothermal probes); translucent terrain (layer opacity), `IFCLayer` option `excavateFilter`, Ground setting and "Underground only" view in the example.
- 2026-12-29: IFC single elements can be hidden (`IFCLayer#setElementsVisible`); `SelectElement` selects several (`multiple`); "Hide mode" with "Reset hidden" in the IFC examples.
- 2026-12-30: cut box (`cut/CutBox`, `Map#setCutBox`, `CutBoxControl`, `DragCutBox`; in every example): a clipping group over the scene content and cross-sections on the faces (`cut/CutSections`: solids of meshes incl. IFC elements and 3D Tiles batches, soil from the drawn terrain minus excavations); picking looks through it. Tests `test/cut*.test.ts`. Open: cross-sections are computed on the main thread; skinned meshes are cut in their rest pose.
- 2026-12-30: COLLADA: `source/Collada` (three.js ColladaLoader; asset metadata and geographic location), `layer/Collada`, shared placement of model files in `layer/SiteModel` (also used by `IFCLayer`), example `collada` (`tools/make-sample-collada.mjs`), tests `test/collada.test.ts`. Open: KMZ/ZAE, animations, picking single parts.
- 2026-12-30: line of sight (`los/LineOfSight`, `Map#setLineOfSight`, `LineOfSightControl`, `DragLineOfSight`; in every example, own example `line-of-sight`): six depth maps around the eye (`los/Viewshed`), tint in a full-screen pass (`render/PostPass`, shared with the haze); terrain and 3D Tiles load around the eye. Range limited by `maxRange` (100 km; the control picks at most 500 m). Open: no earth curvature. Tests `test/lineOfSight.test.ts`. Open: the depth maps are redrawn on every move of the eye, one draw call per object and face (CPU bound in big scenes); cut box handles are tinted like surfaces.
- 2026-12-31: Draw, Modify, Select, Snap (`interaction/*`, shared `interaction/editing.ts`); sketches/highlights are three.js geometry (`layer/Sketch.ts`, a `Vector3DLayer` drawn on top, outside `getSceneRoot()`); Modify writes coordinates on release (no redraping while dragging); `MapBrowserEvent#originalPixel` keeps panning independent of snapping. Tests `test/interactions.test.ts`; checked in headless Chrome (WebGL 2 only).
- 2027-01-01: ArcGIS REST API: `source/ImageArcGISRest|TileArcGISRest|ArcGISFeatures`, `format/EsriJSON` (read), renderer → style and legend (`style/arcgis.ts`, `style/Icon.ts`), `control/Legend`; examples `examples/arcgis.ts`, tests `test/arcgis.test.ts`, `test/legendControl.test.ts`. Open: labels, CIM symbols, visual variables, scale ranges, identify.
- 2027-01-01: GeoParquet: `source/GeoParquet` (hyparquet, HTTP range requests, row groups pruned by bbox column / geospatial statistics), example `examples/geoparquet.ts` (buildings of Switzerland), tests `test/geoparquet.test.ts`. `memoryLimit` unloads the least recently requested row groups (`VectorSource#removeFeatures`). Open: page index pruning, decoding in a worker.
- 2027-01-02: GeoParquet: GeoArrow encodings (`point` … `multipolygon`, `format/GeoArrow`), row group extents from the statistics of the x / y columns; example `examples/geoparquet-geoarrow.ts` (Natural Earth). Open: Arrow IPC files and tables.
- 2027-01-02: FlatGeobuf: `source/FlatGeobuf` (HTTP range requests through the packed R-tree, chunks of 256 features, own decoder `format/FlatGeobuf`; the `flatgeobuf` package is only a dev dependency for the tests, as it would install `ol`), chunk loading and `memoryLimit` shared with GeoParquet in `source/PartialVector`, example `examples/flatgeobuf.ts` (buildings of Switzerland), tests `test/flatgeobuf.test.ts`. Open: curve geometries, attribute indexes, decoding in a worker.
- 2027-01-02: Clusters and heat maps for point sources: `source/Cluster` (wraps any vector source), `layer/Heatmap` (`HeatmapLayer`, draped), both follow the view resolution through `Layer#prepareFrame` (not the resolution of the drape tiles); examples `examples/cluster.ts`, `examples/heatmap.ts`, tests `test/clusterHeatmap.test.ts`. Open: draped point symbols are cut between terrain tiles of different detail (use `Vector3DLayer` for cluster icons).
