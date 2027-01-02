# Shape-Pipe-Viewer API documentation

Shape-Pipe-Viewer (Spv) is a 3D map framework written in TypeScript. It renders with [three.js](https://threejs.org/).

## Contents

| Page | What it covers |
|------|----------------|
| [Getting started](getting-started.md) | Installation and runnable examples |
| [Map and View](map-and-view.md) | `Map`, `View`, camera, map events |
| [Layers](layers.md) | Tile, image, vector, vector tile and group layers |
| [Sources](sources.md) | XYZ, OSM, WMS, WMTS, WFS, OGC API, GeoParquet, FlatGeobuf, ArcGIS REST, vector sources |
| [Terrain](terrain.md) | `TerrainLayer` and elevation (DTM) sources |
| [3D content](3d-content.md) | 3D vectors, IFC (BIM) and COLLADA models, 3D Tiles, lights, haze, custom three.js objects |
| [Vector data](vector-data.md) | Features, geometries, styles, formats |
| [Interactions and controls](interactions-and-controls.md) | Navigation, drawing and editing, box selection, UI controls |
| [Projections and utilities](projections-and-utilities.md) | `proj`, tile grids, `extent`, `coordinate` |
| [Core classes](core.md) | Events, observable properties, collections |

## Conventions

| Topic | Convention |
|-------|------------|
| Coordinates | `[x, y]` in the view projection (default `EPSG:3857`). Convert with `fromLonLat` / `toLonLat`. |
| Positions with height | `[x, y, height]`, height in metres |
| Extents | `[minX, minY, maxX, maxY]` |
| Sizes and pixels | `[width, height]` and `[x, y]` in CSS pixels, origin at the top left |
| Rotation, tilt, heading | Radians. `tilt = 0` looks straight down. `heading = -rotation`. |
| Field of view | Degrees in options and `setFov`, radians from `getFov()` and in camera state |
| Light azimuth and elevation | Degrees, azimuth clockwise from north |

## Importing

```sh
npm install shape-pipe-viewer
```

```ts
import {Map, View, TileLayer, OSM, fromLonLat} from 'shape-pipe-viewer';
```

Deep imports mirror the `src/` folder layout and use default exports:

```ts
import Map from 'shape-pipe-viewer/Map';
import TileLayer from 'shape-pipe-viewer/layer/Tile';
import {shiftKeyOnly} from 'shape-pipe-viewer/events/condition';
```

Inside this repository, `shape-pipe-viewer` (and the short form `spv`) is an alias for the `src/` folder, defined in [vite.config.ts](../vite.config.ts). Other projects get the built library from npm.

Some modules are not re-exported from `shape-pipe-viewer` and need a deep import: `events/condition`, `easing`, `loadingstrategy`.

## Limitations

Keep these in mind:

- There is no `Overlay` class and no `map.forEachFeatureAtPixel`. For hit tests, use `map.getCoordinateFromPixel` together with `source.getFeaturesInExtent`.
- `Style` supports `fill`, `stroke`, a circle or [symbol font](vector-data.md#symbol-font-icons-3d-specific) `image` and `zIndex`. There are no bitmap icon or text styles.
- `declutter`, `updateWhileAnimating`, `updateWhileInteracting`, `renderMode` and `useSpatialIndex` are accepted but ignored.

See [plan.md](../plan.md) for the feature matrix.
