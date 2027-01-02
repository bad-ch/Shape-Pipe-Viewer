# Terrain

## TerrainLayer

Renders a DTM (digital terrain model) source as a level-of-detail quad-tree and drapes all visible 2D layers on it. The map uses the first visible `TerrainLayer` among its layers. Without one, and while the terrain is hidden, the ground is flat at 0 m, so that the 2D layers stay visible. The view goes down with it, unless a visible 3D layer has heights of its own (3D tiles, models, absolute vectors): then it stays with that data.

```ts
const terrain = new TerrainLayer({source, maxScreenSpaceError: 4});
map.addLayer(terrain);
```

| Option | Default | Description |
|--------|---------|-------------|
| `source` | flat | DTM source |
| `gridSize` | `65` | Vertices per tile side |
| `maxScreenSpaceError` | `6` | Refine while mesh cells are larger than this many pixels |
| `drapeSize` | `256` | Texture size per tile |
| `minDrapeZoom` | `0` | Do not drape coarser levels |
| `color` | | Ground colour where no layer paints |
| `wireframe` | `false` | |
| `skirt` | `true` | Hides cracks between detail levels |
| `maxZoom` | source max zoom + 2 | Finest level |
| `prefetchLevels` | `2` | Levels requested ahead |
| `cacheSize` | `512` | Elevation tiles in memory |
| `maxConcurrentLoads` | `6` | Elevation requests in flight |
| `maxConcurrentDrapes` | | |

| Method | Description |
|--------|-------------|
| `getElevationAt([x, y])` | Height in metres from the finest loaded tile, or `undefined` |
| `intersectRay(origin, direction, map)` | `[x, y, height]` or `null` |
| `isLoading()` | |
| `setWireframe(v)`, `setColor(c)` | |
| `redrape()` | Re-compose all textures |

## Excavations

A 3D object can push the terrain away: the ground is removed where the object is, in the shape of its geometry. This works with any three.js object, whatever its outline (curved, concave, with holes, several parts).

| Mode | Removed ground | For |
|------|----------------|-----|
| `'pit'` (default) | everything above the lowest surface of the object | swimming pools, basements, foundations |
| `'tunnel'` | only between the lowest and highest surface of the object | tunnels, pipes: the ground above stays, holes appear where they break through the surface |

[`ModelLayer` and `Vector3DLayer`](3d-content.md) do this through their `excavate` option. For your own three.js objects use an `Excavation`:

```ts
import Excavation from 'shape-pipe-viewer/terrain/Excavation';

const excavation = new Excavation({object, mode: 'pit'});
map.getTerrain()!.addExcavation(excavation);
// ... later
map.getTerrain()!.removeExcavation(excavation);
```

| Option | Default | Description |
|--------|---------|-------------|
| `object` | required | Its local Y axis must stay vertical: it may be moved, turned about Y and scaled. Put tilted parts into child objects |
| `mode` | `'pit'` | |
| `walls` | `true` | Pit mode: earth walls from the object up to the ground |
| `wallColor` | brown | |
| `resolution` | `512` | Grid cells across the object, i.e. the precision of the outline |

Methods: `setMode`, `setWalls`, `update()` (call it after the geometry or a child changed), `contains(scenePosition)`.

- A child with `userData.excavate = false` does not dig, for example a diving board that reaches over the lawn.
- Moving, turning and scaling cost next to nothing. `update()` and adding an object compute its outline again, which takes some tens of milliseconds. For geometry that changes every frame, lower `resolution`.
- An object has one vertical range per grid cell. In tunnel mode, two tubes on top of each other in **one** object also remove the ground between them: give each its own excavation.
- At most 16 excavations dig at the same time.
- `getElevationAt` and `map.getElevation` still return the original ground. Picking (`map.getCoordinateFromPixel`) looks through the holes.

## Looking below the ground

```ts
map.getTerrain()!.setOpacity(0.35); // see-through
map.getTerrain()!.setOpacity(0); // or no ground at all (setVisible(false) gives a flat ground at 0 m)
```

A terrain with an opacity below 1 is drawn translucent, together with the walls of its pits, so that pipes, tunnels, foundations and other things below it show. `SelectElement` then selects through it.

To look into the ground and everything in it, [cut a box out](3d-content.md#cut-box): the soil shows on its sides.

## DTM sources

| Class | Input |
|-------|-------|
| `DTMGeoTIFFTile` | Tile pyramid of GeoTIFF files |
| `DTMCOG` | Cloud Optimized GeoTIFF read with HTTP range requests |
| `DTMGeoTIFF` | One GeoTIFF file |
| `DTMEsriAsciiGrid` | ESRI ASCII grid (`.asc`) |
| `DTMRaster` | Array in memory |
| `DTMFlat` | Constant height |
| `DTMSwissALTI3D` | swisstopo swissALTI3D (Switzerland and Liechtenstein) |

### Common options

| Option | Default | Description |
|--------|---------|-------------|
| `noDataValue` | | Used if the file declares none |
| `fillValue` | `0` | Height for voids and outside the data |
| `elevationScale` | `1` | For example `0.3048` for feet |
| `elevationOffset` | `0` | Metres, added after scaling |
| `extent` | | Data bounds in the DTM projection |
| `maxZoom` | | Finest useful zoom |
| `tileGrid`, `tileSize` | | |
| `attributions`, `projection` | | As for other sources |

### DTMGeoTIFFTile

```ts
new DTMGeoTIFFTile({url: '/dem/{z}/{x}/{y}.tif', projection: 'EPSG:3857', tileSize: 512, maxZoom: 13});
```

Options: `url` (`{z}`, `{x}`, `{y}`, `{-y}`), `urls`, `tileUrlFunction`, `minZoom` (0), `maxZoom` (18), `band` (0), `crossOrigin`, `headers`, `cacheSize` (32), `pool`, and `reuseAncestors` (default `true`: deep terrain tiles sample coarser data tiles, which saves requests).

### DTMGeoTIFF

```ts
const dtm = new DTMGeoTIFF({url: '/data/dem.tif'});
await dtm.ready(); // rejects if the file is unusable
const range = await dtm.getMinMax(); // from GDAL statistics, else null
```

Input is one of `url`, `blob`, `arrayBuffer` or `geotiff` (a geotiff.js instance). The image must be north-up. The CRS is read from the GeoKeys, or set with `projection`.

Options: `band`, `headers`, `credentials`, `maxRanges`, `blockSize` (64 KiB), `cacheSize` (100 blocks), `windowCacheSize` (8), `decodedCacheSize` (64 MiB), `pool` (worker pool; `null` decodes on the main thread).

### DTMCOG

```ts
new DTMCOG({url: 'https://host/dem-cog.tif'});
```

Takes the `DTMGeoTIFF` options except the other inputs, plus `overviewUrls` (external `.ovr` files) and `allowFullFile` (accept servers that ignore `Range`, default `false`). The server must allow `Range` requests, with CORS in browsers.

### DTMEsriAsciiGrid

```ts
new DTMEsriAsciiGrid({url: '/data/dem.asc', projection: 'EPSG:3857'});
```

Input is `url`, `text` or `arrayBuffer`. `projection` is optional only for longitude/latitude grids. `parseEsriAsciiGrid(text)` is also exported.

### DTMRaster

```ts
new DTMRaster({
  raster: {data: new Float32Array(width * height), width, height, extent, noData: -9999},
  projection: 'EPSG:3857',
});
```

Row 0 is the northernmost row. `extent` is the outer edge of the cell grid.

### DTMFlat

```ts
const flat = new DTMFlat({elevation: 500});
flat.setElevation(800);
```

### DTMSwissALTI3D

```ts
new DTMSwissALTI3D({resolution: 2, fallback: worldDtm});
```

[swissALTI3D](https://www.swisstopo.admin.ch/en/height-model-swissalti3d) is published as one Cloud Optimized GeoTIFF per km² (EPSG:2056). The source finds the files in the STAC catalog of data.geo.admin.ch and reads them with range requests. No proxy or projection setup is needed.

| Option | Default | Description |
|--------|---------|-------------|
| `resolution` | `2` | `2` or `0.5` m. The 0.5 m files are about 15 times larger |
| `fallback` | | DTM source used outside the data and for large (zoomed out) terrain tiles. Without it those areas are flat |
| `maxFiles` | `36` | Most files read for one terrain tile; larger tiles use `fallback` |
| `cacheSize` | `128` | Files kept open |
| `stacUrl`, `headers`, `pool` | | |

Heights are in the Swiss LN02 datum. Small steps of about a metre can show where `fallback` data with another datum takes over.

## Custom DTM source

Extend `DTMSource` and implement:

```ts
loadElevationTile(tileCoord, projection, gridSize, signal): Promise<ElevationTile | null>
```

An `ElevationTile` has `tileCoord`, `extent`, `width`, `height`, `data` (`Float32Array`, metres), `minElevation` and `maxElevation`. The protected helper `sampleRaster()` resamples a raster in any CRS onto the tile grid.
