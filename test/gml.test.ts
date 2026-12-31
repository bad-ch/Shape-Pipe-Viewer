import {readFileSync} from 'node:fs';
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import proj4 from 'proj4';
// @ts-expect-error jsdom comes without types
import {JSDOM} from 'jsdom';
import Feature from '../src/Feature';
import GML from '../src/format/GML';
import {CircularString, CompoundCurve, CurvePolygon, MultiCurve, MultiSurface} from '../src/geom/curves';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../src/geom/geometries';
import {MultiPolyhedron, Polyhedron} from '../src/geom/solids';
import {fromLonLat, get as getProjection} from '../src/proj';
import {register} from '../src/proj/proj4';
import WFS from '../src/source/WFS';
import {mockFetch} from './ogc-helpers';

beforeAll(() => {
  proj4.defs('EPSG:2056', '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.439583333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs');
  register(proj4);
});
afterEach(() => vi.unstubAllGlobals());

const NS = 'xmlns:gml="http://www.opengis.net/gml/3.2"';
const coords = (g: unknown) => (g as any).getCoordinates();
const geometry = (xml: string) => new GML().readGeometry(`<x ${NS}>${xml}</x>`.replace(/^<x [^>]*>|<\/x>$/g, ''));
const square = '0 0 4 0 4 4 0 4 0 0';
const ring = (list: string) => `<gml:LinearRing><gml:posList>${list}</gml:posList></gml:LinearRing>`;
const polygon = (list: string) => `<gml:Polygon><gml:exterior>${ring(list)}</gml:exterior></gml:Polygon>`;

/** Like a WFS 2.0 response of MapServer. */
const WFS_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:ms="http://mapserver.gis.umn.edu/mapserver" ${NS} xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <wfs:boundedBy><gml:Envelope srsName="urn:ogc:def:crs:EPSG::2056"><gml:lowerCorner>2600000 1200000</gml:lowerCorner><gml:upperCorner>2600100 1200100</gml:upperCorner></gml:Envelope></wfs:boundedBy>
  <wfs:member>
    <ms:LCSF gml:id="LCSF.1">
      <gml:boundedBy><gml:Envelope srsName="urn:ogc:def:crs:EPSG::2056"><gml:lowerCorner>0 0</gml:lowerCorner><gml:upperCorner>1 1</gml:upperCorner></gml:Envelope></gml:boundedBy>
      <ms:msGeometry>
        <gml:Polygon gml:id="LCSF.1.1" srsName="urn:ogc:def:crs:EPSG::2056">
          <gml:exterior><gml:LinearRing><gml:posList srsDimension="2">2600000 1200000 2600100 1200000 2600100 1200100 2600000 1200000</gml:posList></gml:LinearRing></gml:exterior>
          <gml:interior><gml:LinearRing><gml:posList>2600060 1200020 2600080 1200020 2600080 1200040 2600060 1200020</gml:posList></gml:LinearRing></gml:interior>
        </gml:Polygon>
      </ms:msGeometry>
      <ms:Art>Gebaeude</ms:Art>
      <ms:note xsi:nil="true"/>
      <ms:tag>a</ms:tag><ms:tag>b</ms:tag>
      <ms:owner><ms:name>Muster &amp; Co</ms:name></ms:owner>
    </ms:LCSF>
  </wfs:member>
</wfs:FeatureCollection>`;

describe('GML reading', () => {
  it('reads a WFS response', () => {
    const [f, ...rest] = new GML().readFeatures(WFS_RESPONSE);
    expect(rest).toEqual([]);
    expect(f.getId()).toBe('LCSF.1');
    expect(f.getGeometryName()).toBe('msGeometry');
    expect(f.getGeometry()).toBeInstanceOf(Polygon);
    expect(coords(f.getGeometry())).toHaveLength(2);
    expect(coords(f.getGeometry())[0][0]).toEqual([2600000, 1200000]);
    expect(f.get('Art')).toBe('Gebaeude');
    expect(f.get('note')).toBeNull();
    expect(f.get('tag')).toEqual(['a', 'b']);
    expect(f.get('owner')).toEqual({name: 'Muster & Co'});
    expect(f.get('boundedBy')).toBeUndefined();
    expect(new GML().readProjection(WFS_RESPONSE)).toBe(getProjection('EPSG:2056'));
    const {DOMParser} = new JSDOM().window;
    expect(new GML().readFeatures(new DOMParser().parseFromString(WFS_RESPONSE, 'application/xml'))[0].get('Art')).toBe('Gebaeude');
  });

  it('reads GML 2', () => {
    const text = `<wfs:FeatureCollection xmlns:gml="http://www.opengis.net/gml"><gml:boundedBy><gml:Box srsName="EPSG:4326"><gml:coordinates>0,0 1,1</gml:coordinates></gml:Box></gml:boundedBy>
      <gml:featureMember><t:road fid="road.1" xmlns:t="t">
        <t:geom><gml:LineString srsName="http://www.opengis.net/gml/srs/epsg.xml#4326"><gml:coordinates>7,46 7.1,46.1</gml:coordinates></gml:LineString></t:geom>
      </t:road></gml:featureMember>
      <gml:featureMember><t:area fid="area.1" xmlns:t="t">
        <t:geom><gml:Polygon><gml:outerBoundaryIs><gml:LinearRing><gml:coord><gml:X>0</gml:X><gml:Y>0</gml:Y></gml:coord><gml:coord><gml:X>1</gml:X><gml:Y>0</gml:Y></gml:coord><gml:coord><gml:X>0</gml:X><gml:Y>0</gml:Y></gml:coord></gml:LinearRing></gml:outerBoundaryIs></gml:Polygon></t:geom>
      </t:area></gml:featureMember></wfs:FeatureCollection>`;
    const [road, area] = new GML().readFeatures(text);
    expect(road.getId()).toBe('road.1');
    expect(coords(road.getGeometry())).toEqual([[7, 46], [7.1, 46.1]]);
    expect(coords(area.getGeometry())).toEqual([[[0, 0], [1, 0], [0, 0]]]);
  });

  it('takes the axis order from the spelling of srsName, or from the option', () => {
    const point = (srsName: string, options = {}) => coords(new GML(options).readGeometry(`<gml:Point ${NS} srsName="${srsName}"><gml:pos>46 7</gml:pos></gml:Point>`));
    expect(point('urn:ogc:def:crs:EPSG::4326')).toEqual([7, 46]);
    expect(point('urn:x-ogc:def:crs:EPSG:4326')).toEqual([7, 46]);
    expect(point('http://www.opengis.net/def/crs/EPSG/0/4326')).toEqual([7, 46]);
    expect(point('urn:ogc:def:crs:OGC:1.3:CRS84')).toEqual([46, 7]);
    expect(point('EPSG:4326')).toEqual([46, 7]);
    expect(point('EPSG:4326', {axisOrder: 'yx'})).toEqual([7, 46]);
    expect(() => point('urn:ogc:def:crs:EPSG::999999')).toThrow(/srsName/);
  });

  it('reads simple geometries and collections', () => {
    expect(geometry(`<gml:Point ${NS}><gml:pos>1 2 3</gml:pos></gml:Point>`)!).toBeInstanceOf(Point);
    expect(coords(geometry(`<gml:LineString ${NS} srsDimension="3"><gml:posList>1 2 3 4 5 6</gml:posList></gml:LineString>`))).toEqual([[1, 2, 3], [4, 5, 6]]);
    const points = geometry(`<gml:MultiPoint ${NS}><gml:pointMember><gml:Point><gml:pos>1 2</gml:pos></gml:Point></gml:pointMember><gml:pointMember><gml:Point><gml:pos>3 4</gml:pos></gml:Point></gml:pointMember></gml:MultiPoint>`);
    expect(points).toBeInstanceOf(MultiPoint);
    const collection = geometry(`<gml:MultiGeometry ${NS}><gml:geometryMember>${polygon(square)}</gml:geometryMember></gml:MultiGeometry>`);
    expect(collection).toBeInstanceOf(GeometryCollection);
    expect(geometry(`<gml:MultiSurface ${NS}><gml:surfaceMember>${polygon(square)}</gml:surfaceMember></gml:MultiSurface>`)).toBeInstanceOf(MultiPolygon);
  });

  it('reads arcs, circles, surfaces with curved rings and solids', () => {
    const circle = geometry(`<gml:Curve ${NS}><gml:segments><gml:Circle><gml:posList>10 0 0 10 -10 0</gml:posList></gml:Circle></gml:segments></gml:Curve>`) as CircularString;
    expect(circle).toBeInstanceOf(CircularString);
    expect(circle.getControlPoints()).toHaveLength(5);
    for (const [x, y] of circle.getCoordinates()) expect(Math.hypot(x, y)).toBeCloseTo(10, 9);
    expect(Math.min(...circle.getCoordinates().map((c) => c[1]))).toBeCloseTo(-10, 9);
    const compound = geometry(`<gml:CompositeCurve ${NS}>
      <gml:curveMember><gml:LineString><gml:posList>0 0 1 0</gml:posList></gml:LineString></gml:curveMember>
      <gml:curveMember><gml:Curve><gml:segments><gml:ArcString><gml:posList>1 0 2 1 1 2</gml:posList></gml:ArcString></gml:segments></gml:Curve></gml:curveMember>
    </gml:CompositeCurve>`);
    expect(compound).toBeInstanceOf(CompoundCurve);
    // an arc used backwards
    const reversed = geometry(`<gml:OrientableCurve ${NS} orientation="-"><gml:baseCurve><gml:Curve><gml:segments><gml:Arc><gml:posList>1 0 0 1 -1 0</gml:posList></gml:Arc></gml:segments></gml:Curve></gml:baseCurve></gml:OrientableCurve>`) as CircularString;
    expect(reversed.getControlPoints()![0]).toEqual([-1, 0]);
    const curved = geometry(`<gml:Surface ${NS}><gml:patches><gml:PolygonPatch><gml:exterior><gml:Ring><gml:curveMember>
      <gml:Curve><gml:segments><gml:ArcString><gml:posList>-1 0 0 1 1 0</gml:posList></gml:ArcString><gml:LineStringSegment><gml:posList>1 0 -1 0</gml:posList></gml:LineStringSegment></gml:segments></gml:Curve>
    </gml:curveMember></gml:Ring></gml:exterior></gml:PolygonPatch></gml:patches></gml:Surface>`);
    expect(curved).toBeInstanceOf(CurvePolygon);
    const solid = geometry(`<gml:Solid ${NS} srsDimension="3"><gml:exterior><gml:Shell>
      <gml:surfaceMember xlink:href="#floor"/>
      <gml:surfaceMember><gml:Polygon gml:id="floor"><gml:exterior>${ring('0 0 0 1 0 0 1 1 0 0 0 0')}</gml:exterior></gml:Polygon></gml:surfaceMember>
    </gml:Shell></gml:exterior></gml:Solid>`) as Polyhedron;
    expect(solid).toBeInstanceOf(Polyhedron);
    expect(solid.getShells()[0]).toHaveLength(2);
  });

  it('turns surfaces and curves of negative orientation round', () => {
    const turned = geometry(`<gml:OrientableSurface ${NS} orientation="-"><gml:baseSurface>${polygon(square)}</gml:baseSurface></gml:OrientableSurface>`);
    expect(coords(turned)[0]).toEqual([[0, 0], [0, 4], [4, 4], [4, 0], [0, 0]]);
  });

  it('reads the sample of the example', () => {
    const features = new GML().readFeatures(readFileSync('examples/data/sample-gml.gml', 'utf8'));
    expect(features.map((f) => f.getGeometry()!.constructor.name)).toEqual([
      'Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection', 'CircularString', 'CircularString',
      'CompoundCurve', 'CurvePolygon', 'MultiSurface', 'Polyhedron', 'Polyhedron', 'MultiPolyhedron',
    ]);
    expect((features[13].getGeometry() as Polyhedron).getShells()).toHaveLength(2);
    expect(features.every((f) => f.get('name') && f.get('featureType'))).toBe(true);
  });

  it('reprojects, and reports exception reports and unknown parts', () => {
    const [f] = new GML().readFeatures(WFS_RESPONSE, {featureProjection: 'EPSG:3857'});
    const [x, y] = fromLonLat([7.4386, 46.9511]);
    expect(Math.abs(coords(f.getGeometry())[0][0][0] - x)).toBeLessThan(200);
    expect(Math.abs(coords(f.getGeometry())[0][0][1] - y)).toBeLessThan(200);
    expect(() => new GML().readFeatures('<ows:ExceptionReport xmlns:ows="o"><ows:Exception><ows:ExceptionText>No such type</ows:ExceptionText></ows:Exception></ows:ExceptionReport>')).toThrow(/No such type/);
    expect(() => geometry(`<gml:Curve ${NS}><gml:segments><gml:Bezier/></gml:segments></gml:Curve>`)).toThrow(/Bezier/);
    expect(new GML().readFeatures(`<wfs:FeatureCollection xmlns:wfs="w" numberReturned="0"/>`)).toEqual([]);
  });
});

describe('GML writing', () => {
  const format = new GML();
  const shell = [[[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 0, 0]]], [[[0, 0, 0], [1, 1, 0], [0, 0, 1], [0, 0, 0]]]];
  const arc = () => new CircularString([[1, 0], [0, 1], [-1, 0]]);
  const curve = () => new CompoundCurve([new LineString([[-2, 0], [1, 0]]), arc()]);
  const closed = () => new CompoundCurve([arc(), new LineString([[-1, 0], [1, 0]])]);
  const rings = [[[0, 0], [4, 0], [4, 4], [0, 0]], [[2, 1], [3, 1], [3, 2], [2, 1]]];

  it('reads back every geometry type it writes', () => {
    const all = [
      new Point([1, 2]), new LineString([[1, 2], [3, 4]]), new Polygon(rings), new MultiPoint([[1, 2], [3, 4]]),
      new MultiLineString([[[1, 2], [3, 4]]]), new MultiPolygon([rings]), new GeometryCollection([new Point([1, 2])]),
      arc(), curve(), new CurvePolygon([closed()]), new MultiCurve([arc(), curve()]), new MultiSurface([new CurvePolygon([closed()]), new Polygon(rings)]),
      new Polyhedron([shell]), new MultiPolyhedron([[shell], [shell]]),
    ];
    const read = format.readFeatures(format.writeFeatures(all.map((g) => new Feature(g))));
    expect(read.map((f) => f.getGeometry()!.constructor.name)).toEqual(all.map((g) => g.constructor.name));
    read.forEach((f, i) => expect(coords(f.getGeometry())).toEqual(coords(all[i])));
  });

  it('writes ids, properties and the axis order of the CRS', () => {
    const feature = new Feature({geometry: new Point([7, 46, 500]), 'long name': 'a<b', count: 2, none: null, list: ['x', 'y'], nested: {a: 'b'}});
    feature.setId(7);
    const text = format.writeFeatures([feature]);
    expect(text).toContain('gml:id="f.7"');
    expect(text).toContain('srsName="urn:ogc:def:crs:OGC:1.3:CRS84"');
    expect(text).toContain('<gml:pos srsDimension="3">7 46 500</gml:pos>');
    const [read] = format.readFeatures(text);
    expect(read.get('long_name')).toBe('a<b');
    expect(read.get('count')).toBe('2');
    expect(read.get('none')).toBeNull();
    expect(read.get('list')).toEqual(['x', 'y']);
    expect(read.get('nested')).toEqual({a: 'b'});
    const projected = format.writeGeometry(new Point(fromLonLat([7, 46])), {featureProjection: 'EPSG:3857', dataProjection: 'EPSG:2056', decimals: 0});
    expect(projected).toContain('srsName="urn:ogc:def:crs:EPSG::2056"');
    // every geometry element has its own id
    const ids = [...format.writeFeatures([new Feature(new MultiPolyhedron([[shell]]))]).matchAll(/gml:id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('WFS with GML', () => {
  it('reads GML output', async () => {
    const m = mockFetch(() => WFS_RESPONSE);
    const source = new WFS({url: 'https://w.test/wfs', typeName: 'ms:LCSF', version: '2.0.0', outputFormat: 'application/gml+xml; version=3.2', srsName: 'EPSG:2056', strategy: () => [[-Infinity, -Infinity, Infinity, Infinity]]});
    expect(source.getFormat()).toBeInstanceOf(GML);
    await source.loadFeatures([0, 0, 1, 1], 1, getProjection('EPSG:3857')!);
    expect(m.urls[0]).toContain('outputFormat=application%2Fgml%2Bxml');
    const [f] = source.getFeatures();
    expect(f.getId()).toBe('LCSF.1');
    expect(coords(f.getGeometry())[0][0][0]).toBeGreaterThan(800000);
  });
});
