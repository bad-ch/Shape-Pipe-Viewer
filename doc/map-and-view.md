# Map and View

## Map

`new Map(options?: MapOptions)`. The map owns the renderer, scene, camera and lights.

### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `target` | `HTMLElement \| string` | | Element or element id to render into |
| `view` | `View \| ViewOptions` | empty view | The camera |
| `mode` | `'2d' \| '3d'` | `'3d'` | `'2d'`: seen only from the top, see [2D mode](#2d-mode) |
| `layers` | `BaseLayer[] \| Collection \| LayerGroup` | `[]` | Layers, bottom first |
| `controls` | `Control[] \| Collection` | zoom, compass, attribution | UI controls |
| `interactions` | `Interaction[] \| Collection` | [defaults](interactions-and-controls.md) | Navigation |
| `keyboardEventTarget` | `HTMLElement \| Document \| string` | the target | Where key events are read |
| `moveTolerance` | `number` | `1` | Pointer movement in px before a press counts as a drag |
| `pixelRatio` | `number` | `devicePixelRatio` | Render resolution |
| `terrain` | `TerrainLayer \| null` | first terrain layer, else flat | Active terrain |
| `verticalScale` | `number \| 'auto'` | `'auto'` | Projection units per metre of height. `'auto'` compensates the Mercator scale. |
| `exaggeration` | `number` | `1` | Vertical exaggeration |
| `lights` | `Light[] \| Collection \| false` | ambient + directional | `false` for no lights |
| `background` | color | `0xcfe3f5` | Sky colour |
| `haze` | `HazeOptions \| null` | `null` | Distance blur and fog, see [3D content](3d-content.md#haze) |
| `antialias` | `boolean` | `true` | |
| `shadows` | `boolean` | `false` | Enables shadow mapping |
| `rendererOptions` | `WebGPURendererParameters` (`three/webgpu`) | | Passed to `THREE.WebGPURenderer`; `{forceWebGL: true}` uses WebGL 2 |

### 2D mode

`new Map({mode: '2d'})` is a flat map which can only be seen from the top:

```ts
const map = new Map({target: 'map', mode: '2d', layers, view: new View({center, zoom: 17})});
```

- The view cannot be tilted: dragging, `setTilt`, `animate` and `setCamera` leave it at 0 (`View#isTopDown`). Panning, zooming and rotating work as usual; `enableRotation: false` keeps north up.
- The ground is flat: terrain layers and the `terrain` option are ignored and no elevation is requested.
- There is no haze, and the level of detail is the same all over the screen.
- 2D layers look as in OpenLayers. 3D content (`Vector3DLayer`, models, 3D tiles, BIM) is seen from above, with a slight perspective.

The mode is set when the map is created; `Map#getMode` returns it. Example: `wfs-2d` (WFS 1.1.0 with GeoJSON).

### Rendering: WebGPU and WebGL

The map renders with `THREE.WebGPURenderer`: with **WebGPU** where the browser supports it, else automatically with its **WebGL 2** backend (also when `navigator.gpu` exists but offers no adapter). Both look the same; there is nothing to configure.

The renderer starts asynchronously. The first frame is drawn when it is ready; wait for it where you need the renderer itself:

```ts
const renderer = await map.whenRendererReady(); // null: no target, or neither WebGPU nor WebGL 2
map.getRendererBackend();                       // 'webgpu' | 'webgl'
ktx2Loader.detectSupport(renderer!);            // e.g. for KTX2 textures
```

To use WebGL 2 in any case: `new Map({rendererOptions: {forceWebGL: true}})` (in the examples: `?renderer=webgl`). Custom shaders have to be written in TSL, see [3D content](3d-content.md).

### Layers, controls, interactions

| Method | Description |
|--------|-------------|
| `addLayer(l)` / `removeLayer(l)` | Add or remove a layer |
| `getLayers()` | Top-level layer collection |
| `getAllLayers()` | All layers, including group members |
| `getLayerGroup()` / `setLayerGroup(g)` | Root group |
| `addControl` / `removeControl` / `getControls` | Controls |
| `addInteraction` / `removeInteraction` / `getInteractions` | Interactions |

### Target, size, rendering

| Method | Description |
|--------|-------------|
| `setTarget(t)` / `getTarget()` / `getTargetElement()` | Attach or detach |
| `getViewport()` | The created `div.spv-viewport`, or `null` |
| `getOverlayContainer()` / `getOverlayContainerStopEvent()` | Containers for your own HTML |
| `getSize()` / `setSize(size)` / `updateSize()` | Size. A `ResizeObserver` updates it automatically. |
| `getPixelRatio()` | |
| `render()` | Requests a frame |
| `renderSync()` | Renders immediately (nothing before the renderer is ready) |
| `dispose()` | Frees the DOM, renderer and scene layers |

### Pixels and coordinates

| Method | Returns |
|--------|---------|
| `getEventPixel(event)` | Pixel of a DOM event |
| `getEventCoordinate(event)` | `[x, y]` under a DOM event |
| `getCoordinateFromPixel(pixel)` | `[x, y]` on the terrain, or `null` above the horizon |
| `getCoordinateFromPixel3D(pixel)` | `[x, y, height]` or `null` |
| `getPixelFromCoordinate(c)` | Pixel, or `null` if behind the camera. Without a height in `c`, the terrain elevation is used. |
| `getElevation(c)` | Terrain height in metres, `undefined` while not loaded |

### 3D methods

| Method | Description |
|--------|-------------|
| `getScene()`, `getSceneRoot()`, `getCamera()`, `getRenderer()` | three.js objects. The renderer is a `THREE.WebGPURenderer`, `null` without a target. |
| `getRendererBackend()` | `'webgpu'`, `'webgl'` (the fallback) or `null` while the renderer starts, see [Rendering](#rendering-webgpu-and-webgl) |
| `whenRendererReady()` | Promise of the initialized renderer; `null` without a target or without any graphics support |
| `toScene(c)` / `fromScene(v)` | Convert between `[x, y, height]` and scene coordinates |
| `getOrigin()`, `getUnitScale()` | Floating origin and scene units per projection unit |
| `getVerticalScale()` / `setVerticalScale(s)` | |
| `getMode()` | `'2d'` or `'3d'`, see [2D mode](#2d-mode) |
| `getExaggeration()` / `setExaggeration(f)` | |
| `getTerrain()` / `setTerrain(t)` | |
| `getLights()`, `addLight(l)`, `removeLight(l)` | |
| `getHaze()` / `setHaze(h)` | |
| `getLastFrameState()` | State of the last rendered frame |

### Events

Listen with `map.on(type, listener)`.

| Type | When |
|------|------|
| `click`, `singleclick`, `dblclick` | `singleclick` waits 250 ms to rule out a double click |
| `pointerdown`, `pointermove`, `pointerdrag`, `pointerup`, `pointercancel` | Pointer input |
| `wheel`, `keydown`, `keypress` | Wheel and keyboard |
| `movestart`, `moveend` | The view starts or stops moving |
| `loadstart`, `loadend`, `rendercomplete` | Terrain and 3D layer loading |
| `precompose`, `postrender` | Before and after drawing a frame (`event.frameState`) |
| `originchange` | The floating origin moved |
| `change:view`, `change:target`, `change:size`, `change:layergroup` | Property changes |

Pointer events are `MapBrowserEvent` objects:

| Property | Description |
|----------|-------------|
| `coordinate` | `[x, y]` under the pointer |
| `coordinate3D` | `[x, y, height]` or `null` |
| `pixel` | Viewport pixel |
| `originalEvent` | DOM event |
| `dragging` | `true` during a drag |
| `map` | The map |

A listener that returns `false` stops the event from reaching the interactions.

## View

`new View(options?: ViewOptions)`. An orbit camera around the point `(center, centerElevation)`. `resolution` is map units per pixel at that point.

### Options

| Option | Default | Description |
|--------|---------|-------------|
| `projection` | `'EPSG:3857'` | |
| `center` | | `[x, y]` |
| `zoom` or `resolution` | | Initial scale |
| `rotation` | `0` | Map rotation, clockwise |
| `tilt` | `0` | 0 looks straight down |
| `maxTilt` | 80° (in radians) | |
| `centerElevation` | `0` | Height of the orbit point in metres |
| `autoElevation` | `true` | Keep the orbit point on the terrain |
| `fov` | `45` | Vertical field of view in degrees |
| `minZoom` / `maxZoom` | `0` / `28` | |
| `minResolution` / `maxResolution` | from the zoom limits | |
| `resolutions` | | Explicit resolution list |
| `zoomFactor` | `2` | |
| `constrainResolution` | `false` | Snap to whole zoom levels |
| `enableRotation`, `constrainRotation` | `true` | |
| `extent`, `constrainOnlyCenter` | | Limit navigation |
| `padding` | | `[top, right, bottom, left]` |

### Getters and setters

- Position: `getCenter`/`setCenter`, `getZoom`/`setZoom`, `getResolution`/`setResolution`
- Angles: `getRotation`/`setRotation`, `getTilt`/`setTilt`, `getMaxTilt`/`setMaxTilt`, `getFov`/`setFov`
- Height: `getCenterElevation`/`setCenterElevation`, `getAutoElevation`/`setAutoElevation`
- Top view only: `isTopDown`/`setTopDown` locks the tilt at 0 (done by a [2D map](#2d-mode))
- Limits: `getMinZoom`/`setMinZoom`, `getMaxZoom`/`setMaxZoom`, `getMinResolution`, `getMaxResolution`
- Relative changes: `adjustCenter`, `adjustZoom`, `adjustResolution`, `adjustRotation`, `adjustTilt`
- Conversions: `getZoomForResolution`, `getResolutionForZoom`, `getResolutionForExtent`, `getDistanceForResolution`, `getResolutionForDistance`
- `calculateExtent(size?)`: approximate visible ground extent
- `getProjection()`

### Animation

```ts
view.animate({zoom: 14, duration: 500}, {rotation: 0, duration: 300}, (done) => {});
view.flyTo({center, zoom: 15, tilt: 1.1, duration: 3000}); // default duration 2000 ms
view.fit(extentOrGeometry, {padding: [40, 40, 40, 40], maxZoom: 16, duration: 800});
view.cancelAnimations();
```

`animate` and `flyTo` accept `center`, `zoom`, `resolution`, `rotation`, `tilt`, `centerElevation`, `duration` and `easing`.

### Camera

| Method | Description |
|--------|-------------|
| `setCamera(options)` | Place the camera by `position` plus `target`, or `position` plus `heading`/`tilt`. Also `fov`, `duration`, `easing`, `callback`. |
| `lookAt(coordinate, elevation?, {duration})` | Turn the camera without moving it |
| `setCameraPosition(position, {duration})` | Move the camera, keep the viewing direction |
| `getCameraPosition()` | `[x, y, height]` |
| `getCameraState()` | Position, target, direction vectors, distance, heading, tilt, fov |
| `getRayForPixel(pixel)` | `{origin, direction}` |
| `getGroundPointForPixel(pixel, height?)` | Point on a horizontal plane |
| `getPixelForPosition([x, y, h])` | Pixel or `null` |

```ts
view.setCamera({position: [x, y, 3000], target: [x2, y2, 800]});
```
