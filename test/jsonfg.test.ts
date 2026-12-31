// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import proj4 from 'proj4';
import * as THREE from 'three';
import {beforeAll, describe, expect, it} from 'vitest';
import Feature from '../src/Feature';
import JSONFG from '../src/format/JSONFG';
import GeoJSON from '../src/format/GeoJSON';
import {CircularString, CompoundCurve, CurvePolygon, linearizeArcs, MultiCurve, MultiSurface} from '../src/geom/curves';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../src/geom/geometries';
import {MultiPolyhedron, MultiPrism, Polyhedron, Prism} from '../src/geom/solids';
import Vector3DLayer from '../src/layer/Vector3D';
import OlMap from '../src/Map';
import {fromLonLat} from '../src/proj';
import {register} from '../src/proj/proj4';
import VectorSource from '../src/source/Vector';
import Style, {Fill} from '../src/style/Style';
import View from '../src/View';

beforeAll(() => {
  proj4.defs('EPSG:2056', '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.439583333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs');
  register(proj4);
});

const sample = () => readFileSync('examples/data/sample-jsonfg.json', 'utf8');
const CRS = 'http://www.opengis.net/def/crs/';
const CONF = 'http://www.opengis.net/spec/json-fg-1/1.0/conf/';
const coords = (g: unknown) => (g as any).getCoordinates();

describe('linearizeArcs', () => {
  it('follows the circle through three points and keeps them', () => {
    const line = linearizeArcs([[10, 0], [0, 10], [-10, 0]]);
    expect(line.length).toBe(1 + 180 / 4 + 1); // two halves of 90°, each rounded up to 23 segments
    for (const [x, y] of line) expect(Math.hypot(x, y)).toBeCloseTo(10, 9);
    expect(line).toContainEqual([0, 10]);
    expect(line[line.length - 1]).toEqual([-10, 0]);
    expect(Math.min(...line.map((c) => c[1]))).toBeCloseTo(0, 9);
  });

  it('goes the way of the middle point', () => {
    const clockwise = linearizeArcs([[-10, 0], [0, 10], [10, 0]]);
    expect(Math.min(...clockwise.map((c) => c[1]))).toBeCloseTo(0, 9);
    const long = linearizeArcs([[10, 0], [-10, 0], [0, -10]]);
    expect(Math.max(...long.map((c) => c[1]))).toBeCloseTo(10, 1);
  });

  it('closes a circle, keeps straight points straight and interpolates heights', () => {
    const circle = linearizeArcs([[5, 0], [0, 5], [-5, 0], [0, -5], [5, 0]]);
    expect(circle).toHaveLength(93);
    expect(circle[circle.length - 1]).toEqual([5, 0]);
    expect(linearizeArcs([[0, 0], [1, 1], [2, 2]])).toEqual([[0, 0], [1, 1], [2, 2]]);
    const rising = linearizeArcs([[10, 0, 0], [0, 10, 50], [-10, 0, 80]]);
    expect(rising.find((c) => Math.abs(c[0]) < 1e-9)![2]).toBe(50);
    expect(rising[1][2]).toBeGreaterThan(0);
    expect(rising[1][2]).toBeLessThan(5);
  });
});

describe('JSONFG', () => {
  const format = new JSONFG();

  it('reads every geometry type of the sample', () => {
    const features = format.readFeatures(sample(), {featureProjection: 'EPSG:3857'});
    const classes = [
      Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection, CircularString, CircularString,
      CompoundCurve, CurvePolygon, MultiCurve, MultiSurface, Prism, Prism, Prism, MultiPrism, Polyhedron, MultiPolyhedron,
    ];
    expect(features.map((f) => f.getGeometry()!.constructor.name)).toEqual(classes.map((c) => c.name));
    expect(features[0].get('featureType')).toBe('point');
    expect(features[13].get('time')).toEqual({interval: ['2026-03-01', '..']});
    // reprojected from LV95: around the Grosses Moos, with the heights kept
    const [x, y] = fromLonLat([7.11, 46.99]);
    for (const f of features) {
      const extent = f.getGeometry()!.getExtent();
      expect(Math.abs(extent[0] - x)).toBeLessThan(3000);
      expect(Math.abs(extent[1] - y)).toBeLessThan(3000);
    }
    expect(coords(features[2].getGeometry())[1]).toHaveLength(2); // the measure is gone
    const [wall] = (features[14].getGeometry() as Prism).getGeometries();
    expect(coords(wall)[0][0].map((c: number[]) => c[2])).toEqual([429, 429, 469, 469, 429]);
  });

  it('writes the sample as it was read', () => {
    const lv95 = new JSONFG({dataProjection: 'EPSG:2056', fallback: false});
    const read = lv95.readFeatures(sample(), {featureProjection: 'EPSG:3857'});
    const written = lv95.writeFeaturesObject(read, {featureProjection: 'EPSG:3857', decimals: 2});
    const original = JSON.parse(sample());
    expect(written.coordRefSys).toBe(`${CRS}EPSG/0/2056`);
    original.features.forEach((f: any, i: number) => {
      // measures are dropped
      if (f.place.measures) return;
      const {prisms, ...place} = f.place;
      expect(written.features[i].place).toMatchObject(prisms ? {...place, prisms: expect.any(Array)} : place);
    });
    expect(written.conformsTo.sort()).toEqual(['circular-arcs', 'core', 'polyhedra', 'prisms', 'types-schemas'].map((c) => CONF + c));
  });

  it('writes curves and solids to place, in WGS 84 by default, with a GeoJSON stand-in', () => {
    const read = format.readFeatures(sample(), {featureProjection: 'EPSG:3857'});
    const written = format.writeFeaturesObject(read, {featureProjection: 'EPSG:3857'});
    expect(written.coordRefSys).toBeUndefined();
    expect(written.links).toEqual([{rel: 'profile', href: 'http://www.opengis.net/def/profile/OGC/0/jsonfg-plus'}]);
    const [point, , , , , , , arc, , , curvePolygon, , , mast, , , towers, house] = written.features;
    // simple geometries in CRS84 are plain GeoJSON
    expect(point.geometry.type).toBe('Point');
    expect(point.place).toBeUndefined();
    expect(arc.place.type).toBe('CircularString');
    expect(arc.place.coordinates).toHaveLength(5);
    expect(arc.geometry.type).toBe('LineString');
    expect(curvePolygon.geometry.type).toBe('Polygon');
    expect(mast.geometry.type).toBe('Point');
    expect(towers.place.prisms).toHaveLength(3);
    expect(towers.geometry.type).toBe('GeometryCollection');
    expect(house.geometry.type).toBe('MultiPolygon');
    // and a GeoJSON reader gets all of it
    expect(new GeoJSON().readFeatures(written)).toHaveLength(19);
    // what JSON-FG reads back is the curve again
    expect(format.readFeatures(written)[7].getGeometry()).toBeInstanceOf(CircularString);
  });

  it('takes the axis order from the CRS', () => {
    const read = (coordRefSys: unknown, coordinates: number[], featureProjection?: string) =>
      coords(format.readFeatures({type: 'Feature', coordRefSys, geometry: null, place: {type: 'Point', coordinates}, properties: null}, {featureProjection})[0].getGeometry());
    expect(read(`${CRS}OGC/0/CRS84`, [7, 46])).toEqual([7, 46]);
    expect(read('[OGC:CRS84]', [7, 46])).toEqual([7, 46]);
    expect(read(`${CRS}EPSG/0/4326`, [46, 7])).toEqual([7, 46]);
    expect(read({type: 'Reference', href: `${CRS}EPSG/0/4979`, epoch: 2020}, [46, 7, 500])).toEqual([7, 46, 500]);
    const [lon, lat] = read([`${CRS}EPSG/0/2056`, `${CRS}EPSG/0/5728`], [2600000, 1200000], 'EPSG:4326');
    // without a feature projection the coordinates stay those of the file
    expect(read(`${CRS}EPSG/0/2056`, [2600000, 1200000])).toEqual([2600000, 1200000]);
    expect(lon).toBeCloseTo(7.4386, 3);
    expect(lat).toBeCloseTo(46.9511, 3);
    const written = new JSONFG({dataProjection: 'EPSG:4326'}).writeFeatureObject(new Feature(new Point([7, 46])), {dataProjection: 'EPSG:3857'});
    expect(written.coordRefSys).toBe(`${CRS}EPSG/0/3857`);
  });

  it('falls back to geometry and reports what it cannot read', () => {
    const geometry = {type: 'Point', coordinates: [7, 46]};
    const unknownType = {type: 'Feature', geometry, place: {type: 'Teapot'}, properties: {}};
    expect(coords(format.readFeatures(unknownType)[0].getGeometry())).toEqual([7, 46]);
    const unknownCrs = {type: 'Feature', geometry, coordRefSys: `${CRS}EPSG/0/999999`, place: {type: 'Point', coordinates: [1, 2]}, properties: {}};
    expect(coords(format.readFeatures(unknownCrs)[0].getGeometry())).toEqual([7, 46]);
    expect(() => format.readFeatures({...unknownCrs, geometry: null})).toThrow(/coordRefSys/);
  });

  it('keeps curves through clone and transform, and drops the definition of edited ones', () => {
    const curve = format.readGeometry({type: 'CircularString', coordinates: [[1, 0], [0, 1], [-1, 0]]}) as CircularString;
    const moved = curve.clone() as CircularString;
    moved.transform('EPSG:4326', 'EPSG:3857');
    expect(curve.getControlPoints()![0]).toEqual([1, 0]);
    expect(moved.getControlPoints()![0]).toEqual(fromLonLat([1, 0]));
    expect(coords(moved)[0]).toEqual(fromLonLat([1, 0]));
    curve.setCoordinates([[0, 0], [1, 1]]);
    expect(format.writeFeatureObject(new Feature(curve)).geometry).toEqual({type: 'LineString', coordinates: [[0, 0], [1, 1]]});
  });
});

describe('solids in Vector3DLayer', () => {
  it('draws vertical walls and makes one solid of each', () => {
    const view = new View({center: [0, 0], zoom: 15, projection: 'EPSG:3857'});
    const map = new OlMap({controls: [], interactions: [], view});
    const source = new VectorSource();
    const layer = new Vector3DLayer({source, style: new Style({fill: new Fill({color: '#f00'})})});
    layer.attachToScene(map);
    const prism = new Prism(new Polygon([[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]), 0, 20);
    source.addFeature(new Feature(prism));
    layer.renderScene({time: 0, map, viewState: view.getState(), size: [800, 600], pixelRatio: 1, origin: map.getOrigin(), verticalScale: 1, unitScale: 1, extent: [-100, -100, 100, 100]} as any);
    const meshes: THREE.Mesh[] = [];
    map.getSceneRoot().traverse((o: any) => o.isMesh && meshes.push(o));
    expect(meshes).toHaveLength(1);
    // floor, roof and four walls, two triangles each
    expect(meshes[0].geometry.getAttribute('position').count).toBe(6 * 2 * 3);
    expect(meshes[0].userData.solids).toEqual([{start: 0, count: 36}]);
  });
});
