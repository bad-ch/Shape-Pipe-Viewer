import {afterEach, describe, expect, it, vi} from 'vitest';
import Feature from '../src/Feature';
import EsriJSON from '../src/format/EsriJSON';
import {MultiLineString, MultiPolygon, Point, Polygon} from '../src/geom/geometries';
import {get as getProjection, fromLonLat} from '../src/proj';
import {selectLayers} from '../src/source/arcgis';
import ArcGISFeatures from '../src/source/ArcGISFeatures';
import ImageArcGISRest from '../src/source/ImageArcGISRest';
import TileArcGISRest from '../src/source/TileArcGISRest';
import {arcgisLegendEntries, createArcGISStyle, type ArcGISDrawingInfo} from '../src/style/arcgis';
import Style, {CircleStyle} from '../src/style/Style';
import {mockFetch} from './ogc-helpers';

const p3857 = getProjection('EPSG:3857')!;
const p4326 = getProjection('EPSG:4326')!;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const query = (url: string) => Object.fromEntries(new URL(url).searchParams);
const MAP = 'https://host/arcgis/rest/services/demo/MapServer';
const LAYER = 'https://host/arcgis/rest/services/demo/FeatureServer/0';

describe('EsriJSON', () => {
  it('reads attributes, ids and geometries in the projection of the response', () => {
    const features = new EsriJSON().readFeatures(
      {
        objectIdFieldName: 'OID',
        spatialReference: {wkid: 4326},
        features: [
          {attributes: {OID: 7, name: 'a'}, geometry: {x: 10, y: 20}},
          {attributes: {OID: 8}, geometry: {paths: [[[0, 0], [1, 1]], [[2, 2], [3, 3]]]}},
          {attributes: {OID: 9}},
        ],
      },
      {featureProjection: p3857},
    );
    expect(features.map((f) => f.getId())).toEqual([7, 8, 9]);
    expect(features[0].get('name')).toBe('a');
    const point = features[0].getGeometry() as Point;
    expect(point.getCoordinates()[0]).toBeCloseTo(fromLonLat([10, 20])[0], 6);
    expect(features[1].getGeometry()).toBeInstanceOf(MultiLineString);
    expect(features[2].getGeometry()).toBeUndefined();
  });

  it('assigns counterclockwise rings as holes to the outer ring which contains them', () => {
    const outer = (x: number) => [[x, 0], [x, 10], [x + 10, 10], [x + 10, 0], [x, 0]];
    const hole = (x: number) => [[x + 2, 2], [x + 4, 2], [x + 4, 4], [x + 2, 4], [x + 2, 2]];
    const read = (rings: number[][][]) => new EsriJSON().readGeometry({rings, spatialReference: {wkid: 102100}});
    const one = read([outer(0), hole(0)]) as Polygon;
    expect(one).toBeInstanceOf(Polygon);
    expect(one.getCoordinates()).toHaveLength(2);
    const two = read([outer(0), outer(100), hole(100)]) as MultiPolygon;
    expect(two).toBeInstanceOf(MultiPolygon);
    expect(two.getCoordinates().map((p) => p.length)).toEqual([1, 2]);
  });
});

describe('ArcGIS map services', () => {
  it('builds export URLs', async () => {
    const urls: string[] = [];
    const source = new ImageArcGISRest({
      url: MAP + '/',
      params: {layers: 'show:1,2', format: 'jpg', token: 'abc'},
      imageLoadFunction: (src) => (urls.push(src), {} as CanvasImageSource),
    });
    await source.getImageWithExtent([0, 0, 2560, 1280], 10, 2, p3857);
    expect(urls[0].startsWith(MAP + '/export?')).toBe(true);
    expect(query(urls[0])).toEqual({F: 'image', format: 'jpg', TRANSPARENT: 'true', layers: 'show:1,2', token: 'abc', BBOX: '0,0,2560,1280', BBOXSR: '3857', IMAGESR: '3857', SIZE: '512,256', DPI: '192'});
  });

  it('requests exported and cached tiles', () => {
    const exported = new TileArcGISRest({url: MAP, params: {LAYERS: 'show:3'}});
    const url = exported.getTile(1, 0, 0, 1, p3857)['src']!;
    expect(query(url)).toMatchObject({SIZE: '256,256', LAYERS: 'show:3', BBOXSR: '3857'});
    exported.updateParams({LAYERS: 'show:4'});
    expect(query(exported.getTile(1, 0, 0, 1, p3857)['src']!)['LAYERS']).toBe('show:4');

    const cached = new TileArcGISRest({url: MAP, cached: true, maxZoom: 5});
    expect(cached.getTile(3, 1, 2, 2, p3857)['src']).toBe(MAP + '/tile/3/2/1');
    expect(cached.getTileGridForProjection(p3857).getMaxZoom()).toBe(5);
    expect(new TileArcGISRest({url: MAP, cached: true, params: {token: 't'}}).getTile(0, 0, 0, 1, p3857)['src']).toBe(MAP + '/tile/0/0/0?token=t');
  });

  it('selects layers like the server does', () => {
    const layers = [
      {id: 0, name: 'a'},
      {id: 1, name: 'group', subLayerIds: [2, 3], defaultVisibility: false},
      {id: 2, name: 'b', parentLayerId: 1},
      {id: 3, name: 'c', parentLayerId: 1},
      {id: 4, name: 'd'},
    ];
    const ids = (spec?: string) => [...selectLayers(layers, spec)].sort();
    expect(ids()).toEqual([0, 4]);
    expect(ids('show:1')).toEqual([1, 2, 3]);
    expect(ids('include:2')).toEqual([0, 2, 4]);
    expect(ids('exclude:4')).toEqual([0]);
  });

  it('reads the legend graphics of the selected layers, once until the parameters change', async () => {
    const {urls} = mockFetch((url) =>
      url.includes('/legend')
        ? {
            layers: [
              {layerId: 0, layerName: 'Roads', legend: [{label: 'Major', imageData: 'QUJD', contentType: 'image/png', width: 20, height: 20}]},
              {layerId: 1, layerName: 'Rivers', legend: [{label: '', imageData: 'REVG'}]},
            ],
          }
        : {layers: [{id: 0, name: 'Roads'}, {id: 1, name: 'Rivers'}]},
    );
    const source = new ImageArcGISRest({url: MAP, params: {LAYERS: 'show:0', token: 'abc'}});
    const legend = source.getLegend();
    expect(source.getLegend()).toBe(legend);
    expect(await legend).toEqual([{layerId: 0, title: 'Roads', entries: [{label: 'Major', image: 'data:image/png;base64,QUJD', width: 20, height: 20}]}]);
    expect(urls.map((u) => query(u))).toEqual([{token: 'abc', f: 'json'}, {token: 'abc', f: 'json'}]);
    source.updateParams({LAYERS: 'show:1'});
    expect((await source.getLegend()).map((g) => g.title)).toEqual(['Rivers']);
  });

  it('reports errors which the server sends with status 200', async () => {
    mockFetch(() => ({error: {code: 499, message: 'Token Required'}}));
    await expect(new TileArcGISRest({url: MAP}).getLegend()).rejects.toThrow('Token Required');
  });
});

const uniqueValue: ArcGISDrawingInfo = {
  transparency: 50,
  renderer: {
    type: 'uniqueValue',
    field1: 'Kind',
    uniqueValueInfos: [
      {value: 'a', label: 'Kind A', symbol: {type: 'esriSFS', style: 'esriSFSSolid', color: [255, 0, 0, 255], outline: {type: 'esriSLS', style: 'esriSLSDash', color: [0, 0, 0, 255], width: 1.5}}},
      {value: 'b', label: 'Kind B', symbol: {type: 'esriSMS', style: 'esriSMSCircle', color: [0, 255, 0, 255], size: 9}},
    ],
    defaultSymbol: {type: 'esriSLS', color: [0, 0, 255, 255], width: 3},
  },
};

describe('ArcGIS symbology', () => {
  const feature = (properties: Record<string, unknown>) => new Feature(properties);

  it('styles features by unique value, in px and with the transparency of the layer', async () => {
    const style = await createArcGISStyle(uniqueValue);
    const a = style(feature({Kind: 'a'}), 1) as Style;
    expect(a.getFill()!.getColor()).toBe('rgba(255,0,0,0.5)');
    expect(a.getStroke()!.getWidth()).toBe(2);
    expect(a.getStroke()!.getLineDash()).toEqual([8, 6]);
    const b = style(feature({KIND: 'b'}), 1) as Style;
    expect((b.getImage() as CircleStyle).getRadius()).toBe(6);
    const other = style(feature({Kind: 'z'}), 1) as Style;
    expect(other.getStroke()!.getColor()).toBe('rgba(0,0,255,0.5)');
  });

  it('styles features by class breaks', async () => {
    const line = (width: number) => ({type: 'esriSLS', color: [0, 0, 0, 255], width});
    const style = await createArcGISStyle({
      renderer: {type: 'classBreaks', field: 'n', minValue: 0, classBreakInfos: [{classMaxValue: 10, symbol: line(3)}, {classMaxValue: 20, symbol: line(6)}]},
    });
    const width = (n: unknown) => (style(feature({n}), 1) as Style | null)?.getStroke()?.getWidth() ?? null;
    expect([width(0), width(10), width(11), width(21), width(-1), width(null)]).toEqual([4, 4, 8, null, null, null]);
  });

  it('turns the renderer into legend graphics', () => {
    const entries = arcgisLegendEntries(uniqueValue);
    expect(entries.map((e) => e.label)).toEqual(['Kind A', 'Kind B', 'Other']);
    expect(decodeURIComponent(entries[0].image)).toContain('fill="rgba(255,0,0,0.5)"');
    const picture = arcgisLegendEntries({renderer: {type: 'simple', symbol: {type: 'esriPMS', imageData: 'QUJD', contentType: 'image/png', width: 15, height: 18}}});
    expect(picture).toEqual([{label: '', image: 'data:image/png;base64,QUJD', width: 20, height: 24}]);
  });
});

describe('ArcGISFeatures', () => {
  const info = {
    id: 0,
    name: 'Parks',
    objectIdField: 'FID',
    copyrightText: '<City> & County',
    maxRecordCount: 2,
    drawingInfo: uniqueValue,
  };
  const point = (id: number) => ({attributes: {FID: id, Kind: 'b'}, geometry: {x: id, y: id}});

  it('queries the extent, follows the pages and takes style, legend and attribution from the metadata', async () => {
    const {urls} = mockFetch((url) => {
      if (!url.includes('/query')) return info;
      const offset = Number(query(url)['resultOffset'] ?? 0);
      return {spatialReference: {wkid: 102100}, features: offset ? [point(3)] : [point(1), point(2)], exceededTransferLimit: !offset};
    });
    const source = new ArcGISFeatures({url: LAYER + '?token=abc', where: "Kind <> 'x'", outFields: ['name']});
    await source.loadFeatures([0, 0, 100, 100], 1, p3857);
    expect(source.getFeatures().map((f) => f.getId())).toEqual([1, 2, 3]);
    const queries = urls.filter((u) => u.includes('/query')).map(query);
    expect(queries[0]).toEqual({
      where: "Kind <> 'x'",
      outFields: 'name,FID,Kind',
      returnGeometry: 'true',
      outSR: '3857',
      geometry: '0,0,100,100',
      geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '3857',
      token: 'abc',
      f: 'json',
    });
    expect(queries[1]['resultOffset']).toBe('2');
    expect(source.getAttributions()).toBe('&lt;City&gt; &amp; County');
    const style = source.getStyleFunction()(source.getFeatures()[0], 1) as Style;
    expect(style.getImage()).toBeInstanceOf(CircleStyle);
    const legend = await source.getLegend();
    expect(legend.map((g) => [g.title, g.entries.length])).toEqual([['Parks', 3]]);
    // metadata only once
    expect(urls.filter((u) => !u.includes('/query'))).toHaveLength(1);
  });

  it('requests smaller extents again after a truncated load, and transforms geographic data', async () => {
    const {urls} = mockFetch((url) => (url.includes('/query') ? {spatialReference: {wkid: 4326}, features: [point(urls.length)], exceededTransferLimit: true} : info));
    const source = new ArcGISFeatures({url: LAYER, maxPages: 1});
    await source.loadFeatures([0, 0, 50, 50], 1, p4326);
    await source.loadFeatures([0, 0, 10, 10], 1, p4326);
    expect(urls.filter((u) => u.includes('/query')).map((u) => query(u)['inSR'])).toEqual(['4326', '4326']);
  });

  it('reports failures and needs the URL of a layer', async () => {
    mockFetch(() => ({error: {code: 400, message: 'Invalid URL'}}));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = new ArcGISFeatures({url: LAYER});
    const errors: unknown[] = [];
    source.on('featuresloaderror', (e: any) => errors.push(e.error));
    await source.loadFeatures([0, 0, 1, 1], 1, p3857);
    expect(String(errors[0])).toContain('Invalid URL');
    expect(() => new ArcGISFeatures({url: 'https://host/rest/services/x/FeatureServer'})).toThrow('layer');
  });
});
