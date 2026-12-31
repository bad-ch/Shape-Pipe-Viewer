import {afterEach, describe, expect, it, vi} from 'vitest';
import {get as getProjection, transform} from '../src/proj';
import XYZ from '../src/source/XYZ';
import OSM from '../src/source/OSM';
import TileWMS from '../src/source/TileWMS';
import ImageWMS from '../src/source/ImageWMS';
import WMTS from '../src/source/WMTS';
import OGCMap from '../src/source/OGCMap';
import OGCApiFeatures from '../src/source/OGCApiFeatures';
import WFS from '../src/source/WFS';
import WMTSTileGrid from '../src/tilegrid/WMTS';
import {getFeatureInfoUrl, getLegendUrl, getRequestUrl} from '../src/source/wms';
import {TileState} from '../src/Tile';
import {mockFetch} from './ogc-helpers';

const p3857 = getProjection('EPSG:3857')!;
const p4326 = getProjection('EPSG:4326')!;
const q = (url: string) => Object.fromEntries(new URL(url).searchParams.entries());

afterEach(() => vi.unstubAllGlobals());

describe('XYZ / OSM', () => {
  it('expands ranges and renders {z}/{x}/{y}/{-y}', () => {
    const s = new XYZ({url: 'https://{a-c}.tiles.test/{z}/{x}/{y}.png'});
    expect(s.getUrls()).toEqual(['https://a.tiles.test/{z}/{x}/{y}.png', 'https://b.tiles.test/{z}/{x}/{y}.png', 'https://c.tiles.test/{z}/{x}/{y}.png']);
    expect(s.getTileUrl([3, 2, 5], 1, p3857)).toMatch(/^https:\/\/[abc]\.tiles\.test\/3\/2\/5\.png$/);
    const tms = new XYZ({url: 'https://t.test/{z}/{x}/{-y}.png'});
    expect(tms.getTileUrl([2, 1, 0], 1, p3857)).toBe('https://t.test/2/1/3.png');
  });

  it('creates the Web Mercator grid and wraps x', () => {
    const s = new XYZ({url: 'https://t.test/{z}/{x}/{y}.png'});
    expect(s.getTileGrid()!.getResolution(0)).toBeCloseTo(156543.03392804097, 6);
    const wrapped = s.getTile(2, 5, 1, 1, p3857);
    expect(wrapped.getTileCoord()).toEqual([2, 1, 1]);
    expect(wrapped.src).toBe('https://t.test/2/1/1.png');
    expect(s.getTile(2, 1, 9, 1, p3857).getState()).toBe(TileState.EMPTY);
    expect(s.getTile(2, 1, 1, 1, p3857)).toBe(s.getTile(2, 1, 1, 1, p3857));
  });

  it('OSM defaults', () => {
    const s = new OSM();
    expect(s.getTileUrl([4, 8, 5], 1, p3857)).toBe('https://tile.openstreetmap.org/4/8/5.png');
    expect(s.getTileGrid()!.getMaxZoom()).toBe(19);
  });
});

describe('WMS', () => {
  const extent = [8, 47, 9, 48];
  it('uses lat/lon BBOX and CRS for 1.3.0 with EPSG:4326, lon/lat and SRS for 1.1.1', () => {
    const v13 = q(getRequestUrl('https://wms.test/ows', extent, [256, 256], p4326, {VERSION: '1.3.0', REQUEST: 'GetMap'}));
    expect(v13).toMatchObject({CRS: 'EPSG:4326', BBOX: '47,8,48,9', WIDTH: '256', HEIGHT: '256'});
    expect(v13.SRS).toBeUndefined();
    const v111 = q(getRequestUrl('https://wms.test/ows', extent, [256, 256], p4326, {VERSION: '1.1.1', REQUEST: 'GetMap'}));
    expect(v111).toMatchObject({SRS: 'EPSG:4326', BBOX: '8,47,9,48'});
    expect(v111.CRS).toBeUndefined();
    const merc = q(getRequestUrl('https://wms.test/ows', [1, 2, 3, 4], [10, 10], p3857, {VERSION: '1.3.0'}));
    expect(merc.BBOX).toBe('1,2,3,4');
  });

  it('TileWMS builds GetMap tile URLs (incl. hidpi, ? in url, gutter)', () => {
    const s = new TileWMS({url: 'https://wms.test/ows?map=a', params: {LAYERS: 'topp:states', VERSION: '1.1.1'}, serverType: 'geoserver'});
    const grid = s.getTileGridForProjection(p3857);
    const url = s.getTileUrl([3, 4, 2], 1, p3857)!;
    expect(url.startsWith('https://wms.test/ows?map=a&')).toBe(true);
    expect(q(url)).toMatchObject({SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.1.1', LAYERS: 'topp:states', FORMAT: 'image/png', TRANSPARENT: 'TRUE', SRS: 'EPSG:3857', WIDTH: '256', HEIGHT: '256', BBOX: grid.getTileCoordExtent([3, 4, 2]).join(',')});
    const hidpi = q(s.getTileUrl([3, 4, 2], 2, p3857)!);
    expect(hidpi).toMatchObject({WIDTH: '512', FORMAT_OPTIONS: 'dpi:180'});
    const plain = new TileWMS({url: 'https://wms.test/ows', params: {LAYERS: 'a'}});
    expect(q(plain.getTileUrl([0, 0, 0], 2, p3857)!)).toMatchObject({WIDTH: '256', VERSION: '1.3.0', CRS: 'EPSG:3857'});
    const gutter = new TileWMS({url: 'https://wms.test/ows', params: {LAYERS: 'a'}, gutter: 20});
    expect(q(gutter.getTileUrl([0, 0, 0], 1, p3857)!).WIDTH).toBe('296');
  });

  it('TileWMS in EPSG:4326 swaps the axis order for 1.3.0', () => {
    const s = new TileWMS({url: 'https://wms.test/ows', params: {LAYERS: 'a'}, projection: 'EPSG:4326'});
    const e = s.getTileGridForProjection(p4326).getTileCoordExtent([1, 1, 1]);
    expect(q(s.getTileUrl([1, 1, 1], 1, p4326)!).BBOX).toBe([e[1], e[0], e[3], e[2]].join(','));
  });

  it('ImageWMS requests an image for the extent, GetFeatureInfo and legend URLs', async () => {
    const seen: string[] = [];
    const s = new ImageWMS({url: 'https://wms.test/ows', params: {LAYERS: 'a'}, imageLoadFunction: (src) => (seen.push(src), {width: 1, height: 1} as any)});
    const res = await s.getImageWithExtent([0, 0, 1000, 500], 1, 1, p3857);
    expect(res!.extent).toEqual([0, 0, 1000, 500]);
    expect(q(seen[0])).toMatchObject({WIDTH: '1000', HEIGHT: '500', BBOX: '0,0,1000,500', LAYERS: 'a'});
    const fi = q(s.getFeatureInfoUrl([500, 250], 1, 'EPSG:3857', {INFO_FORMAT: 'text/plain'})!);
    expect(fi).toMatchObject({REQUEST: 'GetFeatureInfo', QUERY_LAYERS: 'a', INFO_FORMAT: 'text/plain', I: '50', J: '50', WIDTH: '101'});
    const legend = q(s.getLegendUrl(10)!);
    expect(legend).toMatchObject({REQUEST: 'GetLegendGraphic', LAYER: 'a'});
    expect(+legend.SCALE).toBeCloseTo(10 / 0.00028, 3);
    expect(getLegendUrl({url: 'https://x', params: {LAYERS: ['a', 'b']}})).toBeUndefined();
    expect(getFeatureInfoUrl({params: {LAYERS: 'a'}}, [0, 0], 1)).toBeUndefined();
  });
});

describe('WMTS', () => {
  const grid = new WMTSTileGrid({origin: [-20037508.342789244, 20037508.342789244], resolutions: [156543.03392804097, 78271.51696402048, 39135.75848201024], matrixIds: ['0', '1', '2'], tileSize: 256});

  it('builds KVP requests', () => {
    const s = new WMTS({url: 'https://w.test/wmts', layer: 'lay', style: 'default', matrixSet: 'EPSG:3857', format: 'image/png', tileGrid: grid, projection: 'EPSG:3857'});
    const url = s.getTileUrl([1, 1, 0], 1, p3857)!;
    expect(url.startsWith('https://w.test/wmts?')).toBe(true);
    expect(q(url)).toEqual({layer: 'lay', style: 'default', tilematrixset: 'EPSG:3857', Service: 'WMTS', Request: 'GetTile', Version: '1.0.0', Format: 'image/png', TileMatrix: '1', TileCol: '1', TileRow: '0'});
  });

  it('builds REST requests and appends dimensions', () => {
    const s = new WMTS({
      url: 'https://w.test/{Layer}/{Style}/{time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png',
      requestEncoding: 'REST',
      layer: 'lay',
      style: 'st',
      matrixSet: 'GM',
      dimensions: {time: '2020'},
      tileGrid: grid,
      projection: 'EPSG:3857',
    });
    expect(s.getTileUrl([2, 3, 1], 1, p3857)).toBe('https://w.test/lay/st/2020/GM/2/1/3.png');
    s.updateDimensions({time: '2021'});
    expect(s.getTileUrl([2, 3, 1], 1, p3857)).toBe('https://w.test/lay/st/2021/GM/2/1/3.png');
  });
});

describe('OGC API – Maps', () => {
  const extent = [0, 0, 2000, 1000];
  it('builds {url}/map requests', () => {
    const s = new OGCMap({url: 'https://x.test/collections/foo'});
    expect(s.getImageUrl(extent, 2, 1, p3857)).toBe('https://x.test/collections/foo/map?f=png&transparent=true&width=1000&height=500&crs=EPSG%3A3857&bbox-crs=EPSG%3A3857&bbox=0,0,2000,1000');
  });

  it('supports context, params, CRS URIs, transparent=false and lat/lon axis order', () => {
    const s = new OGCMap({url: 'https://x.test/collections/{id}/map/', context: {id: 'a b'}, params: {f: 'jpeg', bgcolor: 'fff'}, transparent: false, crsUri: true});
    const params = q(s.getImageUrl([8, 47, 9, 48], 0.001, 1, p4326)!);
    expect(new URL(s.getImageUrl(extent, 2, 1, p3857)!).pathname).toBe('/collections/a%20b/map');
    expect(params).toMatchObject({f: 'jpeg', bgcolor: 'fff', transparent: 'false', crs: 'http://www.opengis.net/def/crs/EPSG/0/4326', 'bbox-crs': 'http://www.opengis.net/def/crs/EPSG/0/4326', bbox: '47,8,48,9', width: '1000', height: '1000'});
  });

  it('fetches the image through imageLoadFunction', async () => {
    const seen: string[] = [];
    const s = new OGCMap({url: 'https://x.test/map', imageLoadFunction: (src) => (seen.push(src), {width: 1, height: 1} as any)});
    const r = await s.getImageWithExtent(extent, 2, 1, p3857);
    expect(r!.extent).toEqual(extent);
    expect(new URL(seen[0]).pathname).toBe('/map');
  });
});

describe('OGC API – Features', () => {
  it('builds items URLs with bbox in CRS84', () => {
    const s = new OGCApiFeatures({url: 'https://f.test/collections/roads', limit: 50, datetime: '2020-01-01/..', filter: "a='b'", params: {name: 'x'}});
    const e = [1113194.9, 6446275.8, 1224514.4, 6557595.4];
    const url = s.getItemsUrl(e, p3857);
    expect(url.startsWith('https://f.test/collections/roads/items?')).toBe(true);
    const p = q(url);
    expect(p).toMatchObject({limit: '50', datetime: '2020-01-01/..', filter: "a='b'", name: 'x'});
    const bbox = p.bbox.split(',').map(Number);
    expect(bbox[0]).toBeCloseTo(10, 3);
    expect(bbox[1]).toBeCloseTo(50, 1);
    expect(p['bbox-crs']).toBeUndefined();
    expect(new OGCApiFeatures({url: 'https://f.test/collections/roads/items'}).getItemsUrl([0, 0, 1, 1], p4326)).toBe('https://f.test/collections/roads/items?bbox=0,0,1,1');
    expect(new OGCApiFeatures({url: 'https://f.test/c', bboxCrs: 'EPSG:3857'}).getItemsUrl([0, 0, 1, 1], p3857)).toContain('bbox-crs=EPSG%3A3857');
  });

  it('follows next links up to maxPages and transforms CRS84 to the map projection', async () => {
    const feature = (id: number, lon: number) => ({type: 'Feature', id, properties: {id}, geometry: {type: 'Point', coordinates: [lon, 50]}});
    const m = mockFetch((url) => {
      if (url.includes('page=2')) return {type: 'FeatureCollection', features: [feature(3, 12)], links: []};
      if (url.includes('page=3')) return {type: 'FeatureCollection', features: [feature(4, 13)], links: []};
      return {
        type: 'FeatureCollection',
        features: [feature(1, 10), feature(2, 11)],
        links: [{rel: 'self', href: 'x'}, {rel: 'next', type: 'application/geo+json', href: '/collections/roads/items?page=2&limit=2'}],
      };
    });
    const s = new OGCApiFeatures({url: 'https://f.test/collections/roads', limit: 2});
    await s.loadFeatures([1000000, 6000000, 1500000, 7000000], 100, p3857);
    expect(s.getFeatures().map((f) => f.getId())).toEqual([1, 2, 3]);
    expect(m.urls).toHaveLength(2);
    expect(m.urls[1]).toBe('https://f.test/collections/roads/items?page=2&limit=2');
    expect((s.getFeatureById(1)!.getGeometry() as any).getCoordinates()[0]).toBeCloseTo(1113194.9, 0);

    const limited = new OGCApiFeatures({url: 'https://f.test/collections/roads', maxPages: 1});
    m.urls.length = 0;
    await limited.loadFeatures([1000000, 6000000, 1500000, 7000000], 100, p3857);
    expect(m.urls).toHaveLength(1);
    expect(limited.getFeatures()).toHaveLength(2);
  });
});

describe('WFS', () => {
  it('builds GetFeature URLs for 1.1.0 and 2.0.0', () => {
    const e = [100, 200, 300, 400];
    const v11 = new WFS({url: 'https://w.test/wfs', typeName: 'topp:states', maxFeatures: 10});
    expect(q(v11.getFeatureUrl(e, p3857))).toEqual({SERVICE: 'WFS', VERSION: '1.1.0', REQUEST: 'GetFeature', typeName: 'topp:states', outputFormat: 'application/json', srsName: 'EPSG:3857', maxFeatures: '10', bbox: '100,200,300,400,EPSG:3857'});
    const v2 = new WFS({url: 'https://w.test/wfs?x=1', typeNames: 'a,b', version: '2.0.0', count: 5, cql_filter: "name='x'", params: {sortBy: 'id'}, geometryName: 'geom'});
    const p = q(v2.getFeatureUrl(e, p3857));
    expect(p).toMatchObject({VERSION: '2.0.0', typeNames: 'a,b', count: '5', sortBy: 'id', x: '1'});
    expect(p.cql_filter).toBe("(name='x') AND BBOX(geom,100,200,300,400,'EPSG:3857')");
    expect(p.bbox).toBeUndefined();
    expect(q(v2.getFeatureUrl(undefined, p3857)).cql_filter).toBe("name='x'");
    const ll = new WFS({url: 'https://w.test/wfs', typeName: 't', srsName: 'EPSG:4326'});
    const [bx, by, bx2, by2] = [...transform([8, 47], 'EPSG:4326', 'EPSG:3857'), ...transform([9, 48], 'EPSG:4326', 'EPSG:3857')];
    const [lat0, lon0, lat1, lon1, crs] = q(ll.getFeatureUrl([bx, by, bx2, by2], p3857)).bbox.split(',');
    expect([lat0, lon0, lat1, lon1].map((v) => Math.round(+v * 1e6) / 1e6)).toEqual([47, 8, 48, 9]);
    expect(crs).toBe('EPSG:4326');
  });

  it('clamps world sized and oversized bboxes to the valid CRS range', () => {
    const world = [-40075016.7, -40075016.7, 40075016.7, 40075016.7];
    expect(q(new WFS({url: 'https://w.test/wfs', typeName: 't'}).getFeatureUrl(world, p3857)).bbox).toBe('-20037508.342789244,-20037508.342789244,20037508.342789244,20037508.342789244,EPSG:3857');
    const ll = q(new WFS({url: 'https://w.test/wfs', typeName: 't', srsName: 'EPSG:4326', version: '2.0.0'}).getFeatureUrl(world, p3857)).bbox.split(',').map(Number);
    expect(ll[0]).toBeCloseTo(-85.05, 1);
    expect(ll[1]).toBeCloseTo(-180, 5);
    expect(ll[2]).toBeCloseTo(85.05, 1);
    expect(ll[3]).toBeCloseTo(180, 5);
    const feats = q(new OGCApiFeatures({url: 'https://f.test/collections/c'}).getItemsUrl(world, p3857)).bbox.split(',').map(Number);
    expect(feats[0]).toBeCloseTo(-180, 5);
    expect(feats[2]).toBeCloseTo(180, 5);
    expect(feats[1]).toBeGreaterThanOrEqual(-90);
    expect(feats[3]).toBeLessThanOrEqual(90);
    const deg = q(new OGCApiFeatures({url: 'https://f.test/collections/c'}).getItemsUrl([-320, -100, 320, 100], p4326)).bbox;
    expect(deg).toBe('-180,-90,180,90');
  });

  it('reads GML output with the GML format', () => {
    const wfs = new WFS({url: 'https://w.test/wfs', typeName: 't', outputFormat: 'text/xml; subtype=gml/3.1.1'});
    expect(wfs.getFormat().getType()).toBe('xml');
  });

  it('pages with startIndex and reprojects the features', async () => {
    const f = (id: number) => ({type: 'Feature', id: 'f.' + id, properties: {}, geometry: {type: 'Point', coordinates: [10, 50]}});
    const m = mockFetch((url) => {
      const start = +(q(url).startIndex ?? 0);
      return {type: 'FeatureCollection', features: start === 0 ? [f(1), f(2)] : [f(3)]};
    });
    const s = new WFS({url: 'https://w.test/wfs', typeName: 't', version: '2.0.0', pageSize: 2, srsName: 'EPSG:4326'});
    await s.loadFeatures([1, 2, 3, 4], 1, p3857);
    expect(s.getFeatures()).toHaveLength(3);
    expect(m.urls.map((u) => q(u).startIndex)).toEqual(['0', '2']);
    expect(q(m.urls[0]).count).toBe('2');
    expect((s.getFeatures()[0].getGeometry() as any).getCoordinates()[0]).toBeCloseTo(1113194.9, 0);
  });

  it('reports non GeoJSON answers as load errors', async () => {
    mockFetch(() => '<ExceptionReport/>');
    const s = new WFS({url: 'https://w.test/wfs', typeName: 't'});
    const errors: any[] = [];
    s.on('featuresloaderror', (e) => errors.push(e.error));
    await s.loadFeatures([0, 0, 1, 1], 1, p3857);
    expect(errors[0].message).toMatch(/not valid GeoJSON/);
  });
});
