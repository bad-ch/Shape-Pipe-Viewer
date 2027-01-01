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
| `addFeature(s)`, `removeFeature`, `clear` | Edit |
| `getFeatures`, `getFeatureById`, `hasFeature`, `isEmpty` | Read |
| `getFeaturesInExtent(extent)` | Features whose bounding box intersects |
| `forEachFeature`, `forEachFeatureInExtent`, `forEachFeatureIntersectingExtent` | Iterate |
| `getExtent()` | Extent of all features |
| `refresh()` | Forget and reload |

Events: `addfeature`, `changefeature`, `removefeature`, `clear`, `featuresloadstart`, `featuresloadend`, `featuresloaderror`.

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
[hyparquet](https://github.com/hyparam/hyparquet)).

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
| `compressors` | by the codecs of the file | Snappy is built in, ZSTD, GZIP, Brotli and LZ4 come from `hyparquet-compressors` |
| `headers` | | Request headers |

`getMetadata()` resolves with `rowCount`, `rowGroups` (rows and extent), `geometryColumn`, `dataProjection`, `extent`
and the `parquet` footer.

How much is downloaded depends on the file. Partial reads need spatially sorted rows, row groups of some thousand rows and
a bounding box column (GeoParquet 1.1 `covering`, or `bbox.xmin` …) or the geospatial statistics of Parquet. A row group
without any of these is always loaded, whatever `maxRowGroups` says. A row group is read as a whole, all its features are
added, and they stay in memory; limit the extents with `strategy` (or the layer with `minZoom`) for large files.

Only WKB encoded geometries are supported, not the GeoArrow encodings.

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
