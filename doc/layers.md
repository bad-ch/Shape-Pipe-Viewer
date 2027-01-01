# Layers

2D layers are draped on the terrain. [`Vector3DLayer`](3d-content.md#vector3dlayer), [`Tiles3DLayer`](3d-content.md#tiles3dlayer) and [`TerrainLayer`](terrain.md) build three.js objects in the scene.

| Class | Sources | Draped |
|-------|---------|--------|
| `TileLayer` | XYZ, OSM, TileWMS, WMTS, OGCMapTile, COG | yes |
| `ImageLayer` | ImageWMS, OGCMap | yes |
| `VectorLayer` | VectorSource, WFS, OGCApiFeatures, ArcGISFeatures | yes |
| `VectorTileLayer` | VectorTileSource, OGCVectorTile, Protomaps | yes |
| `LayerGroup` | (other layers) | |
| `TerrainLayer` | DTM sources | scene |
| `Vector3DLayer` | VectorSource, WFS, OGCApiFeatures, ArcGISFeatures | scene |
| `Tiles3DLayer` | OGC3DTiles | scene |

## Common options and methods

All layers extend `BaseLayer`.

| Option | Default | Description |
|--------|---------|-------------|
| `source` | | Data source |
| `visible` | `true` | |
| `opacity` | `1` | 0 to 1 |
| `zIndex` | | Drawing order |
| `extent` | | Restrict drawing |
| `minZoom` / `maxZoom` | | Visible zoom range |
| `minResolution` / `maxResolution` | | Visible resolution range |
| `className` | `'spv-layer'` | |
| `properties` | | Extra observable properties |

Each option has a matching getter and setter, for example `setVisible` / `getVisible` and `setOpacity` / `getOpacity`. Layers with a source also have `getSource()` and `setSource(source)`.

## TileLayer

```ts
new TileLayer({source: new OSM(), opacity: 0.8});
```

| Option | Default | Description |
|--------|---------|-------------|
| `maxTiles` | `64` | Tiles composed for one drape request; coarser zoom levels are used beyond |
| `useInterimTilesOnError` | | |
| `preload` | | Parsed for compatibility |

## ImageLayer

```ts
new ImageLayer({source: new ImageWMS({url, params: {LAYERS: 'name'}})});
```

## VectorLayer

```ts
const layer = new VectorLayer({source, style});
layer.setStyle(otherStyle); // undefined: default style, null: draw nothing
```

| Option | Default | Description |
|--------|---------|-------------|
| `style` | default style | `Style`, `Style[]` or `(feature, resolution) => ...` |
| `renderBuffer` | `100` | Pixels around the drawn extent, so that symbols at edges are complete |

## VectorTileLayer

```ts
new VectorTileLayer({
  source: new OGCVectorTile({url}),
  style: (feature) => styles[feature.get('layer')] ?? null,
});
```

Options: `style`, `maxTiles` (default 36), `preload`, `useInterimTilesOnError`.

## LayerGroup

```ts
const group = new LayerGroup({layers: [a, b], visible: true});
group.getLayers().push(c);
```

## Custom layers

Extend `Layer`:

- **Draped:** return `true` from `isDrapeable()` and paint in `drawTo(request)`. The request has `ctx`, `extent`, `projection`, `width`, `height`, `resolution`, `pixelRatio` and `signal`. Keep `ctx.globalAlpha` and leave the context state unchanged.
- **Scene:** return `true` from `isSceneLayer()` and implement `attachToScene(map)`, `renderScene(frameState)` and `detachFromScene(map)`. Call `frameState.requestRender()` while content is loading.

`terrain.redrape()` re-composes the draped textures when something changed that a layer cannot signal.
