import {describe, expect, it} from 'vitest';
// @ts-expect-error jsdom comes without types
import {JSDOM} from 'jsdom';
import Feature from '../src/Feature';
import GPX from '../src/format/GPX';
import KML from '../src/format/KML';
import WKT from '../src/format/WKT';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../src/geom/geometries';
import {fromLonLat} from '../src/proj';
import Style, {CircleStyle, Fill, Stroke} from '../src/style/Style';

const coords = (f: Feature) => (f.getGeometry() as any).getCoordinates();

describe('WKT', () => {
  const format = new WKT();

  it('reads and writes every geometry type', () => {
    for (const text of [
      'POINT(1 2)',
      'LINESTRING(1 2,3 4)',
      'POLYGON((0 0,4 0,4 4,0 0),(1 1,2 1,2 2,1 1))',
      'MULTIPOINT((1 2),(3 4))',
      'MULTILINESTRING((1 2,3 4),(5 6,7 8))',
      'MULTIPOLYGON(((0 0,1 0,1 1,0 0)),((2 2,3 2,3 3,2 2)))',
      'GEOMETRYCOLLECTION(POINT(1 2),LINESTRING(1 2,3 4))',
      'POINT Z(1 2 3)',
      'LINESTRING Z(1 2 3,4 5 6)',
    ]) {
      expect(format.writeGeometry(format.readGeometry(text)!)).toBe(text);
    }
  });

  it('accepts the usual spellings', () => {
    expect((format.readGeometry('  point  z ( 1.5e1 -.5 3 ) ') as Point).getCoordinates()).toEqual([15, -0.5, 3]);
    expect((format.readGeometry('POINTZ(1 2 3)') as Point).getCoordinates()).toEqual([1, 2, 3]);
    expect((format.readGeometry('MULTIPOINT(1 2, 3 4)') as MultiPoint).getCoordinates()).toEqual([[1, 2], [3, 4]]);
    // M is not a height
    expect((format.readGeometry('POINT M(1 2 9)') as Point).getCoordinates()).toEqual([1, 2]);
    expect((format.readGeometry('POINT ZM(1 2 3 9)') as Point).getCoordinates()).toEqual([1, 2, 3]);
  });

  it('handles EMPTY, lists and collections', () => {
    expect(format.readGeometry('POINT EMPTY')).toBeNull();
    expect(format.readFeatures('')).toEqual([]);
    expect(format.readFeatures('POINT(1 2)\nPOINT(3 4);POINT(5 6)')).toHaveLength(3);
    expect(format.readFeatures('GEOMETRYCOLLECTION(POINT(1 2),POINT(3 4))')).toHaveLength(1);
    expect(new WKT({splitCollection: true}).readFeatures('GEOMETRYCOLLECTION(POINT(1 2),POINT(3 4))')).toHaveLength(2);
    expect(format.writeGeometry(new LineString([]))).toBe('LINESTRING EMPTY');
    expect(format.writeFeatures([new Feature(new Point([1, 2])), new Feature(new Point([3, 4]))])).toBe('GEOMETRYCOLLECTION(POINT(1 2),POINT(3 4))');
  });

  it('reports malformed text', () => {
    for (const text of ['CIRCLE(1 2 3)', 'POINT(1)', 'POINT(1 2', 'SRID=4326;POINT(1 2)', 'POINT(a b)']) {
      expect(() => format.readFeatures(text)).toThrow(/^WKT:/);
    }
  });

  it('reprojects between data and feature projection', () => {
    const options = {dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857'};
    const geometry = format.readGeometry('POINT Z(8 47 500)', options) as Point;
    const [x, y] = fromLonLat([8, 47]);
    expect(geometry.getCoordinates()).toEqual([x, y, 500]);
    expect(format.writeGeometry(geometry, {...options, decimals: 6})).toBe('POINT Z(8 47 500)');
    // the written geometry stays as it is
    expect(geometry.getCoordinates()).toEqual([x, y, 500]);
  });
});

const GPX_TEXT = `<?xml version="1.0"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="t">
  <wpt lat="46" lon="7"><ele>1600</ele><time>2026-07-01T08:00:00Z</time><name>Start &amp; end</name><link href="https://example.org"/></wpt>
  <rte><name>Plan</name><rtept lat="46" lon="7"/><rtept lat="46.1" lon="7.1"/></rte>
  <trk><name>Hike</name><type>walking</type>
    <trkseg><trkpt lat="46" lon="7"><ele>1600</ele><time>2026-07-01T08:00:00Z</time></trkpt><trkpt lat="46.01" lon="7.01"><ele>1700</ele></trkpt></trkseg>
    <trkseg><trkpt lat="46.02" lon="7.02"/><trkpt lat="46.03" lon="7.03"/></trkseg>
  </trk>
</gpx>`;

describe('GPX', () => {
  const format = new GPX();

  it('reads waypoints, routes and tracks', () => {
    const [wpt, rte, trk] = format.readFeatures(GPX_TEXT);
    expect(wpt.getGeometry()!.getType()).toBe('Point');
    expect(coords(wpt)).toEqual([7, 46, 1600]);
    expect(wpt.get('name')).toBe('Start & end');
    expect(wpt.get('time')).toBe('2026-07-01T08:00:00Z');
    expect(wpt.get('link')).toBe('https://example.org');
    expect(rte.getGeometry()!.getType()).toBe('LineString');
    expect(coords(rte)).toEqual([[7, 46], [7.1, 46.1]]);
    expect(trk.getGeometry()!.getType()).toBe('MultiLineString');
    expect(coords(trk)[0]).toEqual([[7, 46, 1600], [7.01, 46.01, 1700]]);
    expect(trk.getGeometry()!.get('times')).toEqual([['2026-07-01T08:00:00Z', undefined], [undefined, undefined]]);
  });

  it('keeps everything through a write and read in another projection', () => {
    const projection = {featureProjection: 'EPSG:3857'};
    const text = format.writeFeatures(format.readFeatures(GPX_TEXT, projection), {...projection, decimals: 7});
    const [wpt, rte, trk] = format.readFeatures(text);
    expect(coords(wpt)).toEqual([7, 46, 1600]);
    expect(wpt.get('name')).toBe('Start & end');
    expect(wpt.get('link')).toBe('https://example.org');
    expect(rte.get('name')).toBe('Plan');
    expect(trk.get('type')).toBe('walking');
    expect(coords(trk)[1]).toEqual([[7.02, 46.02], [7.03, 46.03]]);
    expect(trk.getGeometry()!.get('times')[0][0]).toBe('2026-07-01T08:00:00Z');
  });

  it('leaves polygons out and rejects other documents', () => {
    const text = format.writeFeatures([new Feature(new Polygon([[[0, 0], [1, 0], [1, 1], [0, 0]]])), new Feature(new MultiPoint([[1, 2], [3, 4]]))]);
    expect(format.readFeatures(text).map((f) => coords(f))).toEqual([[1, 2], [3, 4]]);
    expect(() => format.readFeatures('<kml/>')).toThrow(/gpx/);
  });
});

const KML_TEXT = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
  <name>Sample</name>
  <Style id="area"><LineStyle><color>ff0000ff</color><width>3</width></LineStyle><PolyStyle><color>8000ff00</color></PolyStyle></Style>
  <StyleMap id="map"><Pair><key>normal</key><styleUrl>#area</styleUrl></Pair></StyleMap>
  <Folder>
    <Placemark id="a"><name>Area</name><description><![CDATA[<b>bold</b>]]></description><styleUrl>#map</styleUrl>
      <ExtendedData><Data name="kind"><value>park</value></Data><Data name="geometry"><value>x</value></Data></ExtendedData>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>7,46,0 7.1,46,0 7.1,46.1,0 7,46,0</coordinates></LinearRing></outerBoundaryIs>
        <innerBoundaryIs><LinearRing><coordinates>7.04,46.02 7.06,46.02 7.06,46.04 7.04,46.02</coordinates></LinearRing></innerBoundaryIs></Polygon>
    </Placemark>
  </Folder>
  <Placemark><name>Summit</name><Point><altitudeMode>absolute</altitudeMode><extrude>1</extrude><coordinates> 7.65, 45.97, 4478 </coordinates></Point></Placemark>
  <Placemark><MultiGeometry><LineString><coordinates>1,2 3,4</coordinates></LineString><LineString><coordinates>5,6 7,8</coordinates></LineString></MultiGeometry></Placemark>
  <Placemark><MultiGeometry><Point><coordinates>1,2</coordinates></Point><LineString><coordinates>5,6 7,8</coordinates></LineString></MultiGeometry></Placemark>
  <Placemark><gx:Track><when>2026-01-01T00:00:00Z</when><when>2026-01-01T00:01:00Z</when><gx:coord>7 46 100</gx:coord><gx:coord>7.1 46.1 110</gx:coord></gx:Track></Placemark>
</Document></kml>`;

function checkKml(features: Feature[]) {
  const [area, summit, lines, mixed, track] = features;
  expect(features).toHaveLength(5);
  expect(area.getId()).toBe('a');
  expect(area.get('name')).toBe('Area');
  expect(area.get('description')).toBe('<b>bold</b>');
  expect(area.get('kind')).toBe('park');
  expect(area.getGeometry()).toBeInstanceOf(Polygon);
  expect(coords(area)).toHaveLength(2);
  const style = area.getStyle() as Style;
  expect(style.getStroke()!.getColor()).toEqual([255, 0, 0, 1]);
  expect(style.getStroke()!.getWidth()).toBe(3);
  expect(style.getFill()!.getColor()).toEqual([0, 255, 0, 0.502]);
  expect(coords(summit)).toEqual([7.65, 45.97, 4478]);
  expect(summit.getGeometry()!.get('altitudeMode')).toBe('absolute');
  expect(summit.getGeometry()!.get('extrude')).toBe(true);
  expect(summit.getStyle()).toBeNull();
  expect(lines.getGeometry()).toBeInstanceOf(MultiLineString);
  expect(mixed.getGeometry()).toBeInstanceOf(GeometryCollection);
  expect(coords(track)).toEqual([[7, 46, 100], [7.1, 46.1, 110]]);
  expect(track.getGeometry()!.get('times')).toEqual(['2026-01-01T00:00:00Z', '2026-01-01T00:01:00Z']);
}

describe('KML', () => {
  const format = new KML();

  it('reads placemarks, data and styles', () => {
    checkKml(format.readFeatures(KML_TEXT));
    expect(format.readName(KML_TEXT)).toBe('Sample');
  });

  it('reads a document of the browser parser', () => {
    const {DOMParser} = new JSDOM().window;
    checkKml(format.readFeatures(new DOMParser().parseFromString(KML_TEXT, 'application/xml')));
  });

  it('shares the style objects of the file and can ignore them', () => {
    const placemark = '<Placemark><styleUrl>#s</styleUrl><Point><coordinates>1,2</coordinates></Point></Placemark>';
    const text = `<kml><Document><Style id="s"><IconStyle><color>ff00ffff</color><scale>2</scale></IconStyle></Style>${placemark}${placemark}</Document></kml>`;
    const [a, b] = format.readFeatures(text);
    expect(a.getStyle()).toBe(b.getStyle());
    const image = (a.getStyle() as Style).getImage() as CircleStyle;
    expect(image.getRadius()).toBe(10);
    expect(image.getFill()!.getColor()).toEqual([255, 255, 0, 1]);
    expect(new KML({extractStyles: false}).readFeatures(text)[0].getStyle()).toBeNull();
  });

  it('keeps everything through a write and read in another projection', () => {
    const projection = {featureProjection: 'EPSG:3857'};
    const text = format.writeFeatures(format.readFeatures(KML_TEXT, projection), {...projection, decimals: 7});
    checkKml(format.readFeatures(text));
  });

  it('writes CSS colours and escapes text', () => {
    const feature = new Feature({geometry: new MultiPolygon([[[[0, 0], [1, 0], [1, 1], [0, 0]]]]), name: 'a<b>&"c"', count: 2});
    feature.setStyle(new Style({fill: new Fill({color: 'rgba(0, 0, 255, 0.5)'}), stroke: new Stroke({color: '#f00', width: 2})}));
    const text = format.writeFeatures([feature]);
    expect(text).toContain('<LineStyle><color>ff0000ff</color><width>2</width></LineStyle>');
    expect(text).toContain('<PolyStyle><color>80ff0000</color><fill>1</fill><outline>1</outline></PolyStyle>');
    const [read] = format.readFeatures(text);
    expect(read.get('name')).toBe('a<b>&"c"');
    expect(read.get('count')).toBe('2');
    feature.setStyle(new Style({fill: new Fill({color: 'red'})}));
    expect(format.writeFeatures([feature])).toContain('<color>ff0000ff</color><fill>1</fill><outline>0</outline>');
  });

  it('keeps a line without a height and a feature without geometry', () => {
    const text = format.writeFeatures([new Feature(new LineString([[1, 2], [3, 4]])), new Feature({name: 'nothing'})]);
    const [line, none] = format.readFeatures(text);
    expect(coords(line)).toEqual([[1, 2], [3, 4]]);
    expect(none.getGeometry()).toBeUndefined();
  });
});
