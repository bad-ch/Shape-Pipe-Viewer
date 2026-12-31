# 3D content

## Vector3DLayer

Draws features as three.js geometry at their own height instead of draping them.

```ts
new Vector3DLayer({
  source,
  altitudeMode: 'absolute',
  extrude: 'height', // feature property
  style: new Style({fill: new Fill({color: 'rgba(0,140,255,0.25)'}), stroke: new Stroke({color: '#0a64c8', width: 2})}),
});
```

| Option | Default | Description |
|--------|---------|-------------|
| `altitudeMode` | `'absolute'` | `'absolute'`: Z is height above sea level. `'relativeToGround'`: Z is added to the terrain height. `'clampToGround'`: Z is ignored. |
| `extrude` | | Polygon extrusion in metres: number, property name or `(feature) => number` |
| `heightOffset` | `0` | Metres added to all heights |
| `maxSegmentLength` | `20` | Metres; lines are subdivided to follow the terrain |
| `style` | default style | Fill, stroke (width in px), circle images and [font icons](vector-data.md#symbol-font-icons-3d-specific) |
| `excavate` | `false` | `'pit'` or `'tunnel'`: the polygons push the [terrain away](terrain.md#excavations). Meant for `'absolute'` heights |
| `walls`, `wallColor` | `true`, brown | Earth walls of pits |

Methods: `getStyle`/`setStyle`, `getAltitudeMode`/`setAltitudeMode`, `getExcavate`/`setExcavate`.

## ModelLayer

A single 3D model (any three.js object, for example a loaded glTF scene), in metres with Y up and -Z north.

```ts
const pool = new ModelLayer({model: gltf.scene, position: [x, y, height]}); // excavate: 'pit'
const tube = new ModelLayer({model: tunnel, position: [x2, y2, h2], excavate: 'tunnel'});
map.addLayer(pool);
map.addLayer(tube);
map.addInteraction(new TranslateModel()); // move them with the mouse
```

| Option | Default | Description |
|--------|---------|-------------|
| `model` | | three.js object |
| `position` | required | `[x, y, height]` of the model origin, height above sea level |
| `heading` | `0` | Radians clockwise from north |
| `scale` | `1` | |
| `excavate` | `'pit'` | How the model pushes the [terrain away](terrain.md#excavations): `'pit'`, `'tunnel'` or `false` |
| `walls`, `wallColor`, `excavationResolution` | | As for `Excavation` |

Methods: `setModel`, `setPosition`, `setHeading`, `setScale`, `setExcavate` (and the getters), `getExcavation()`, `getObject()`, `update()` (after the geometry of the model changed). Like all 3D content, the model is stretched by the map's `exaggeration`.

The example [`examples/excavation.ts`](../examples/excavation.ts) (`viewer.html?id=excavation`) has pools of irregular shape, a tunnel through a hill and loads your own `.glb` files.

[`examples/tunnel-xray.ts`](../examples/tunnel-xray.ts) (`viewer.html?id=tunnel-xray`) shows the A2 Belchen tunnel under swissALTI3D as grey shapes through the terrain and draws the selected one in full (`depthTest: false` for the former, a `depthNode` in front of the terrain for the latter).

## IFCLayer (BIM)

Shows a building information model in the [IFC](https://technical.buildingsmart.org/standards/ifc/) format and lets you pick single elements. The `IFC` source parses the file with [web-ifc](https://github.com/ThatOpen/engine_web-ifc) (WebAssembly, loaded on first use).

```ts
import wasmUrl from 'web-ifc/web-ifc.wasm?url'; // Vite

const source = new IFC({url: '/model.ifc', wasmUrl});
const layer = new IFCLayer({source});
map.addLayer(layer);

const select = new SelectElement();
map.addInteraction(select);
select.on('select', (e) => {
  if (e.selected) console.log(e.selected.layer.getSource().getElementProperties(e.selected.element.id));
});

await source.ready();
map.getView().fit(layer.getBoundingExtent());
```

### IFC source options

`url` or `data` (`ArrayBuffer` / `Uint8Array`, for example a dropped file), `wasmUrl` (required with a bundler), `headers`, `fetchOptions`, `circleSegments` (`12`), `attributions`.

| Method | Returns |
|--------|---------|
| `ready()`, `getError()` | |
| `getElements()`, `getElement(id)` | Elements and rooms (`IfcSpace`) with geometry: `id`, `type`, `name`, `globalId`, `storey`, `parts` |
| `getStoreys()` | Storeys with elements, bottom up: `id`, `name`, `elevation` (m), `count` |
| `getElementTypes()` | IFC classes with their number |
| `getElementProperties(id)` | Attributes, location (project to storey), type object, materials, classifications, systems and zones, property and quantity sets (own and from the type) with units |
| `getSite()`, `getHeading()` | Georeference from `IfcSite` and true north |

### Layer options

| Option | Default | Description |
|--------|---------|-------------|
| `position` | see below | `[x, y]` or `[x, y, height]` |
| `anchor` | `'auto'` | What goes to `position`: `'origin'` of the file or `'center'` of the model. `'auto'` takes the origin unless the model is more than 10 km from it |
| `heading` | from true north | Radians clockwise from north |
| `scale` | `1` | |
| `hiddenTypes` | `['IfcSpace']` | IFC classes not shown; rooms are hidden by default |
| `highlightColor` | blue | Colour of the selected element |
| `excavate` | `false` | `'pit'` or `'tunnel'`, as for `ModelLayer`. Hidden elements, rooms, footings and piles do not dig |
| `excavateFilter` | | `(element) => boolean`: elements for which it is false stay buried, for example utilities and soil layers |

Without `position` the model is placed by the latitude and longitude of its `IfcSite`, else at the view centre. Without a height it stands on the terrain.

Methods: `getSelected`/`setSelected(id)`, `getSelection`/`setSelection(ids)` (several elements), `setElementsVisible(ids, visible)`, `getHiddenElements`, `setTypeVisible(type, visible)`, `isTypeVisible`, `getHiddenTypes`, `setStoreyVisible(id, visible)`, `isStoreyVisible`, `getHiddenStoreys` (id `0`: elements outside of storeys), `isElementVisible`, `getElementAtPixel(pixel)`, `getBoundingExtent()`, and those of `ModelLayer` (`setPosition`, `setHeading`, `setScale`). `setOpacity` gives an X-ray view and `TranslateModel` moves the building.

`SelectElement` options: `layers`, `condition` (single click), `multiple`, `throughTerrain`. Methods: `getSelected()`, `getSelection()`, `setMultiple(on)`, `isMultiple()`, `clear()`. With `multiple` a click adds or removes an element and a double click does not zoom.

To let elements disappear and bring them back:

```ts
select.setMultiple(true); // the user clicks the elements
layer.setElementsVisible(select.getSelection().map((s) => s.element.id), false);
layer.setElementsVisible(layer.getHiddenElements(), true); // reset
```

Elements below the ground cannot be clicked through solid terrain. Make the terrain [see-through](terrain.md#looking-below-the-ground) or hide it to see and select them.

### Large models

The parts are merged into one mesh per class, storey and colour, so the number of draw calls stays small: the campus example has 7 879 elements in about 420 draw calls.

### Not supported

- Openings are not shown.
- `IfcMapConversion` (projected coordinates) is not read; pass `position` for such files.
- The file is parsed on the main thread, so the page hangs while a large model loads (about 2 s for the campus).

The examples in [`examples/ifc.ts`](../examples/ifc.ts) show a sample house (`viewer.html?id=ifc`) and a campus with an office tower on four basement floors, a workshop hall and buried utilities, a service tunnel, boreholes and geothermal probes (`viewer.html?id=ifc-campus`), with a floor picker and a ground setting (solid, see-through, hidden). Both open your own `.ifc` files. The models are generated by `tools/make-sample-ifc.mjs` and `tools/make-campus-ifc.mjs`.

## ColladaLayer

Shows a model in the [COLLADA](https://www.khronos.org/collada/) format (`.dae`, 1.4 and 1.5), as written by Blender, SketchUp and many CAD tools. The `Collada` source reads the file with the three.js `ColladaLoader` (loaded on first use).

```ts
const source = new Collada({url: '/model.dae'});
const layer = new ColladaLayer({source});
map.addLayer(layer);

await source.ready();
map.getView().fit(layer.getBoundingExtent());
```

The model is placed by the `<geographic_location>` of the file's `<asset>`, else at the view centre; `position` overrides it. An `absolute` altitude of the file is the height above sea level, a `relativeToGround` one is added to the terrain. Without either the model stands on the terrain. Unit and up axis of the file are applied. COLLADA does not say where north is: +Y of a Z-up file (-Z of a Y-up file) points north, turn the model with `heading`.

### Collada source options

`url` or `data` (`string`, `ArrayBuffer` or `Uint8Array`, for example a dropped file), `resourcePath` (base URL of the textures, ending with `/`; default: the folder of `url`), `headers`, `fetchOptions`, `attributions`.

| Method | Returns |
|--------|---------|
| `ready()`, `getError()` | |
| `getScene()` | The model as three.js object in metres, Y up |
| `getAsset()` | `title`, `author`, `authoringTool`, `created`, `unit` (metres), `upAxis` |
| `getSite()` | `latitude`, `longitude`, `altitude`, `altitudeMode`, or `null` |

### Layer options

`position`, `anchor`, `heading` (default `0`), `scale` and `excavate` (default `false`) as for [`IFCLayer`](#ifclayer-bim). Methods: `getBoundingExtent()`, `isLoading()` and those of `ModelLayer`. `setOpacity` gives an X-ray view, `TranslateModel` moves the model and the [cut box](#cut-box) cuts it open.

### Not supported

- Cameras and lights of the file are left out; the [lights](#lights) of the map apply.
- Animations are read but not played.
- Compressed archives (`.kmz`, `.zae`): unpack the `.dae` file and its textures first.
- Textures are loaded without the `headers` of the source, and relative ones are not found when the file is given as `data` without `resourcePath`.
- Single parts cannot be selected.

The example [`examples/collada.ts`](../examples/collada.ts) (`viewer.html?id=collada`) shows a lookout tower with a hut and opens your own `.dae` files. The model is generated by `tools/make-sample-collada.mjs`.

## Tiles3DLayer

Shows [OGC 3D Tiles](https://www.ogc.org/standards/3dtiles/), rendered by [3d-tiles-renderer](https://github.com/NASA-AMMOS/3DTilesRendererJS).

```ts
const source = new OGC3DTiles({url: 'https://host/tileset.json'});
const layer = new Tiles3DLayer({source, maxScreenSpaceError: 8});
map.addLayer(layer);

await source.ready();
const extent = layer.getBoundingExtent();
if (extent) map.getView().fit(extent);
```

For a tileset in local metres (not earth-centred coordinates), say where it goes:

```ts
new Tiles3DLayer({
  source,
  placement: {coordinate: [x, y, 0], scale: 1, rotation: 0},
  clampToTerrain: true,
});
```

### OGC3DTiles options

`url` (required), `headers`, `credentials`, `queryParameters` (for example an API key), `fetchOptions`, `attributions`.

Methods: `ready()`, `getError()`, `getTileset()`, `getRoot()`, `getRootBounds()`, `refresh()`.

### Layer options

| Option | Default | Description |
|--------|---------|-------------|
| `maxScreenSpaceError` | `16` | Lower gives more detail |
| `pointSize` | `2` | Point cloud size |
| `pointAttenuation` | | Size in scene units instead of pixels |
| `dracoDecoderPath` | Google CDN | |
| `ktx2Loader` | | Enables KTX2 textures |
| `heightOffset` | `0` | Metres |
| `clampToTerrain` | `false` | Add terrain height at the anchor |
| `placement` | | For local tilesets |
| `anchor` | `'auto'` | `'auto'`, `'tileset'` or `'view'` |
| `reanchorDistance` | `2000` | Metres, for `'view'` |
| `cacheSize`, `cacheBytes`, `maxConcurrentLoads` | library defaults | |
| `lightingOverride` | | `'unlit'` ignores lights |
| `plugins` | `[]` | 3d-tiles-renderer plugins |

Methods: `getStatistics()`, `isLoading()`, `getBoundingExtent()`, `getTilesRenderer()`, `setMaxScreenSpaceError`, `setHeightOffset`, `setClampToTerrain`, `setPlacement`, `setPointSize`.

## Cut box

Cuts a box out of everything the map draws in 3D (terrain with the maps draped on it, 3D Tiles, models, BIM and 3D vectors) and draws the cross-sections on the faces of the box.

```ts
import CutBoxControl from 'shape-pipe-viewer/control/CutBox';

map.addControl(new CutBoxControl()); // a button next to the zoom buttons
```

The button switches the box on: a third of the view wide, reaching into the ground, with its far sides through the middle of the view, so that what is there is cut open towards the camera. Drag the knobs on its faces to resize it (the opposite face stays), the arrows to move it along its axes and the white centre to move it horizontally. The panel at the bottom sets the size in metres and turns the box, "Reset" places it anew. Clicks and drags look through what was removed; clicking the cross-section of an IFC element selects the element.

Without the control:

```ts
import CutBox from 'shape-pipe-viewer/cut/CutBox';
import DragCutBox from 'shape-pipe-viewer/interaction/DragCutBox';

const box = new CutBox({center: [x, y, height], size: [40, 30, 20]});
map.setCutBox(box);
map.addInteraction(new DragCutBox({box})); // handles to drag it
box.setSize([10, 10, 10]); // the map redraws
map.setCutBox(null);
```

| | |
|-|-|
| `CutBox` options | `center` (`[x, y, height]`: view projection, metres above sea level), `size` (`[x, y, z]` metres: east-west, north-south, up-down; at least 0.5), `heading` (radians clockwise from north) |
| `CutBox` methods | `get`/`setCenter`, `get`/`setSize`, `get`/`setHeading`, `contains(map, scenePosition)`, `intersectRay(map, ray)`; events `change:center`, `change:size`, `change:heading` |
| `CutBoxControl` | Options `box`, `enabled` (false), `tipLabel`, `className`, `target`; methods `getBox()`, `isEnabled()`, `setEnabled(on)`, `reset()` |
| `DragCutBox` | Options `box` (required), `tolerance` (pixels, 6; touch 16) |

### Cross-sections

- Objects are filled in the colour of their surface, somewhat darker (textured ones in a neutral grey), the ground in hatched brown without the pits and tunnels of [excavations](terrain.md#excavations).
- A mesh is filled solid by solid: its `userData.solids` ranges, the objects of a 3D Tiles batch (`_batchid`), its material groups, or else all of it. Surfaces that are open underneath, such as buildings without floors, are closed at the bottom; shapes open at the top, such as a basin, stay hollow. A mesh that is not watertight may be left unfilled in places.
- Set `userData.cut = false` on objects of your own which shall not be filled, such as flat markers.
- Lines and points are clipped but have no cross-section; neither have `BatchedMesh` and `InstancedBufferGeometry` objects.
- The cross-sections are computed again when the box, the objects or the drawn terrain change. With very many objects they follow a drag a little behind.

## Line of sight

Tints what can be seen from an eye on the map, on everything the map draws: the terrain (DTM) with the maps draped on it, 3D Tiles, models, BIM, COLLADA, 3D vectors, excavations and cut boxes. See the [`line-of-sight` example](../examples/line-of-sight.ts); every other example has the button, too.

```ts
import LineOfSightControl from 'shape-pipe-viewer/control/LineOfSight';

map.addControl(new LineOfSightControl()); // a button next to the zoom buttons
```

The button puts an eye 1.7 m above what is in the middle of the view. Drag the eye (or its foot) to move it over the ground, roofs and floors; drag the arrows next to it, or Shift+drag the eye, to change its height. The panel sets height, range, and colour and opacity of what is seen and of what is not (opacity 0: not tinted).

Without the control:

```ts
import LineOfSight from 'shape-pipe-viewer/los/LineOfSight';
import DragLineOfSight from 'shape-pipe-viewer/interaction/DragLineOfSight';

const eye = new LineOfSight({position: [x, y], height: 2, range: 300, color: 'rgba(0, 200, 255, 0.5)', hiddenColor: 'rgba(255, 0, 0, 0.3)'});
map.setLineOfSight(eye);
map.addInteraction(new DragLineOfSight({lineOfSight: eye})); // the eye on the map, to drag it
eye.setHeight(10); // the map redraws
map.setLineOfSight(null);
```

| | |
|-|-|
| `LineOfSight` options | `position` (`[x, y]`, required), `height` (metres above what it stands on, 1.7), `base` (elevation of the surface it stands on, such as a roof; default: the ground), `range` (metres, 500), `maxRange` (100000), `color`, `hiddenColor` (none), `resolution` (1024) |
| `LineOfSight` methods | `get`/`setPosition(position, base)`, `getBase`, `get`/`setHeight`, `get`/`setRange`, `getMaxRange`, `get`/`setColor`, `get`/`setHiddenColor`, `getEyePosition(map)`; events `change:position`, `change:height`, `change:base`, `change:range`, `change:color`, `change:hiddenColor` |
| `LineOfSightControl` | Options `lineOfSight`, `enabled` (false), `maxRange` (100000), `tipLabel`, `className`, `target`; methods `getLineOfSight()`, `isEnabled()`, `setEnabled(on)`, `reset()` |
| `DragLineOfSight` | Options `lineOfSight` (required) |

### Range and speed

Everything within the range is loaded for the eye and, while the eye moves, drawn six more times per frame. Measured on textured buildings in central Tokyo (1920 × 1080, laptop with integrated AMD graphics, 9 ms per frame without the analysis):

| Range | View unchanged | While dragging the eye | Additional data |
|-|-|-|-|
| 500 m | 10 ms | 19 ms | none |
| 2 km | 21 ms | 46 ms | 95 MB |

So the control picks at most 500 m from the zoom; longer ranges are typed into the panel, up to `maxRange` (100 km unless given otherwise). With dense 3D data, expect dragging to get sluggish from about 2 km on.

### What blocks the view

- Opaque surfaces, also those of dimmed layers. Glass and other see-through materials, lines, icons and hidden layers do not; neither do objects with `userData.lineOfSight = false`.
- The analysis uses what is loaded and drawn. Terrain and 3D Tiles within the range are loaded for the eye too, also behind the camera, at a coarser level of detail than for the view.
- Far away the depth maps of the eye are coarse (one of their pixels is about 2 m across at 1 km, 20 m at 10 km, 200 m at 100 km): borders get ragged, and thin things can be missed. Point clouds count as their squares, so results there are approximate.
- The earth is flat, as the map draws it. Its curvature (about 8 m at 10 km, 800 m at 100 km) would hide more of the distance than the analysis shows.

## Lights

The default is an `AmbientLight` and a `DirectionalLight` from the south-west. Passing `lights` to the map replaces both.

| Class | Own options |
|-------|-------------|
| `AmbientLight` | |
| `DirectionalLight` | `azimuth` (225), `elevation` (45), `castShadow`, `shadowMapSize` (2048) |
| `HemisphereLight` | `skyColor`, `groundColor` |
| `SunLight` | `date` (now), `lonLat` (view centre), `castShadow`, `shadowMapSize` |

All take `color` (white), `intensity` (1) and `visible`. An ambient intensity of about π shows full surface colour.

```ts
const sun = new SunLight({date: new Date('2026-06-21T18:00:00Z')});
map.addLight(sun);
sun.setDate(new Date());

const {azimuth, elevation} = getSunPosition(new Date(), 8.54, 47.37);
```

Shadows need `new Map({shadows: true})` and `castShadow: true` on the light.

## Haze

Everything farther than `distance` from the camera gets increasingly blurred and foggy.

```ts
map.setHaze({distance: 2000});
map.setHaze({distance: 1.3, units: 'view'});
map.setHaze(null); // off
```

| Option | Default | Description |
|--------|---------|-------------|
| `distance` | required | Sharp up to here |
| `range` | `distance` | Length of the transition |
| `units` | `'meters'` | `'view'`: multiples of the distance from the camera to the view centre, so it looks alike at every zoom |
| `blur` | `6` | CSS px at full haze; `0` for fog only |
| `density` | `0.9` | Fog share, 0 to 1 |
| `color` | map background | |

## Custom three.js objects

The renderer is `THREE.WebGPURenderer` (with WebGL 2 as fallback), so custom content has these limits:

- `ShaderMaterial`, `RawShaderMaterial` and `onBeforeCompile` do not work (nor do `3d-tiles-renderer` plugins that use them, such as `TilesFadePlugin` or `ImageOverlayPlugin`). Write shaders with node materials and TSL (`three/webgpu`, `three/tsl`).
- `THREE.Points` are one pixel wide. Use an instanced `THREE.Sprite` with `PointsNodeMaterial` for larger points (the layers do this themselves).
- For fat lines import `LineSegments2` from `three/addons/lines/webgpu/` and use `Line2NodeMaterial`.

The built-in materials such as `MeshStandardMaterial` work unchanged.

Add objects to `map.getSceneRoot()`. Scene coordinates are relative to a floating origin that moves as you navigate. Set `userData.anchor = [x, y, height]` so that the map repositions the object when that happens.

```ts
import * as THREE from 'three';

const anchor = [x, y, 2500];
const marker = new THREE.Mesh(new THREE.SphereGeometry(100), new THREE.MeshStandardMaterial({color: 'red'}));
marker.userData.anchor = anchor;
marker.position.copy(map.toScene(anchor));
map.getSceneRoot().add(marker);
map.render();
```
