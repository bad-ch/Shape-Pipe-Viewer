# Vector data

## Feature

```ts
const f = new Feature({geometry: new Point([x, y]), name: 'Summit'});
f.setId(1);
f.get('name');
```

Methods: `getGeometry`/`setGeometry`, `getId`/`setId`, `getStyle`/`setStyle`, `getGeometryName`/`setGeometryName`, `getExtent`, `clone`, plus `get`, `set` and events from [BaseObject](core.md).

## Geometries

| Class | Coordinates |
|-------|-------------|
| `Point` | `[x, y]` |
| `MultiPoint`, `LineString` | `[[x, y], …]` |
| `MultiLineString`, `Polygon` | `[[[x, y], …], …]` (polygon: first ring is the exterior) |
| `MultiPolygon` | `[[[[x, y], …], …], …]` |
| `GeometryCollection` | takes a list of geometries |

A third value is kept as Z (height), used by `Vector3DLayer`.

Methods: `getType`, `getCoordinates`, `setCoordinates`, `getExtent`, `intersectsExtent`, `clone`, `transform(from, to)`, `applyTransform(fn)`, `forEachCoordinate(fn)`. Multi geometries also offer `getPoints`, `getLineStrings` or `getPolygons`; `Polygon` has `getLinearRings`; a collection has `getGeometries`.

## Styles

```ts
const style = new Style({
  fill: new Fill({color: 'rgba(255,0,0,0.3)'}),
  stroke: new Stroke({color: '#d00', width: 2, lineDash: [8, 6]}),
  image: new CircleStyle({radius: 7, fill: new Fill({color: '#fd0'}), stroke: new Stroke({color: '#000'})}),
  zIndex: 1,
});
```

- Colors: CSS string, `[r, g, b, a]`, `CanvasGradient` or `CanvasPattern` (`Vector3DLayer` skips gradients and patterns).
- `Stroke` options: `color`, `width`, `lineCap`, `lineJoin`, `lineDash`, `lineDashOffset`, `miterLimit`.
- A layer or feature style is a `Style`, an array of styles, or a function `(feature, resolution) => Style | Style[] | null`.
- A feature's own style takes precedence over the layer style.

[`examples/vector-edit.ts`](../examples/vector-edit.ts) shows how to draw and edit features interactively.

### Symbol font icons (3D specific)

`FontIcon` takes a point symbol from a symbol font. In a [`Vector3DLayer`](3d-content.md#vector3dlayer) the icon is not
draped: it is a plane standing on its coordinate, with its own rotation and a constant size on screen.

```ts
const layer = new Vector3DLayer({
  source,
  altitudeMode: 'clampToGround',
  style: new Style({
    image: new FontIcon({
      glyph: 'local_parking', // a character or a ligature name
      font: "'Material Symbols Outlined'", // declared by your @font-face / stylesheet
      size: 36,
      color: '#fff',
      background: new Fill({color: '#1c6dd0'}),
      stroke: new Stroke({color: '#fff', width: 2}),
      rotationZ: Math.PI / 4,
      rotateWithView: true,
    }),
  }),
});
```

| Option | Default | Description |
|--------|---------|-------------|
| `glyph`, `font` | required | Text and CSS font family; `fontWeight` is optional |
| `size` | `32` | CSS px, the same at every zoom |
| `color` | `'#222'` | Glyph colour |
| `background`, `stroke` | | Disc behind the glyph and its outline; a `stroke` without `background` is a halo |
| `anchor` | `[0.5, 1]` | Point on the coordinate, fractions from the top left |
| `rotationX` | `0` | Radians; tips the top backwards, `Math.PI / 2` lays the icon flat |
| `rotationY` | `0` | Rolls the icon, clockwise seen from the front |
| `rotationZ` | `0` | Turns about the vertical, clockwise seen from above |
| `rotateWithView` | `false` | `true`: fixed to the map (`rotationZ` from north); `false`: keeps facing the viewer |
| `alignToGround` | `false` | Rotations are relative to the terrain slope; use it for icons lying flat |
| `heightOffset` | `0` | Metres above the coordinate (on the ground with `clampToGround`); exaggerated like the terrain |

With all rotations zero the icon stands upright, facing south. Being part of the scene, icons are hidden behind hills,
upright ones look flat from straight above, and flat ones need `alignToGround` so that slopes do not cut them.
A draped `VectorLayer` paints a `FontIcon` flat into the terrain texture and only applies `rotationZ`.

The example [`examples/vector-icons.ts`](../examples/vector-icons.ts) (`viewer.html?id=vector-icons`) combines such icons
with draped lines and polygons from EPSG:2056 data.

## Formats

### GeoJSON

```ts
const format = new GeoJSON();
const features = format.readFeatures(json, {featureProjection: 'EPSG:3857'});
const text = format.writeFeatures(features, {featureProjection: 'EPSG:3857', dataProjection: 'EPSG:4326'});
```

Methods: `readFeatures`, `readFeature`, `readGeometry`, `writeFeatures`, `writeFeaturesObject`, `writeFeatureObject`, `writeGeometryObject`. Options: `dataProjection`, `featureProjection`, `geometryName`, `extractGeometryName`.

### Esri JSON

The feature format of the ArcGIS REST API, read only. [`ArcGISFeatures`](sources.md#arcgisfeatures) uses it; for a file or an own request:

```ts
const features = new EsriJSON().readFeatures(queryResponse, {featureProjection: 'EPSG:3857'});
```

The projection is taken from the `spatialReference` of the data. Rings are sorted into polygons and holes by their orientation; measures (m) are dropped. The option `idField` names the attribute which becomes the feature id (default: `objectIdFieldName` of the response).

### JSON-FG

[OGC Features and Geometries JSON](https://docs.ogc.org/is/21-045r1/21-045r1.html) 1.0 extends GeoJSON: the member `place`
holds geometries in any projection (`coordRefSys`), circular arcs and solids. `JSONFG` reads plain GeoJSON too.

```ts
const source = new VectorSource({url: '/data.fg.json', format: new JSONFG()});
const text = new JSONFG().writeFeatures(features, {featureProjection: 'EPSG:3857'});
```

| `place` type | Read as (in `geom/curves`, `geom/solids`) | Which is a |
|--------------|-------------------------------------------|------------|
| GeoJSON types | the classes above | |
| `CircularString` (and circles) | `CircularString` | `LineString` |
| `CompoundCurve` | `CompoundCurve` | `LineString` |
| `CurvePolygon` | `CurvePolygon` | `Polygon` |
| `MultiCurve` | `MultiCurve` | `MultiLineString` |
| `MultiSurface` | `MultiSurface` | `MultiPolygon` |
| `Polyhedron`, `MultiPolyhedron` | `Polyhedron`, `MultiPolyhedron` | `MultiPolygon` of the faces |
| `Prism`, `MultiPrism` | `Prism`, `MultiPrism` | `GeometryCollection` |

- **Curves** are approximated by line segments (`maxArcAngle`, default 4°), so layers, hit tests and the other formats work
  with them. The definition is kept (`getControlPoints`, `getCurves`, …) and written back; `setCoordinates` drops it. Arcs
  are circles in the plane of the file's projection.
- **Solids** carry heights: show them with a `Vector3DLayer` and `altitudeMode: 'absolute'`. A cut box cuts them open.
- **Projections:** `coordRefSys` may be CRS84, an EPSG URI or safe CURIE, a reference object or a compound of these (only
  the horizontal part is used). EPSG geographic systems have the latitude first. Other than WGS 84 and Web Mercator they
  have to be registered with [proj4](projections-and-utilities.md). As with GeoJSON, pass `featureProjection`.
- **Writing:** `place` is written in `dataProjection` (default CRS84). Simple geometries in CRS84 go into `geometry`;
  everything else goes into `place` with a WGS 84 stand-in in `geometry` (curves as lines, prisms as their footprint),
  so that GeoJSON readers still show it (`fallback: false` leaves that out). Prisms and polyhedra written in a projected
  system get no vertical system in `coordRefSys`.
- `featureType` and `time` are feature properties. Measures are dropped, `featureSchema` is not read. A prism without
  `lower` starts at height 0.

The example [`examples/jsonfg.ts`](../examples/jsonfg.ts) (`viewer.html?id=format-jsonfg`) shows one feature of every
geometry type; `node tools/make-sample-jsonfg.mjs` regenerates its data.

### GML

The XML format of OGC, and what every WFS can answer with. `GML` reads GML 2, 3.1 and 3.2 (WFS responses, feature
collections or a single geometry) and writes GML 3.2.

```ts
const source = new VectorSource({url: '/data.gml', format: new GML()});
const text = new GML({dataProjection: 'EPSG:2056'}).writeFeatures(features, {featureProjection: 'EPSG:3857'});
// WFS reads GML when the output format names it
new WFS({url, typeNames: 'ms:LCSF', version: '2.0.0', srsName: 'EPSG:2056', outputFormat: 'application/gml+xml; version=3.2'});
```

| GML element | Read as |
|-------------|---------|
| `Point`, `LineString`, `Polygon`, `MultiPoint`, `MultiGeometry` | the simple geometries, `GeometryCollection` |
| `MultiCurve`, `MultiLineString`, `MultiSurface`, `MultiPolygon` | `MultiLineString`, `MultiPolygon`; with arcs `MultiCurve`, `MultiSurface` |
| `Curve`, `CompositeCurve`, `OrientableCurve` with `Arc`, `ArcString`, `Circle` | `LineString`, `CircularString`, `CompoundCurve` |
| `Polygon` with a `Ring` of curves, `Surface`, `Tin`, `CompositeSurface` | `Polygon`, `CurvePolygon` or a multi surface |
| `Solid`, `MultiSolid`, `CompositeSolid` | `Polyhedron`, `MultiPolyhedron` |

- **Features:** the first geometry property is the geometry of the feature (`getGeometryName()` is its element name),
  other properties are text; nested elements are objects, repeated ones arrays, `xsi:nil` is `null`. The id is `gml:id`
  (GML 2: `fid`).
- **Axis order:** URNs and `def/crs` URLs (`urn:ogc:def:crs:EPSG::4326`) follow the order of the authority, latitude
  first; `EPSG:4326` and `…/epsg.xml#4326` are x, y. `axisOrder: 'xy' | 'yx'` overrides this. Other projections than
  WGS 84 and Web Mercator have to be registered with [proj4](projections-and-utilities.md).
- **Exception reports** of a server throw with the server's text; so do unknown `srsName`s, curve segments and surfaces.
- **Writing:** `dataProjection` defaults to CRS84; `featureType`, `featureNS` and `featurePrefix` name the feature
  elements. Values are written as text (their type is not kept), prisms as a `MultiGeometry` of their faces.
- Not read: application schemas (types come from the content), `xlink:href` to other documents, coverages, topology.

The example [`examples/gml.ts`](../examples/gml.ts) (`viewer.html?id=format-gml`) shows simple geometries, curves,
surfaces and solids; `node tools/make-sample-gml.mjs` regenerates its data. `source-wfs-gml` loads a WFS with GML output.

### KML, GPX and WKT

They read into and write from the same features as GeoJSON, and work as the `format` of a `VectorSource`:

```ts
const source = new VectorSource({url: '/tour.kml', format: new KML()});
// text instead of a URL
const features = new WKT().readFeatures(text, {dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857'});
const gpx = new GPX().writeFeatures(features, {featureProjection: 'EPSG:3857'});
```

All have `readFeatures`, `readFeature` and `writeFeatures`; `WKT` also has `readGeometry`, `writeFeature` and `writeGeometry`.
The write methods take `decimals` to round the coordinates. KML and GPX are always longitude and latitude
(`EPSG:4326`); heights are kept as the third coordinate.

| Format | Geometries | Properties | Options |
|--------|------------|------------|---------|
| `KML` | `Point`, `LineString`, `Polygon`, `MultiGeometry`, `gx:Track`, `gx:MultiTrack` | `name`, `description`, `ExtendedData`, …; `altitudeMode`, `extrude` and `times` on the geometry | `extractStyles`, `writeStyles` |
| `GPX` | waypoint ↔ `Point`, route ↔ `LineString`, track ↔ `MultiLineString` | `name`, `desc`, `type`, …; `time` of waypoints, `times` on the geometry of routes and tracks | |
| `WKT` | all, with `Z`; `M` is dropped, `EMPTY` reads as no geometry | none | `dataProjection`, `splitCollection` |

- **KML styles**: line, polygon and icon styles (including `StyleMap`, its `normal` style) become feature styles, which take
  precedence over the layer style. Icon images are not loaded: a point is a circle in the colour and scale of its
  `IconStyle`. Label styles, network links, overlays and KMZ archives are not supported.
- **GPX** cannot hold polygons; writing leaves them out. `<extensions>` are not read.
- **WKT** names no projection: without `dataProjection` the coordinates are taken as they are. `readFeatures` also
  takes several geometries, one per line or separated by `;`. The EWKT `SRID=` prefix is not supported.

The examples [`examples/vector-formats.ts`](../examples/vector-formats.ts) (`viewer.html?id=format-kml`, `format-gpx`,
`format-wkt`) load a file of each format, open your own and convert between them.

### MVT

Decodes Mapbox Vector Tiles.

```ts
new MVT({layers: ['water', 'roads'], layerName: 'layer', idProperty: 'id'});
```

### WMTSCapabilities

`new WMTSCapabilities().read(xmlText)`, used with [`optionsFromCapabilities`](sources.md#wmts).
