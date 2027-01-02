# Sources

Elevation sources are described in [Terrain](terrain.md), 3D Tiles, IFC and COLLADA models in [3D content](3d-content.md).

## Common

All sources extend `Source`.

| Option | Description |
|--------|-------------|
| `attributions` | Text, list or function, shown by the attribution control |
| `projection` | CRS of the data |
| `wrapX` | Repeat the world horizontally |
| `interpolate` | Image smoothing |

Methods: `getState()` (`'undefined' | 'loading' | 'ready' | 'error'`), `getProjection()`, `getAttributions()`, `setAttributions()`, `refresh()`.

## Tile sources

Shared options of the tile image sources:

| Option | Default | Description |
|--------|---------|-------------|
| `url` / `urls` | | Template with `{z}`, `{x}`, `{y}`, `{-y}`; ranges like `{a-c}` or `{1-4}` |
| `tileUrlFunction`, `tileLoadFunction` | | Custom URL building and loading |
| `tileGrid` | | See [tile grids](projections-and-utilities.md#tile-grids) |
| `crossOrigin`, `referrerPolicy`, `headers` | | Request settings. `headers` does not work with a custom `tileLoadFunction`. |
| `cacheSize` | `512` | Tiles kept in memory |
| `maxConcurrent` | `8` | Parallel requests |
| `timeout` | `30000` | ms |
| `retryDelay` | `60000` | ms before a failed tile is requested again |

### XYZ and OSM

```ts
new XYZ({url: 'https://host/{z}/{x}/{y}.png', maxZoom: 19, attributions: '© Provider'});
new OSM(); // tile.openstreetmap.org
```

`XYZ` also accepts `minZoom`, `maxZoom`, `maxResolution`, `tileSize` and `gutter`.

### TileWMS

```ts
const source = new TileWMS({
  url: 'https://wms.geo.admin.ch/',
  params: {LAYERS: 'ch.swisstopo.images-swissimage', VERSION: '1.3.0'},
  serverType: 'geoserver', // or 'mapserver', 'qgis', 'carmentaserver'
});
source.updateParams({TIME: '2024'});
source.getFeatureInfoUrl(coordinate, resolution, 'EPSG:3857', {INFO_FORMAT: 'application/json'});
source.getLegendUrl(resolution);
```

Options: `params` (required), `gutter`, `hidpi`, `serverType`.

### WMTS

```ts
const text = await (await fetch(capabilitiesUrl)).text();
const caps = new WMTSCapabilities().read(text)!;
const options = optionsFromCapabilities(caps, {layer: 'name', matrixSet: 'google3857'})!;
new TileLayer({source: new WMTS(options)});
```

`optionsFromCapabilities` requires `layer`; `matrixSet`, `projection`, `requestEncoding`, `style`, `format` and `crossOrigin` are optional.

To configure by hand, give `tileGrid` (a `WMTSTileGrid`), `layer`, `style` and `matrixSet`, plus `requestEncoding` (`'KVP'` or `'REST'`), `format`, `version` and `dimensions` as needed. `updateDimensions(d)` changes dimensions later.

### OGCMapTile

Map tiles from OGC API – Tiles. `url` is a tileset metadata URL or a tile template.

```ts
new OGCMapTile({url: 'https://host/collections/x/map/tiles/{tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}'});
```

Options: `url`, `context`, `mediaType`, `collections`, `tileMatrixSet` (`'WebMercatorQuad'` default, or `'WorldCRS84Quad'`).

### COG

Aerial photos and satellite images from a single [Cloud Optimized GeoTIFF](https://cogeo.org/), without a tile server. Only the header and the internal tiles of the overview that fits the view are fetched, with HTTP range requests (`206 Partial Content`). The host must allow `Range` and, when it is another origin, send CORS headers.

```ts
import {COG, TileLayer} from 'shape-pipe-viewer';

const source = new COG({url: 'https://host/scene.tif', attributions: '© Provider'});
new TileLayer({source});
await source.ready(); // optional: getProjection(), getExtent(), getTileGrid()
```

The file must be north-up. The tile grid and the CRS are read from it: WGS 84 and ETRS89 UTM zones, EPSG:3857 and EPSG:4326 work as they are, other CRS have to be registered first ([proj4](projections-and-utilities.md)). The layer reprojects to the view projection. Transparency comes from the nodata value, an internal mask or an alpha band.

| Option | Default | Description |
|--------|---------|-------------|
| `url` | | The GeoTIFF |
| `overviewUrls` | | External `.ovr` files of a GeoTIFF without overviews |
| `bands` | first three (and alpha), or `[0]` | `[grey]`, `[grey, alpha]`, `[r, g, b]` or `[r, g, b, alpha]`, e.g. false colour from a multispectral file |
| `min`, `max` | 0 / 255 for 8 bit, else GDAL statistics, else the range of the type | Sample values shown as black / full intensity. Set them for 16 bit reflectance. |
| `noDataValue` | from the file | Transparent pixels; `null` disables |
| `projection` | from the file | CRS of the data |
| `headers`, `credentials` | | Request settings |
| `allowFullFile` | `false` | Accept a server which ignores `Range` and sends the whole file |
| `cacheSize` | about 192 MiB | Decoded tiles kept in memory |
| `blockSize`, `blockCacheSize` | `65536`, `100` | Range request cache |
| `maxConcurrent`, `retryDelay` | `6`, `60000` | Tiles read in parallel; ms before a failed tile is read again |
| `pool` | shared, up to 4 workers | geotiff.js decoder pool; `null` = main thread |

Elevation from a COG is a DTM source, see [`DTMCOG`](terrain.md).

## Image sources

Options: `crossOrigin`, `referrerPolicy`, `headers`, `resolutions`, `imageLoadFunction`.

### ImageWMS

```ts
new ImageWMS({url, params: {LAYERS: 'name'}, ratio: 1});
```

Options: `url`, `params`, `serverType`, `hidpi` (default `true`), `ratio` (default `1`). Methods: `updateParams`, `setUrl`, `getFeatureInfoUrl`, `getLegendUrl`.

### OGCMap

Single images from OGC API – Maps. `/map` is appended to `url`.

```ts
new OGCMap({url: 'https://host/collections/x', params: {f: 'png'}});
```

Options: `url`, `context` (values for `{name}` in the URL), `params`, `transparent` (default `true`), `crsUri`, `hidpi`, `ratio`.

## Vector sources

### VectorSource

```ts
new VectorSource({features});
new VectorSource({url: 'data.geojson', format: new GeoJSON()});
new VectorSource({
  strategy: bbox, // from 'shape-pipe-viewer/loadingstrategy'
  loader(extent, resolution, projection) {
    return fetchFeatures(extent); // resolves with Feature[]
  },
});
```

| Option | Default | Description |
|--------|---------|-------------|
| `features` | | Initial features |
| `url`, `format` | | Load and parse. `url` may be a function of extent, resolution, projection. |
| `loader` | | Custom loading |
| `strategy` | `all` | `all`, `bbox` or `tile(tileGrid)` |
| `headers` | | Request headers |
| `retryDelay` | `30000` | ms before a failed extent is requested again |

| Method | Description |
|--------|-------------|
| `addFeature(s)`, `removeFeature(s)`, `clear` | Edit |
| `getFeatures`, `getFeatureById`, `hasFeature`, `isEmpty` | Read |
| `getFeaturesInExtent(extent)` | Features whose bounding box intersects |
| `forEachFeature`, `forEachFeatureInExtent`, `forEachFeatureIntersectingExtent` | Iterate |
| `getExtent()` | Extent of all features |
| `refresh()` | Forget and reload |

Events: `addfeature`, `changefeature`, `removefeature`, `clear`, `featuresloadstart`, `featuresloadend`, `featuresloaderror`.

### Cluster

`Cluster` groups the points of **any other vector source** (`VectorSource`, WFS, OGC API Features, GeoParquet, FlatGeobuf,
ArcGIS features, …) which are close to each other on screen. Wrap a source to cluster it, use it directly to not.

```ts
const points = new VectorSource({url: 'points.geojson', format: new GeoJSON()});
const clusters = new Cluster({source: points, distance: 45, minDistance: 20});
new Vector3DLayer({
  source: clusters,
  altitudeMode: 'clampToGround',
  style: (feature) => {
    const count = feature.get('features').length;
    return new Style({
      image: new FontIcon({glyph: String(count), font: 'sans-serif', color: '#fff', background: new Fill({color: '#2563eb'})}),
    });
  },
});
```

- Every feature of a `Cluster` is a point with the clustered features in `feature.get('features')`, also a cluster of one.
- Options: `source`, `distance` (px, default 20), `minDistance` (px, default 0), `geometryFunction`, `createCluster`.
  Only `Point` geometries are clustered; `geometryFunction` returns the point of other features (or `null` to skip them).
- Methods: `getSource`/`setSource`, `getDistance`/`setDistance`, `getMinDistance`/`setMinDistance`, `setResolution`.
- On a map the clusters follow the zoom of the view in half zoom steps. Without a map they follow the resolution of
  `loadFeatures`.
- A `VectorLayer` drapes the clusters on the terrain. In a tilted 3D view its symbols can be cut where terrain tiles of
  different detail meet, so prefer a `Vector3DLayer` there; in a [2D map](map-and-view.md#2d-mode) draping is fine.

Example: [`examples/cluster.ts`](../examples/cluster.ts). For a density surface see [`HeatmapLayer`](layers.md#heatmaplayer).

### WFS

```ts
new WFS({
  url: 'https://host/geoserver/wfs',
  typeName: 'ns:layer',
  version: '2.0.0',
  pageSize: 1000,
});
```

| Option | Default | Description |
|--------|---------|-------------|
| `typeName` / `typeNames` | | Comma separated for several |
| `version` | `'1.1.0'` | or `'2.0.0'`, `'1.0.0'` |
| `srsName` | map projection | |
| `outputFormat` | `'application/json'` | GeoJSON, or GML: `'application/gml+xml; version=3.2'`, `'text/xml; subtype=gml/3.1.1'` |
| `format` | from `outputFormat` | `GeoJSON` or [`GML`](vector-data.md#gml) with options (e.g. `axisOrder`) |
| `strategy` | `bbox` | |
| `maxFeatures` / `count` | | Limit per request |
| `pageSize`, `maxPages` | `maxPages` 20 | Paging with `startIndex` |
| `cql_filter`, `geometryName` | `geometryName` `'geometry'` | Filter, combined with the extent |
| `params` | | Extra request parameters |

### OGCApiFeatures

```ts
new OGCApiFeatures({url: 'https://host/collections/buildings', limit: 500, maxPages: 4});
```

Options: `url`, `limit`, `maxPages` (default 10), `strategy` (default `bbox`), `crs`, `bboxCrs`, `datetime`, `filter`, `filterLang`, `params`.

### GeoParquet

A [GeoParquet](https://geoparquet.org/) file read partially with HTTP range requests, without a server in between: the
footer once, then only the row groups whose bounding box meets the requested extent (parsed by
[hyparquet](https://github.com/hyparam/hyparquet)). The geometries can be WKB or have a
[GeoArrow encoding](#geoparquet-geometry-encodings).

```ts
const source = new GeoParquet({
  url: 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/geoparquet/by_country/country_iso=CHE/CHE.parquet',
  columns: ['bf_source', 'area_in_meters'],
  // nothing is requested for coarse, far away terrain tiles
  strategy: (extent) => (extent[2] - extent[0] <= 4100 ? [extent] : []),
});
new VectorLayer({source});
```

| Option | Default | Description |
|--------|---------|-------------|
| `url` | | The file; the server has to answer range requests and allow CORS |
| `file` | | Instead of `url`: an `ArrayBuffer`, or `asyncBufferFromBlob(file)` of hyparquet |
| `columns` | all but the bounding box | Columns loaded as feature properties |
| `idColumn` | row number | Column used as feature id |
| `dataProjection` | from the file | Any CRS registered with `registerProj4` |
| `maxRowGroups` | `16` | Row groups requested per load, nearest to the centre first |
| `strategy` | `bbox` | |
| `progressive` | `true` | Show each row group as soon as it has arrived; `false`: the layer waits for all of the extent |
| `memoryLimit` | `256` | MiB of features kept, see [below](#geoparquet-memory-limit); `Infinity`: nothing is unloaded |
| `compressors` | by the codecs of the file | Snappy is built in, ZSTD, GZIP, Brotli and LZ4 come from `hyparquet-compressors` |
| `headers` | | Request headers |

`getMetadata()` resolves with `rowCount`, `rowGroups` (rows and extent), `geometryColumn`, `dataProjection`, `extent`
and the `parquet` footer. `getMemoryUsage()` returns the estimated MiB of the loaded features.

The footer is requested by the first load. Call `getMetadata()` right after creating the source to read it earlier, for
instance while the terrain is still loading. With `progressive`, the layers below are not held back by the download, but
the map may report the end of rendering while row groups are still on their way (`featuresloadend` tells when they are
there).

How much is downloaded depends on the file. Partial reads need spatially sorted rows, row groups of some thousand rows and
a bounding box column (GeoParquet 1.1 `covering`, or `bbox.xmin` …), the geospatial statistics of Parquet or geometries in a
GeoArrow encoding. A row group
is read as a whole and all its features are added; limit the extents with `strategy` (or the layer with `minZoom`) for large
files.

#### GeoParquet geometry encodings

The `encoding` of the geometry column in the metadata of the file says how the geometries are stored:

| `encoding` | Column |
|------------|--------|
| `WKB` (default) | One binary value per geometry |
| `point`, `linestring`, `polygon`, `multipoint`, `multilinestring`, `multipolygon` | GeoArrow (GeoParquet 1.1): a position is a struct `{x, y}`, with `z` and `m` if present, in nested lists |

A GeoArrow column holds one geometry type only. Its `x` and `y` are ordinary Parquet columns, so their statistics give
the extent of each row group, without a bounding box column. Decoding creates the same features as for WKB. Example:
[`examples/geoparquet-geoarrow.ts`](../examples/geoparquet-geoarrow.ts).

#### GeoParquet memory limit

The memory of the features is estimated from their number, vertices and attributes: about 1.2 kB per feature, 72 bytes
per vertex and 24 bytes or more per attribute. A building footprint with two attributes takes 1.75 kB, so the default of
256 MiB holds about 150 000 of them.

Above `memoryLimit`, whole row groups are unloaded, those requested the longest time ago first, until the features fit:

* **What is shown stays.** Layers ask for everything they show again after new data has arrived. Only row groups which
  were not asked for since then are candidates.
* **After the requests have calmed down** (2 s without one, nothing loading). While they keep coming, as in a long flight,
  only row groups not asked for in 30 s are unloaded.
* **No back and forth.** A row group which had to be loaded again within 60 s of being unloaded gets the 30 s grace too.

An unloaded row group is downloaded again when it is requested.

### GeoParquet limitations

Of the memory limit:

* It is a **target, not a ceiling**. If what is requested needs more, it is all kept and a warning is logged once. The
  limit is also exceeded while data arrives and for the seconds before unloading. Reduce the need with `strategy`,
  `columns` or the layer's `minZoom`.
* It is an **estimate** and covers the features only: not the footer of the file (some MB for hundreds of row groups),
  buffers while a row group is read and decoded, drape textures, or the 3D geometry of a `Vector3DLayer`.
* Unloading happens only when **new data arrives** over the limit. Moving on to data which is already loaded, or hiding
  the layer, frees nothing; `refresh()` does.
* Which row groups are shown is **inferred from the requests**. A row group still in view can be unloaded when a redraw is
  slow or right after a jump; its features disappear briefly and are downloaded a second time.
* Unloaded features are **gone**: `removefeature` is dispatched, `Select` drops them from the selection, changes made to
  them are lost, and a reload creates new objects. Keep ids (`idColumn`), not references. Do not use this source for
  editing without `memoryLimit: Infinity`.
* Nothing can be unloaded with the `all` strategy, and row groups without a bounding box always count as needed.
* Features you add yourself with `addFeature` are neither counted nor unloaded.

Of the source in general:

* Partial reads depend on the layout of the file (above). Without spatial statistics every row group is downloaded,
  whatever `maxRowGroups` says.
* A row group is the smallest unit which is read; the page index of Parquet is not used. Files with very large row groups
  download and decode much more than is shown.
* Decoding runs on the main thread, so large row groups can make the map stutter while they arrive.
* Geometries are WKB or GeoArrow inside Parquet; Arrow IPC / Feather files and Arrow tables are not read.
* A CRS other than longitude / latitude or Web Mercator has to be registered with `registerProj4`.
* The file is assumed not to change while it is used; `refresh()` reads it again.

### FlatGeobuf

A [FlatGeobuf](https://flatgeobuf.org/) file read partially with HTTP range requests, without a server in between: the
header once, then the nodes of its spatial index (a packed Hilbert R-tree) which meet the requested extent, then only the
features below them.

```ts
const source = new FlatGeobuf({
  url: 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/flatgeobuf/by_country/country_iso=CHE/CHE.fgb',
  columns: ['bf_source', 'area_in_meters'],
  // nothing is requested for coarse, far away terrain tiles
  strategy: (extent) => (extent[2] - extent[0] <= 4100 ? [extent] : []),
});
new VectorLayer({source});
```

| Option | Default | Description |
|--------|---------|-------------|
| `url` | | The file; the server has to answer range requests and allow CORS |
| `file` | | Instead of `url`: an `ArrayBuffer`, a `Blob` / `File`, or an object with `slice(start, end)` |
| `columns` | all | Attributes kept as feature properties. It saves memory, not bytes: features are stored whole |
| `idColumn` | number of the feature in the file | Attribute used as feature id |
| `dataProjection` | from the file | Any CRS registered with `registerProj4` |
| `maxFeatures` | `50000` | Features requested per load, nearest to the centre first (counted in whole chunks) |
| `chunkSize` | `256` | Features requested and unloaded together, rounded down to a level of the index |
| `strategy` | `bbox` | |
| `progressive` | `true` | Show each chunk as soon as it has arrived; `false`: the layer waits for all of the extent |
| `memoryLimit` | `256` | MiB of features kept, as for [GeoParquet](#geoparquet-memory-limit); `Infinity`: nothing is unloaded |
| `headers` | | Request headers |

`getMetadata()` resolves with `featureCount`, `geometryType`, `dataProjection`, `extent`, `indexed` and the `header`
(columns, CRS, title …). `getMemoryUsage()` returns the estimated MiB of the loaded features. Call `getMetadata()` right
after creating the source to read the header earlier than with the first load.

The features are loaded in chunks: the 256 neighbours below one node of the index, so a load also brings some features
outside of the extent. Chunks which were read before are not requested again, and the upper levels of the index are
cached. The example [`examples/flatgeobuf.ts`](../examples/flatgeobuf.ts) shows all buildings of Switzerland: of a file of
704 MB, a view of some blocks of Bern takes about half a megabyte.

Limitations:

* A file **without a spatial index** is downloaded and decoded as a whole (`ogr2ogr` writes the index by default).
* Geometry types without a GeoJSON equivalent (curves, surfaces, TIN) are skipped; `m` values are kept as a fourth
  ordinate.
* Decoding runs on the main thread.
* The [limitations of the memory limit](#geoparquet-limitations) apply, with chunks instead of row groups.
* The file is assumed not to change while it is used; `refresh()` reads it again.

## ArcGIS REST API

Map, image and feature services of ArcGIS Server and ArcGIS Online. The sources of map services follow OpenLayers (`ImageArcGISRest`, `TileArcGISRest`); all three read the legend graphics from the service metadata (`getLegend()`), which the [`Legend` control](interactions-and-controls.md#controls) shows. Examples: [`examples/arcgis.ts`](../examples/arcgis.ts).

```ts
import {ArcGISFeatures, ImageArcGISRest, ImageLayer, Legend, TileArcGISRest, TileLayer, VectorLayer} from 'shape-pipe-viewer';

const MAP = 'https://host/arcgis/rest/services/name/MapServer';

// map service: one image per request, or tiles
new ImageLayer({source: new ImageArcGISRest({url: MAP, params: {LAYERS: 'show:0,2'}})});
new TileLayer({source: new TileArcGISRest({url: MAP})});
new TileLayer({source: new TileArcGISRest({url: MAP, cached: true, maxZoom: 16})}); // prerendered tiles

// feature service (or a queryable layer of a map service), drawn with the symbology of the service
const source = new ArcGISFeatures({url: 'https://host/arcgis/rest/services/name/FeatureServer/0'});
new VectorLayer({source, style: source.getStyleFunction()});

map.addControl(new Legend());
```

A secured service takes a token in `params: {token}`, which is sent with every request. The services have to allow CORS when they are another origin. Errors which a service reports are thrown as `ArcGISError` (`code`, `details`).

### ImageArcGISRest and TileArcGISRest

`url` is a `.../MapServer` or `.../ImageServer`. `params` are parameters of the [export](https://developers.arcgis.com/rest/services-reference/enterprise/export-map/) request: `LAYERS` (`show:`, `hide:`, `include:`, `exclude:` and layer ids), `layerDefs`, `time`, `FORMAT` (default `PNG32`), `TRANSPARENT` (default `true`), `token`. `updateParams(params)` changes them.

| Option | Default | Description |
|--------|---------|-------------|
| `hidpi` | `true` | More pixels and a higher `DPI` on high density screens |
| `ratio` | `1` | `ImageArcGISRest`: requested extent relative to the drawn one |
| `cached` | `false` | `TileArcGISRest`: load `tile/{z}/{y}/{x}` of a cached service; `LAYERS` has no effect on these tiles |
| `maxZoom` | `19` | Deepest level of the cache |

`cached` expects the Web Mercator tiling scheme of ArcGIS Online. Give `projection` and `tileGrid` for another one.

### ArcGISFeatures

A vector source which [queries](https://developers.arcgis.com/rest/services-reference/enterprise/query-feature-service-layer/) a layer for the extent in view, in the projection of the map, and follows the pages of the service.

| Option | Default | Description |
|--------|---------|-------------|
| `url` | | Layer URL, ending in its number (required) |
| `where` | `'1=1'` | SQL filter |
| `outFields` | all | Attributes; the object id and the fields of the renderer are always loaded |
| `params` | | Extra query parameters, `token` |
| `strategy` | `bbox` | |
| `pageSize` | `maxRecordCount` of the service | Features per request |
| `maxPages` | `10` | Requests per extent |
| `headers`, `retryDelay` | | As for `VectorSource` |

`getMetadata()` resolves with the description of the layer; without `attributions` its `copyrightText` is shown.

`getStyleFunction()` draws the renderer of the layer: `simple`, `uniqueValue` and `classBreaks`, with simple marker, line and fill symbols, picture markers and picture fills, and the transparency of the layer. Not applied: labels, text and CIM symbols, Arcade expressions, visual variables (e.g. size by value) and the scale range of the layer. Any other style can be used instead; `createArcGISStyle(drawingInfo)` builds the function from a renderer of your own.

Esri JSON alone is read by the [`EsriJSON` format](vector-data.md#esri-json).

## Vector tile sources

```ts
new VectorTileSource({url: 'https://host/{z}/{x}/{y}.pbf'});
new OGCVectorTile({url: 'https://host/tiles/WebMercatorQuad', format: new MVT()});
```

`OGCVectorTile` needs a tileset metadata URL or a tile template. swisstopo publishes its vector tiles as TileJSON and `{z}/{x}/{y}.pbf` only (no OGC API), so read them with `VectorTileSource` (`maxZoom: 14`), or through your own OGC API – Tiles metadata as the example `source-ogcapi-vector-tiles-swisstopo` does ([`examples/ogcapi-mock.ts`](../examples/ogcapi-mock.ts)).

`VectorTileSource` options: `url`/`urls`, `format` (default MVT), `minZoom`, `maxZoom`, `tileSize`, `headers`, `timeout`, `retryDelay`, `maxConcurrent`. `OGCVectorTile` takes the same options as `OGCMapTile`, plus `format`.

### Protomaps

The [Protomaps](https://protomaps.com) basemap (OpenStreetMap), or any other vector tiles, from a single [PMTiles](https://docs.protomaps.com/pmtiles/) archive: no tile server, only a host which answers HTTP range requests (and sends CORS headers when it is another origin).

```ts
import {Protomaps, VectorTileLayer} from 'shape-pipe-viewer';

new VectorTileLayer({source: new Protomaps({url: 'https://host/region.pmtiles'}), style});
```

A local file is read through a `PMTiles` instance: `new Protomaps({url: new PMTiles(new FileSource(file))})` (both from the [`pmtiles`](https://www.npmjs.com/package/pmtiles) package).

| Option | Default | Description |
|--------|---------|-------------|
| `url` | | Archive URL or `PMTiles` instance (required) |
| `format` | `MVT` | e.g. `new MVT({layers: ['water', 'roads']})` to decode some layers only |
| `tileSize` | `512` | |
| `attributions` | Protomaps, OpenStreetMap | |
| `headers`, `timeout`, `retryDelay`, `maxConcurrent` | | As for `VectorTileSource`; `headers` only with a URL |

Zoom levels and extent (`getExtent()`, once the source is `ready`) come from the archive; `getArchive()` gives access to its metadata. The archive has to contain MVT tiles.

The layer has no basemap style of its own: [`examples/protomaps-style.ts`](../examples/protomaps-style.ts) styles the [layers of the Protomaps basemap](https://docs.protomaps.com/basemaps/layers) (without labels).

Your own region is cut out of a [daily planet build](https://maps.protomaps.com/builds) with the `pmtiles` CLI (`pmtiles extract <build URL> region.pmtiles --bbox=7.78,46.63,7.95,46.73`); Protomaps asks not to use the builds in a map directly. `node tools/make-sample-protomaps.mjs` does the same for the example data (`examples/data/sample-protomaps.pmtiles`, © OpenStreetMap contributors, ODbL). The hosted Protomaps API serves `{z}/{x}/{y}` tiles instead, so use `VectorTileSource` for it (`maxZoom: 15`).
