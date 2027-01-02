// The files are made with the official `flatgeobuf` package, which serves as the reference for the own decoder: it
// writes the features, and it reads the files back to show that the index built here is a FlatGeobuf index.
import * as flatbuffers from 'flatbuffers';
import {deserialize, serialize} from 'flatgeobuf/geojson';
import {Column} from 'flatgeobuf/lib/mjs/flat-geobuf/column.js';
import {Crs} from 'flatgeobuf/lib/mjs/flat-geobuf/crs.js';
import {Header} from 'flatgeobuf/lib/mjs/flat-geobuf/header.js';
import {fromByteBuffer} from 'flatgeobuf/lib/mjs/header-meta.js';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import GeoJSON from '../src/format/GeoJSON';
import FlatGeobuf from '../src/source/FlatGeobuf';
import {fromLonLat, get as getProjection, transformExtent} from '../src/proj';

const URL = 'https://p.test/points.fgb';
const PROJECTION = getProjection('EPSG:3857')!;
const WGS84 = getProjection('EPSG:4326')!;
const WORLD = [-180, -90, 180, 90];

const feature = (type: string, coordinates: unknown, properties: Record<string, any> = {}) => ({type: 'Feature', geometry: {type, coordinates}, properties});

/** Bounding box of a GeoJSON geometry. */
function bounds(geometry: any): number[] {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: any): void => {
    if (typeof c[0] !== 'number') return c.forEach(visit);
    box[0] = Math.min(box[0], c[0]);
    box[1] = Math.min(box[1], c[1]);
    box[2] = Math.max(box[2], c[0]);
    box[3] = Math.max(box[3], c[1]);
  };
  if (geometry.geometries) geometry.geometries.forEach((g: any) => visit(g.coordinates));
  else visit(geometry.coordinates);
  return box;
}

const union = (a: number[], b: number[]) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/**
 * A FlatGeobuf file with a spatial index (the writer of the package makes none): the features in the given order, which
 * should be spatial, below a packed R-tree with `nodeSize` children per node (0: no index).
 */
function indexed(features: any[], {nodeSize = 16, code = 4326} = {}): ArrayBuffer {
  const plain = serialize({type: 'FeatureCollection', features});
  const headerEnd = 12 + new DataView(plain.buffer, plain.byteOffset).getUint32(8, true);
  const meta = fromByteBuffer(new flatbuffers.ByteBuffer(plain.slice(8, headerEnd)));
  const data = plain.slice(headerEnd);

  const builder = new flatbuffers.Builder();
  const columns = (meta.columns ?? []).map((column) => {
    const name = builder.createString(column.name);
    Column.startColumn(builder);
    Column.addName(builder, name);
    Column.addType(builder, column.type);
    return Column.endColumn(builder);
  });
  const columnVector = Header.createColumnsVector(builder, columns);
  const boxes = features.map((f) => bounds(f.geometry));
  const envelope = Header.createEnvelopeVector(builder, boxes.reduce(union));
  const org = builder.createString('EPSG');
  Crs.startCrs(builder);
  Crs.addOrg(builder, org);
  Crs.addCode(builder, code);
  const crs = Crs.endCrs(builder);
  Header.startHeader(builder);
  Header.addEnvelope(builder, envelope);
  Header.addGeometryType(builder, meta.geometryType);
  Header.addColumns(builder, columnVector);
  Header.addFeaturesCount(builder, BigInt(features.length));
  Header.addIndexNodeSize(builder, nodeSize);
  Header.addCrs(builder, crs);
  builder.finishSizePrefixed(Header.endHeader(builder));
  const header = builder.asUint8Array();

  // leaves with the offsets of the features, then their parents up to the root; the root comes first in the file
  const levels: Array<Array<{box: number[]; offset: number}>> = [];
  if (nodeSize) {
    let offset = 0;
    const view = new DataView(data.buffer, data.byteOffset);
    levels.push(
      boxes.map((box) => {
        const leaf = {box, offset};
        offset += 4 + view.getUint32(offset, true);
        return leaf;
      }),
    );
    do {
      const below = levels[levels.length - 1];
      levels.push(Array.from({length: Math.ceil(below.length / nodeSize)}, (_, i) => ({box: below.slice(i * nodeSize, (i + 1) * nodeSize).map((n) => n.box).reduce(union), offset: i * nodeSize})));
    } while (levels[levels.length - 1].length > 1);
    // the offset of an inner node is the number of its first child
    let first = levels.reduce((sum, level) => sum + level.length, 0);
    for (let i = 0; i < levels.length; i++) {
      first -= levels[i].length;
      if (i + 1 < levels.length) for (const node of levels[i + 1]) node.offset += first;
    }
  }
  const nodes = [...levels].reverse().flat();
  const tree = new Uint8Array(nodes.length * 40);
  const view = new DataView(tree.buffer);
  nodes.forEach(({box, offset}, i) => {
    box.forEach((value, k) => view.setFloat64(i * 40 + 8 * k, value, true));
    view.setBigUint64(i * 40 + 32, BigInt(offset), true);
  });

  const file = new Uint8Array(8 + header.length + tree.length + data.length);
  file.set(plain.subarray(0, 8));
  file.set(header, 8);
  file.set(tree, 8 + header.length);
  file.set(data, 8 + header.length + tree.length);
  return file.buffer;
}

/** 4000 points in four clusters of 1000, at longitude 7, 8, 9 and 10. */
const POINTS = Array.from({length: 4000}, (_, i) => feature('Point', [7 + Math.floor(i / 1000) + (i % 1000) * 1e-5, 47], {number: i, name: `point ${i}`}));
const SAMPLE = indexed(POINTS);

/** A server which answers the range requests of the file. */
function mockServer(body = SAMPLE) {
  const ranges: Array<[number, number]> = [];
  vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
    if (String(input) !== URL) return new Response('not found', {status: 404});
    const [, start, end] = /bytes=(\d+)-(\d*)/.exec(new Headers(init?.headers).get('range')!)!;
    const stop = end ? Math.min(Number(end) + 1, body.byteLength) : body.byteLength;
    ranges.push([Number(start), stop]);
    return new Response(body.slice(Number(start), stop), {status: 206});
  });
  return ranges;
}

/** A view extent around the points at `lon` .. `lon + 0.02`. */
const around = (lon: number) => transformExtent([lon - 0.01, 46.99, lon + 0.02, 47.01], 'EPSG:4326', PROJECTION);

const numbers = (source: FlatGeobuf) => source.getFeatures().map((f) => f.get('number')).sort((a, b) => a - b);
const range = (from: number, to: number) => Array.from({length: to - from}, (_, i) => from + i);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('FlatGeobuf source', () => {
  it('is tested with files which the official reader reads', async () => {
    const found: number[] = [];
    for await (const f of deserialize(new Uint8Array(SAMPLE), {rect: {minX: 7.99, minY: 46.9, maxX: 8.0000151, maxY: 47.1}})) found.push(f.properties!.number as number);
    expect(found.sort()).toEqual([1000, 1001]);
  });

  it('reads the header', async () => {
    mockServer();
    const metadata = await new FlatGeobuf({url: URL}).getMetadata();
    expect(metadata.featureCount).toBe(4000);
    expect(metadata.geometryType).toBe('Point');
    expect(metadata.dataProjection.getCode()).toBe('EPSG:4326');
    expect(metadata.indexed).toBe(true);
    expect(metadata.header.columns.map((c) => c.name)).toEqual(['number', 'name']);
    expect(metadata.extent![0]).toBeCloseTo(7, 9);
  });

  it('loads only the chunks of the extent, and each of them once', async () => {
    const ranges = mockServer();
    const source = new FlatGeobuf({url: URL, chunkSize: 16});
    await source.loadFeatures(around(8), 1, PROJECTION);
    // the chunks of 16 which contain one of the points 1000 .. 1999
    expect(numbers(source)).toEqual(range(992, 2000));
    const found = source.getFeatureById(1500)!;
    expect(found.get('name')).toBe('point 1500');
    const coordinates = (found.getGeometry() as any).getCoordinates();
    coordinates.forEach((c: number, i: number) => expect(c).toBeCloseTo(fromLonLat([8.005, 47])[i], 6));
    expect(() => new GeoJSON().writeFeatures([found])).not.toThrow();

    const before = ranges.length;
    await source.loadFeatures(around(8.002), 1, PROJECTION);
    expect(ranges.length).toBe(before);
    await source.loadFeatures(around(10), 1, PROJECTION);
    expect(ranges.length).toBeGreaterThan(before);
    expect(numbers(source)).toEqual([...range(992, 2000), ...range(2992, 4000)]);
  });

  it('reads a small part of the file with few requests', async () => {
    // large enough that the first request does not bring the whole index
    const many = Array.from({length: 30000}, (_, i) => feature('Point', [7 + i * 1e-4, 47], {number: i}));
    const body = indexed(many);
    const ranges = mockServer(body);
    const source = new FlatGeobuf({url: URL});
    await source.loadFeatures(transformExtent([8.5, 46.9, 8.52, 47.1], 'EPSG:4326', PROJECTION), 1, PROJECTION);
    // chunks of 256, points 15000 .. 15200
    expect(numbers(source)).toEqual(range(14848, 15360));
    expect(ranges.length).toBeLessThanOrEqual(5);
    expect(ranges.reduce((sum, [start, end]) => sum + end - start, 0)).toBeLessThan(body.byteLength / 5);
  });

  it('loads at most `maxFeatures` per load, the nearest first', async () => {
    mockServer();
    const source = new FlatGeobuf({url: URL, chunkSize: 16, maxFeatures: 32});
    const wide = transformExtent([6.9, 46, 9.05, 48], 'EPSG:4326', PROJECTION);
    await source.loadFeatures(wide, 1, PROJECTION);
    // two chunks of the cluster at 8, which is nearest to the centre
    expect(source.getFeatures()).toHaveLength(32);
    expect(numbers(source).every((n) => n >= 992 && n < 2000)).toBe(true);
    // the load was truncated, so a smaller extent inside of it is requested again
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(source.getFeatureById(500)).not.toBeNull();
    expect(source.getFeatures()).toHaveLength(64);
  });

  it('finds the features of an extent for every size of the index', async () => {
    for (const count of [1, 2, 16, 17, 257, 300]) {
      const points = POINTS.slice(0, count);
      for (const nodeSize of [2, 16]) {
        const source = new FlatGeobuf({file: indexed(points, {nodeSize}), chunkSize: 1});
        await source.loadFeatures(WORLD, 1, WGS84);
        expect(numbers(source)).toEqual(range(0, count));
      }
    }
  });

  it('keeps the requested columns and uses an id column', async () => {
    const source = new FlatGeobuf({file: SAMPLE, columns: ['name'], idColumn: 'number'});
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(source.getFeatureById(5)!.get('name')).toBe('point 5');
    expect(source.getFeatureById(5)!.get('number')).toBeUndefined();
  });

  it('accepts a Blob', async () => {
    const source = new FlatGeobuf({file: new Blob([SAMPLE])});
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(source.getFeatureById(0)).not.toBeNull();
  });

  it('reads a file without an index as a whole', async () => {
    const plain = serialize({type: 'FeatureCollection', features: POINTS.slice(0, 100) as any});
    const source = new FlatGeobuf({file: plain.slice().buffer});
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(source.getFeatures()).toHaveLength(100);
    expect((await source.getMetadata()).indexed).toBe(false);
  });

  const line = [[7, 47], [7.1, 47], [7.1, 47.1]];
  const ring = [...line, line[0]];
  const hole = [[7.06, 47.02], [7.08, 47.02], [7.08, 47.04], [7.06, 47.02]];

  it.each([
    ['Point', line[0]],
    ['LineString', line],
    ['Polygon', [ring]],
    ['Polygon', [ring, hole]],
    ['MultiPoint', line],
    ['MultiLineString', [line, hole]],
    ['MultiPolygon', [[ring, hole], [hole]]],
  ])('reads %s geometries', async (type, coordinates) => {
    const source = new FlatGeobuf({file: indexed([feature(type, coordinates)])});
    await source.loadFeatures(WORLD, 1, WGS84);
    const geometry = source.getFeatures()[0].getGeometry() as any;
    expect(geometry.getType()).toBe(type);
    expect(geometry.getCoordinates()).toEqual(coordinates);
  });

  it('reads files with several geometry types, z and all kinds of attributes', async () => {
    const properties = {text: 'Zürich', integer: -7, real: 2.5, flag: true, object: {a: [1, 2]}};
    const source = new FlatGeobuf({file: indexed([feature('Point', [7, 47, 500], properties), feature('LineString', line, properties)])});
    await source.loadFeatures(WORLD, 1, WGS84);
    const [point, second] = [source.getFeatureById(0)!, source.getFeatureById(1)!];
    expect((point.getGeometry() as any).getCoordinates()).toEqual([7, 47, 500]);
    expect((second.getGeometry() as any).getType()).toBe('LineString');
    const {geometry, ...read} = point.getProperties();
    expect(read).toEqual(properties);
  });

  it('transforms out of the CRS of the file', async () => {
    const source = new FlatGeobuf({file: indexed([feature('Point', fromLonLat([8, 47]))], {code: 3857})});
    await source.loadFeatures([7, 46, 9, 48], 1, WGS84);
    const [lon, lat] = (source.getFeatures()[0].getGeometry() as any).getCoordinates();
    expect(lon).toBeCloseTo(8, 9);
    expect(lat).toBeCloseTo(47, 9);
  });

  it('reports what is no FlatGeobuf file, an unknown projection and a server without range requests', async () => {
    await expect(new FlatGeobuf({file: new ArrayBuffer(100)}).getMetadata()).rejects.toThrow(/not a FlatGeobuf file/);
    await expect(new FlatGeobuf({file: indexed(POINTS.slice(0, 2), {code: 99999})}).getMetadata()).rejects.toThrow(/EPSG:99999/);
    vi.stubGlobal('fetch', async () => new Response(SAMPLE.slice(0), {status: 200}));
    await expect(new FlatGeobuf({url: URL}).getMetadata()).rejects.toThrow(/range requests/);
  });

  describe('memory limit', () => {
    beforeEach(() => {
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('unloads the chunks which were left behind and loads them again on demand', async () => {
      // a cluster is estimated at 1.3 MiB: two fit into 3 MiB, the third does not
      const source = new FlatGeobuf({file: SAMPLE, chunkSize: 16, memoryLimit: 3});
      const load = (lon: number) => source.loadFeatures(around(lon), 1, PROJECTION);
      await load(7);
      await load(8);
      await load(7);
      vi.advanceTimersByTime(3000);
      await load(9);
      vi.advanceTimersByTime(2000);
      expect(source.getMemoryUsage()).toBeLessThanOrEqual(3);
      expect(source.getFeatureById(1500)).toBeNull();
      expect(source.getFeatureById(500)).not.toBeNull();
      expect(source.getFeatureById(2500)).not.toBeNull();

      vi.advanceTimersByTime(3000);
      await load(8);
      expect(source.getFeatureById(1500)).not.toBeNull();
    });
  });
});
