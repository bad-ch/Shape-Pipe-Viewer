// shape-pipe-viewer – 3D map framework on three.js (named exports; deep imports mirror `shape-pipe-viewer/…`).
export {default as Map} from './Map';
export type {MapMode, RendererBackend} from './Map';
export {default as View} from './View';
export type {ViewOptions, CameraOptions, CameraState, AnimationOptions, FitOptions} from './View';
export {default as Feature} from './Feature';
export {default as Collection} from './Collection';
export {default as BaseObject} from './Object';
export {default as Observable, unByKey} from './Observable';
export {default as MapBrowserEvent} from './MapBrowserEvent';

export * as proj from './proj';
export {register as registerProj4} from './proj/proj4';
export {fromLonLat, toLonLat, transform, transformExtent, get as getProjection} from './proj';
export * as extent from './extent';
export * as coordinate from './coordinate';
export {createXYZ, createForProjection, createForExtent} from './tilegrid';
export {default as TileGrid} from './tilegrid/TileGrid';
export {default as WMTSTileGrid} from './tilegrid/WMTS';

// layers
export {default as BaseLayer} from './layer/Base';
export {default as Layer} from './layer/Layer';
export {default as LayerGroup} from './layer/Group';
export {default as TileLayer} from './layer/Tile';
export {default as ImageLayer} from './layer/Image';
export {default as VectorLayer} from './layer/Vector';
export {default as Vector3DLayer} from './layer/Vector3D';
export {default as HeatmapLayer, type WeightFunction} from './layer/Heatmap';
export {default as VectorTileLayer} from './layer/VectorTile';
export {default as TerrainLayer} from './layer/Terrain';
export {default as Tiles3DLayer} from './layer/Tiles3D';
export {default as ModelLayer} from './layer/Model';
export {default as IFCLayer, type IFCLayerOptions, type IFCPick} from './layer/IFC';
export {default as ColladaLayer, type ColladaLayerOptions} from './layer/Collada';

// a box cut out of everything, with cross-sections (3D specific)
export {default as CutBox, type CutBoxOptions} from './cut/CutBox';
export {default as CutBoxControl, type CutBoxControlOptions} from './control/CutBox';
export {default as DragCutBox, type DragCutBoxOptions} from './interaction/DragCutBox';
export {default as LineOfSight, type LineOfSightOptions} from './los/LineOfSight';
export {default as LineOfSightControl, type LineOfSightControlOptions} from './control/LineOfSight';
export {default as DragLineOfSight, type DragLineOfSightOptions} from './interaction/DragLineOfSight';

// holes in the terrain (3D specific)
export {default as Excavation, type ExcavationMode, type ExcavationOptions} from './terrain/Excavation';

// 2D sources (draped on the terrain)
export {default as Source} from './source/Source';
export {default as XYZ} from './source/XYZ';
export {default as OSM} from './source/OSM';
export {default as TileWMS} from './source/TileWMS';
export {default as ImageWMS} from './source/ImageWMS';
export {default as WMTS, optionsFromCapabilities} from './source/WMTS';
export {default as OGCMap} from './source/OGCMap';
export {default as OGCMapTile} from './source/OGCMapTile';
export {default as OGCVectorTile} from './source/OGCVectorTile';
export {default as OGCApiFeatures} from './source/OGCApiFeatures';
export {default as WFS} from './source/WFS';
export {default as VectorSource} from './source/Vector';
export {default as Cluster} from './source/Cluster';
export {default as GeoParquet, type GeoParquetMetadata, type GeoParquetRowGroup} from './source/GeoParquet';
export {default as FlatGeobuf, type FlatGeobufFile, type FlatGeobufMetadata} from './source/FlatGeobuf';
export {default as VectorTileSource} from './source/VectorTile';
export {default as Protomaps} from './source/Protomaps';
// ArcGIS REST API (ArcGIS Server / ArcGIS Online)
export {default as ImageArcGISRest} from './source/ImageArcGISRest';
export {default as TileArcGISRest} from './source/TileArcGISRest';
export {default as ArcGISFeatures, type ArcGISLayerInfo} from './source/ArcGISFeatures';
export {ArcGISError} from './source/arcgis';
export {default as EsriJSON, type EsriJSONOptions} from './format/EsriJSON';
export {createArcGISStyle, arcgisLegendEntries, type ArcGISDrawingInfo, type ArcGISRenderer, type ArcGISSymbol} from './style/arcgis';
export type {LegendEntry, LegendGroup, LegendSource} from './source/legend';
export {default as COG} from './source/COG';
export {default as WMTSCapabilities} from './format/WMTSCapabilities';
export {default as GeoJSON} from './format/GeoJSON';
export {default as GML, type GMLOptions} from './format/GML';
export {default as JSONFG, type JSONFGOptions} from './format/JSONFG';
export {default as KML, type KMLOptions} from './format/KML';
export {default as GPX, type GPXOptions} from './format/GPX';
export {default as WKT, type WKTOptions} from './format/WKT';
export {default as MVT} from './format/MVT';

// DTM sources (3D specific)
export {default as DTMSource} from './source/DTM';
export {default as DTMGeoTIFF} from './source/DTMGeoTIFF';
export {default as DTMCOG} from './source/DTMCOG';
export {default as DTMGeoTIFFTile} from './source/DTMGeoTIFFTile';
export {default as DTMEsriAsciiGrid, parseEsriAsciiGrid} from './source/DTMEsriAsciiGrid';
export {default as DTMRaster} from './source/DTMRaster';
export {default as DTMFlat} from './source/DTMFlat';
export {default as DTMSwissALTI3D} from './source/DTMSwissALTI3D';

// OGC 3D Tiles
export {default as OGC3DTiles} from './source/OGC3DTiles';

// building information models (IFC)
export {default as IFC} from './source/IFC';
export type {IFCElement, IFCEntity, IFCProperties, IFCPropertySet, IFCSite, IFCStorey, IFCValue} from './source/IFC';

// COLLADA models
export {default as Collada} from './source/Collada';
export type {ColladaAsset, ColladaSite} from './source/Collada';

// styles and geometries
export {default as Style, Fill, Stroke, CircleStyle} from './style/Style';
export {default as FontIcon, type FontIconOptions} from './style/FontIcon';
export {default as Icon, type IconOptions} from './style/Icon';
export {Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection} from './geom/geometries';

export {CircularString, CompoundCurve, CurvePolygon, MultiCurve, MultiSurface, linearizeArcs} from './geom/curves';
export {Polyhedron, MultiPolyhedron, Prism, MultiPrism, type PrismBase, type Shell} from './geom/solids';

export type {HazeOptions} from './render/Haze';

// lights
export {default as Light} from './light/Light';
export {default as AmbientLight} from './light/AmbientLight';
export {default as DirectionalLight} from './light/DirectionalLight';
export {default as HemisphereLight} from './light/HemisphereLight';
export {default as SunLight, getSunPosition} from './light/SunLight';

// interactions and controls
export {default as Interaction} from './interaction/Interaction';
export {default as PointerInteraction} from './interaction/Pointer';
export {default as DragPan} from './interaction/DragPan';
export {default as DragRotate} from './interaction/DragRotate';
export {default as DragZoom} from './interaction/DragZoom';
export {default as DragBox} from './interaction/DragBox';
export {default as MouseWheelZoom} from './interaction/MouseWheelZoom';
export {default as DoubleClickZoom} from './interaction/DoubleClickZoom';
export {default as PinchZoom} from './interaction/PinchZoom';
export {default as Draw, DrawEvent, createBox, createRegularPolygon, type DrawOptions, type DrawType, type GeometryFunction} from './interaction/Draw';
export {default as Modify, ModifyEvent, type ModifyOptions} from './interaction/Modify';
export {default as Select, SelectEvent, type SelectOptions} from './interaction/Select';
export {default as Snap, SnapEvent, type SnapOptions, type SnapResult} from './interaction/Snap';
export {createEditingStyle} from './layer/Sketch';
export {default as TranslateModel, TranslateModelEvent} from './interaction/TranslateModel';
export {default as SelectElement, SelectElementEvent, type SelectedElement} from './interaction/SelectElement';
export {default as KeyboardPan} from './interaction/KeyboardPan';
export {default as KeyboardZoom} from './interaction/KeyboardZoom';
export {defaults as defaultInteractions} from './interaction/defaults';
export {default as Control} from './control/Control';
export {default as Zoom} from './control/Zoom';
export {default as Rotate} from './control/Rotate';
export {default as Attribution} from './control/Attribution';
export {default as MousePosition} from './control/MousePosition';
export {default as ScaleLine} from './control/ScaleLine';
export {default as Legend, type LegendOptions} from './control/Legend';
export {defaults as defaultControls} from './control/defaults';
