# Interactions and controls

## Default navigation

| Input | Action |
|-------|--------|
| Drag | Pan |
| Wheel, double click, `+` / `-` | Zoom |
| Shift + drag | Zoom box |
| Right or middle drag, Alt + Shift + drag | Rotate and tilt |
| Pinch, twist | Zoom and rotate on touch |
| Arrow keys | Pan |

```ts
new Map({interactions: defaultInteractions({shiftDragZoom: false, zoomDelta: 1, zoomDuration: 200})});
```

Switches: `altShiftDragRotate`, `doubleClickZoom`, `dragPan`, `keyboard`, `mouseWheelZoom`, `pinchZoom`, `shiftDragZoom`.

## Interactions

| Class | Options (default) |
|-------|-------------------|
| `DragPan` | `condition`, `onFocusOnly`, `kinetic` (true) |
| `DragRotate` | `condition`, `speed` (0.006 rad/px), `tilt` (true), `rotate` (true) |
| `DragZoom` | `condition` (Shift), `duration` (200), `out`, `minArea`, `className` |
| `DragBox` | `condition` (Shift), `minArea` (64 px²), `className`, `onBoxEnd` |
| `MouseWheelZoom` | `duration` (250), `levelsPer100` (0.5), `constrainResolution`, `condition` |
| `DoubleClickZoom` | `duration` (250), `delta` (1) |
| `PinchZoom` | `rotate` (true) |
| `KeyboardPan` | `condition`, `duration` (100), `pixelDelta` (128) |
| `KeyboardZoom` | `condition`, `duration` (100), `delta` (1) |
| `Draw` | `type`, `source`, see [drawing and editing](#drawing-and-editing-features) |
| `Modify` | `source` or `features`, see [drawing and editing](#drawing-and-editing-features) |
| `Select` | `layers`, `condition` (single click), see [drawing and editing](#drawing-and-editing-features) |
| `Snap` | `source` or `features`, `pixelTolerance` (10) |
| `TranslateModel` | `layers`, `condition`, `verticalCondition` (Shift), `throughTerrain` (false) |
| `DragCutBox` | `box`, `tolerance` (6 px); drags the [cut box](3d-content.md#cut-box) |
| `DragLineOfSight` | `lineOfSight`; the eye on the map, drags and lifts the [line of sight](3d-content.md#line-of-sight) |

All have `setActive(bool)` and `getActive()`.

### Drawing and editing features

`Draw`, `Modify`, `Select` and `Snap` follow the OpenLayers API and work with draped `VectorLayer`s and with `Vector3DLayer`s.
None of them is a default interaction.

```ts
const select = new Select();
const modify = new Modify({features: select.getFeatures()});
const draw = new Draw({source, type: 'Polygon'});
const snap = new Snap({source}); // add it last: it has to see the events first
for (const interaction of [select, modify, snap]) map.addInteraction(interaction);
```

Use either `Draw` or `Modify`/`Select` at a time (`setActive`), else a click does both.

| Class | Options (default) | Events | Methods |
|-------|-------------------|--------|---------|
| `Draw` | `type`, `source`, `features`, `style`, `condition` (no modifier keys), `finishCondition`, `clickTolerance` (6), `snapTolerance` (12), `minPoints`, `maxPoints`, `freehand`, `freehandCondition` (Shift), `geometryFunction`, `geometryName`, `geometryLayout` (`'XY'`), `stopClick` | `drawstart`, `drawend`, `drawabort` | `finishDrawing`, `abortDrawing`, `removeLastPoint`, `appendCoordinates`, `getSketchFeature` |
| `Modify` | `source` or `features`, `filter`, `condition` (primary button), `deleteCondition` (Alt + single click), `insertVertexCondition`, `verticalCondition` (Shift), `pixelTolerance` (10), `heightHandle` (true), `style` | `modifystart`, `modifyend` | `removePoint`, `getActiveVertex`, `setVertexHeight`, `clearActiveVertex` |
| `Select` | `condition` (single click), `addCondition`, `removeCondition`, `toggleCondition` (Shift), `layers`, `filter`, `multi`, `features`, `style`, `hitTolerance` (0) | `select` | `getFeatures`, `getLayer`, `setHitTolerance` |
| `Snap` | `source`, `features`, `filter`, `vertex` (true), `edge` (true), `intersection` (false), `pixelTolerance` (10) | `snap`, `unsnap` | `addFeature`, `removeFeature`, `snapTo` |

* **Draw** – `type` is `Point`, `LineString`, `Polygon`, one of their `Multi…` forms or `Circle`. There is no circle geometry: `Circle` makes a polygon of 64 corners, `geometryFunction: createBox()` a rectangle, `createRegularPolygon(6)` a hexagon. Click the last vertex (or double click) to finish a line, the first one to close a polygon.
* **Modify** – drag a vertex, drag an edge to add one. Vertices shared by several features move together. Solids (polyhedra, prisms) are left alone.
* **Select** – the features keep their style; the highlight lies on top of them.

#### What differs from OpenLayers

* Sketches, handles and highlights are three.js geometry (`SketchLayer`), drawn on top of the terrain and everything else. They are styled with `style` (`createEditingStyle()` by default) as far as `Vector3DLayer` supports it: fill, stroke colour and width, circles and font icons, no line dashes.
* `Modify` writes the new coordinates to the geometry **when the pointer is released**, so that draped textures are painted once. The geometry does not change while dragging.
* Hit tests and snapping are measured on the screen, at the height the layer shows a feature. They scan all features, so very large sources are slow with `pointerMove` selection.

#### Heights

On a `Vector3DLayer` with `altitudeMode` `'absolute'` or `'relativeToGround'`, `Modify` moves a vertex in the horizontal plane at its own height. The height is changed in either of two ways:

* click the vertex or point: a control appears beside it, with a grip to drag up and down and a field to type the height; a line shows its distance to the ground,
* or Shift + drag the vertex.

While such a feature is selected (`Modify` with `features: select.getFeatures()`), the parts which are underground or behind a mountain show faded, and all its vertices are marked. Other features stay hidden by the terrain. With `Modify({source})` the same applies to the feature of the clicked vertex.

 `Draw` with `geometryLayout: 'XYZ'` stores the height of the ground as Z (for `'absolute'`; keep `'XY'` for `'relativeToGround'`).

Examples: [`draw.ts`](../examples/draw.ts), [`select-modify.ts`](../examples/select-modify.ts), [`draw-3d.ts`](../examples/draw-3d.ts).

### Moving 3D models

`TranslateModel` is not a default interaction. Drag moves a [`ModelLayer`](3d-content.md#modellayer) horizontally, Shift + drag up and down. Elsewhere the map behaves as usual.

```ts
const translate = new TranslateModel();
translate.on('translateend', (e: any) => console.log(e.layer, e.position));
map.addInteraction(translate);
```

Events: `translatestart`, `translating`, `translateend`. Models hidden below the ground cannot be grabbed unless `throughTerrain` is set.

### Box selection

```ts
import {platformModifierKeyOnly} from 'shape-pipe-viewer/events/condition';

const box = new DragBox({condition: platformModifierKeyOnly});
box.on('boxend', (e: any) => {
  const extent = e.getExtent(); // ground extent or null
  if (extent) console.log(source.getFeaturesInExtent(extent));
});
map.addInteraction(box);
```

Events: `boxstart`, `boxdrag`, `boxend`, `boxcancel`. See [`examples/wfs-select.ts`](../examples/wfs-select.ts) for a complete selection tool.

### Custom interactions

```ts
const interaction = new Interaction({
  handleEvent: (e) => {
    if (e.type !== 'click') return true;
    console.log(e.coordinate);
    return false; // stop other interactions
  },
});
map.addInteraction(interaction);
```

Interactions added later receive events first. For drag sequences use `PointerInteraction` with `handleDownEvent`, `handleDragEvent`, `handleMoveEvent` and `handleUpEvent`.

### Conditions

From `shape-pipe-viewer/events/condition`: `always`, `never`, `singleClick`, `click`, `doubleClick`, `pointerMove`, `noModifierKeys`, `shiftKeyOnly`, `altKeyOnly`, `altShiftKeysOnly`, `platformModifierKeyOnly`, `primaryAction`, `mouseActionButton`, `mouseOnly`, `touchOnly`, `middleButton`, `rightButton`, `targetNotEditable`, and the combinators `all(...)` and `any(...)`.

## Controls

| Class | Description | Options |
|-------|-------------|---------|
| `Zoom` | Plus and minus buttons | `delta`, `duration`, `zoomInLabel`, `zoomOutLabel`, tip labels |
| `Rotate` | Compass, resets rotation and tilt | `duration`, `label`, `tipLabel`, `autoHide` |
| `Attribution` | Source attributions | `label` |
| `MousePosition` | Pointer coordinate | `coordinateFormat`, `projection`, `placeholder`, `showElevation` (true) |
| `Legend` | Legend graphics of the visible layers whose source has `getLegend()` (the [ArcGIS sources](sources.md#arcgis-rest-api)) | `label`, `collapsed` |
| `ScaleLine` | Scale bar | `units` (`'metric'`, `'imperial'`), `minWidth`, `maxWidth` |
| `CutBoxControl` | Cuts a box out of the map and shows cross-sections, see [cut box](3d-content.md#cut-box) | `box`, `enabled`, `tipLabel` |
| `LineOfSightControl` | An eye on the map and what it sees, see [line of sight](3d-content.md#line-of-sight) | `lineOfSight`, `enabled`, `maxRange`, `tipLabel` |

All accept `target` and `className`. Zoom, compass and attribution are added by default.

```ts
map.addControl(new ScaleLine());
map.addControl(new MousePosition({projection: 'EPSG:4326'}));
new Map({controls: defaultControls({zoom: false})});
```

### Custom control

```ts
const element = document.createElement('div');
element.className = 'spv-control';
element.style.cssText = 'top:5em;left:.5em';
element.textContent = 'Hello';
map.addControl(new Control({element, render: (e) => {}}));
```

`render` is called after each frame.
