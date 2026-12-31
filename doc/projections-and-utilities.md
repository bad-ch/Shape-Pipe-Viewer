# Projections and utilities

## Projections

`EPSG:3857` and `EPSG:4326` (with `CRS84`) are built in.

```ts
import {fromLonLat, toLonLat, transform, transformExtent, getProjection} from 'shape-pipe-viewer';

fromLonLat([8.54, 47.37]);                      // -> EPSG:3857
toLonLat([x, y]);                               // -> [lon, lat]
transform([x, y], 'EPSG:3857', 'EPSG:4326');
transformExtent(extent, 'EPSG:4326', 'EPSG:3857');
getProjection('EPSG:3857');
```

### Other CRS with proj4

```ts
import proj4 from 'proj4';
import {registerProj4} from 'shape-pipe-viewer';

proj4.defs('EPSG:2056', '+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs +type=crs');
registerProj4(proj4);
```

The `proj` namespace (`import {proj} from 'shape-pipe-viewer'`) also has `addProjection`, `addCoordinateTransforms`, `getTransform`, `equivalent`, `getPointResolution` and `getUnitsPerMeter`.

## Tile grids

```ts
createXYZ({maxZoom: 19, tileSize: 256});
createForProjection('EPSG:4326');
createForExtent(extent, 18);
new TileGrid({origin: [x, y], resolutions: [100, 50, 25], tileSize: 256});
new WMTSTileGrid({origin, resolutions, matrixIds});
```

Tile `y` grows southwards from the top-left origin. Methods include `getResolution(z)`, `getResolutions()`, `getTileCoordExtent(tileCoord)`, `getTileCoordForCoordAndZ(c, z)`, `getZForResolution(r)` and `forEachTileCoord(extent, z, fn)`.

## extent

`import {extent} from 'shape-pipe-viewer'`

`createEmpty`, `boundingExtent`, `buffer`, `clone`, `extend`, `containsCoordinate`, `containsExtent`, `containsXY`, `intersects`, `getIntersection`, `isEmpty`, `equals`, `getCenter`, `getWidth`, `getHeight`, `getSize`, `getArea`, `getCorners`, `getTopLeft`, `getTopRight`, `getBottomLeft`, `getBottomRight`, `applyTransform`.

## coordinate

`import {coordinate} from 'shape-pipe-viewer'`

`add`, `distance`, `squaredDistance`, `rotate`, `scale`, `equals`, `toStringXY`, `toStringHDMS`, `format`.

## Easing

From `shape-pipe-viewer/easing`: `easeIn`, `easeOut`, `inAndOut`, `linear`, `upAndDown`.
