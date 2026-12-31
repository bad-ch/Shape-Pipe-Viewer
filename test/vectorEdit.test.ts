import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {LineString, Point, Polygon} from 'spv/geom/geometries';
import {closedRing, cloneFeatures, featureAt, History, insertVertex, moveVertex, partsOf, readGeoJSON, removeVertex, vertexCount, writeGeoJSON} from '../examples/vector-edit-geometry';
import {measure, type Heights} from '../examples/vector-edit-measure';

const square = () => new Polygon([closedRing([[0, 0], [10, 0], [10, 10], [0, 10]])]);
const identity = (c: number[]) => [c[0], c[1]];

describe('vector editing example', () => {
  it('keeps a ring closed when its first vertex moves or goes', () => {
    const polygon = square();
    const [ring] = partsOf(polygon);
    expect(vertexCount(ring)).toBe(4);
    moveVertex(ring, 0, [-5, -5]);
    expect(ring.coords[4]).toEqual([-5, -5]);
    expect(removeVertex(ring, 0)).toBe(true);
    expect(ring.coords[ring.coords.length - 1]).toEqual(ring.coords[0]);
    expect(ring.coords[ring.coords.length - 1]).not.toBe(ring.coords[0]);
  });

  it('refuses to make a geometry invalid', () => {
    const [ring] = partsOf(new Polygon([closedRing([[0, 0], [1, 0], [0, 1]])]));
    expect(removeVertex(ring, 1)).toBe(false);
    expect(removeVertex(partsOf(new LineString([[0, 0], [1, 1]]))[0], 0)).toBe(false);
    expect(removeVertex(partsOf(new Point([0, 0]))[0], 0)).toBe(false);
  });

  it('interpolates an inserted vertex, including its height', () => {
    const line = new LineString([[0, 0, 100], [10, 20, 200]]);
    expect(insertVertex(partsOf(line)[0], 0, 0.5)).toBe(1);
    expect(line.getCoordinates()[1]).toEqual([5, 10, 150]);
  });

  it('draws rings counterclockwise', () => {
    expect(closedRing([[0, 0], [0, 1], [1, 1]])).toEqual([[1, 1], [0, 1], [0, 0], [1, 1]]);
  });

  it('round trips the sample file', () => {
    const text = readFileSync(new URL('../examples/data/edit-sample.geojson', import.meta.url), 'utf8');
    const features = readGeoJSON(text);
    expect(features).toHaveLength(6);
    expect(JSON.parse(writeGeoJSON(cloneFeatures(features)))).toEqual(JSON.parse(text));
  });

  it('reports unusable input', () => {
    expect(() => readGeoJSON('{')).toThrow('not valid JSON');
    expect(() => readGeoJSON('{"type":"Topology"}')).toThrow('not a GeoJSON object');
    expect(() => readGeoJSON('{"type":"Point","coordinates":[2600000,1200000]}')).toThrow('longitude/latitude');
    expect(() => readGeoJSON('{"type":"LineString"}')).toThrow('invalid geometry');
  });

  it('keeps features with duplicate ids', () => {
    const f = '{"type":"Feature","id":1,"properties":{},"geometry":{"type":"Point","coordinates":[1,2]}}';
    expect(readGeoJSON(`{"type":"FeatureCollection","features":[${f},${f}]}`).map((x) => x.getId())).toEqual([1, undefined]);
  });

  it('prefers points over lines over polygons', () => {
    const features = readGeoJSON('{"type":"Point","coordinates":[0,0]}');
    const [point] = features;
    point.setGeometry(new Point([5, 0]));
    const line = point.clone();
    line.setGeometry(new LineString([[0, 0], [10, 0]]));
    const polygon = point.clone();
    polygon.setGeometry(square());
    const all = [point, line, polygon];
    expect(featureAt(all, [5, 1], [5, 1], identity, 2)).toBe(point);
    expect(featureAt(all, [9.5, 1], [9.5, 1], identity, 2)).toBe(line);
    expect(featureAt(all, [5, 6], [5, 6], identity, 2)).toBe(polygon);
    expect(featureAt(all, [50, 50], [50, 50], identity, 2)).toBeNull();
  });

  it('undoes and redoes', () => {
    const history = new History<number>(2);
    history.push(1);
    history.push(2);
    history.push(3);
    expect(history.undo(4)).toBe(3);
    expect(history.redo(3)).toBe(4);
    expect(history.undo(4)).toBe(3);
    expect(history.undo(3)).toBe(2);
    expect(history.canUndo).toBe(false);
  });
});

describe('measurements of the vector editing example', () => {
  // at the equator a Web Mercator unit east is a metre on the ground
  const slope: Heights = {at: (x) => 0.75 * x, spacing: 10};
  const east = new LineString([[0, 0], [1000, 0]]);
  const north = new LineString([[0, 0], [0, 1000]]);

  it('measures planar distances on the ellipsoid', () => {
    expect(measure(east)!.length!.planar).toBeCloseTo(1000, 1);
    expect(measure(north)!.length!.planar).toBeCloseTo(993.3, 0);
    // at 60° north Web Mercator stretches lengths by two
    const y = 8399737.89;
    expect(measure(new LineString([[0, y], [1000, y]]))!.length!.planar).toBeCloseTo(501.3, 0);
    expect(measure(new Point([0, 0]))).toBeNull();
  });

  it('follows the slope of the terrain', () => {
    expect(measure(east, slope)!.length!.terrain).toBeCloseTo(1250, 0);
    expect(measure(north, slope)!.length!.terrain).toBeCloseTo(993.3, 0);
    const {area, perimeter} = measure(new Polygon([closedRing([[0, 0], [1000, 0], [1000, 1000], [0, 1000]])]), slope)!;
    expect(area!.planar).toBeCloseTo(993306, -1);
    expect(area!.terrain! / area!.planar).toBeCloseTo(1.25, 4);
    expect(perimeter!.terrain!).toBeGreaterThan(perimeter!.planar);
  });

  it('leaves out holes', () => {
    const square = (min: number, max: number) => closedRing([[min, min], [max, min], [max, max], [min, max]]);
    const ring = measure(new Polygon([square(0, 1000), square(250, 750)]), slope)!;
    expect(ring.area!.planar / measure(new Polygon([square(0, 1000)]))!.area!.planar).toBeCloseTo(0.75, 4);
    expect(ring.area!.terrain! / ring.area!.planar).toBeCloseTo(1.25, 4);
  });

  it('gives no terrain value without heights', () => {
    const unknown: Heights = {at: () => NaN, spacing: 10};
    expect(measure(east, unknown)!.length!.terrain).toBeUndefined();
  });
});
