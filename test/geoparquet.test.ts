import {parquetWriteBuffer} from 'hyparquet-writer';
import {afterEach, describe, expect, it, vi} from 'vitest';
import GeoJSON from '../src/format/GeoJSON';
import GeoParquet from '../src/source/GeoParquet';
import {fromLonLat, get as getProjection, transformExtent} from '../src/proj';

const URL = 'https://p.test/points.parquet';
const ROWS = 2000;
const PROJECTION = getProjection('EPSG:3857')!;

/** Four row groups of 2000 points each, at longitude 7, 8, 9 and 10. */
function sample({geo = {}, statistics = true}: {geo?: object; statistics?: boolean} = {}): ArrayBuffer {
  const points = Array.from({length: 4 * ROWS}, (_, i) => [7 + Math.floor(i / ROWS) + (i % ROWS) * 1e-5, 47]);
  const doubles = (name: string, i: number) => ({name, type: 'DOUBLE' as const, data: points.map((p) => p[i]), statistics});
  return parquetWriteBuffer({
    columnData: [
      {name: 'number', type: 'INT64', data: points.map((_, i) => BigInt(i))},
      {name: 'geometry', type: 'GEOMETRY', data: points.map((coordinates) => ({type: 'Point', coordinates})), statistics},
      doubles('xmin', 0),
      doubles('ymin', 1),
      doubles('xmax', 0),
      doubles('ymax', 1),
    ],
    rowGroupSize: ROWS,
    kvMetadata: [
      {
        key: 'geo',
        value: JSON.stringify({
          version: '1.1.0',
          primary_column: 'geometry',
          columns: {geometry: {encoding: 'WKB', geometry_types: ['Point'], covering: {bbox: {xmin: ['xmin'], ymin: ['ymin'], xmax: ['xmax'], ymax: ['ymax']}}, ...geo}},
        }),
      },
    ],
  });
}

/** A server which answers the range requests of the file. */
function mockServer(body = sample()) {
  const ranges: Array<[number, number]> = [];
  vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
    if (String(input) !== URL) return new Response('not found', {status: 404});
    if (init?.method === 'HEAD') return new Response(null, {headers: {'content-length': String(body.byteLength)}});
    const range = new Headers(init?.headers).get('range')!;
    const [, start, end] = /bytes=(\d+)-(\d*)/.exec(range)!;
    const stop = end ? Number(end) + 1 : body.byteLength;
    ranges.push([Number(start), stop]);
    return new Response(body.slice(Number(start), stop), {status: 206});
  });
  return ranges;
}

/** A view extent around the points at `lon` .. `lon + 0.02`. */
const around = (lon: number) => transformExtent([lon - 0.01, 46.99, lon + 0.02, 47.01], 'EPSG:4326', PROJECTION);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GeoParquet source', () => {
  it('reads the row groups and their extents from the footer', async () => {
    mockServer();
    const metadata = await new GeoParquet({url: URL}).getMetadata();
    expect(metadata.rowCount).toBe(4 * ROWS);
    expect(metadata.dataProjection.getCode()).toBe('EPSG:4326');
    expect(metadata.rowGroups.map((g) => [g.rowStart, g.rowEnd, Math.round(g.extent![0])])).toEqual([
      [0, 2000, 7],
      [2000, 4000, 8],
      [4000, 6000, 9],
      [6000, 8000, 10],
    ]);
  });

  it('requests only the row groups of the extent, and each of them once', async () => {
    const ranges = mockServer();
    const source = new GeoParquet({url: URL});
    await source.loadFeatures(around(8), 1, PROJECTION);
    expect(source.getFeatures()).toHaveLength(ROWS);

    const feature = source.getFeatureById(ROWS)!;
    expect(feature.get('number')).toBe(ROWS);
    expect(Object.keys(feature.getProperties()).sort()).toEqual(['geometry', 'number']);
    const coordinates = (feature.getGeometry() as any).getCoordinates();
    coordinates.forEach((c: number, i: number) => expect(c).toBeCloseTo(fromLonLat([8, 47])[i], 6));
    expect(() => new GeoJSON().writeFeatures([feature])).not.toThrow();

    const before = ranges.length;
    await source.loadFeatures(around(8.005), 1, PROJECTION);
    expect(ranges.length).toBe(before);
    await source.loadFeatures(around(10), 1, PROJECTION);
    expect(ranges.length).toBeGreaterThan(before);
    expect(source.getFeatures()).toHaveLength(2 * ROWS);
  });

  it('loads at most `maxRowGroups` per load, the nearest first', async () => {
    mockServer();
    const source = new GeoParquet({url: URL, maxRowGroups: 1});
    const wide = transformExtent([6.9, 46, 9.2, 48], 'EPSG:4326', PROJECTION);
    await source.loadFeatures(wide, 1, PROJECTION);
    expect(source.getFeatures()).toHaveLength(ROWS);
    expect(source.getFeatures()[0].get('number')).toBe(ROWS); // the group at longitude 8
    // the load was truncated, so a smaller extent inside of it is requested again
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(source.getFeatures()).toHaveLength(2 * ROWS);
  });

  it('uses the geospatial statistics of files without bounding box columns', async () => {
    mockServer(sample({geo: {covering: undefined}}));
    const source = new GeoParquet({url: URL, columns: []});
    await source.loadFeatures(around(9), 1, PROJECTION);
    expect(source.getFeatures()).toHaveLength(ROWS);
  });

  it('loads every row group of a file without spatial statistics', async () => {
    mockServer(sample({statistics: false}));
    const source = new GeoParquet({url: URL, maxRowGroups: 1});
    await source.loadFeatures(around(9), 1, PROJECTION);
    expect(source.getFeatures()).toHaveLength(4 * ROWS);
  });

  it('accepts the file itself and an id column', async () => {
    const source = new GeoParquet({file: sample(), idColumn: 'number', columns: []});
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(source.getFeatureById(5)).not.toBeNull();
  });

  it('reads the file again after `refresh()`', async () => {
    const ranges = mockServer();
    const source = new GeoParquet({url: URL});
    await source.loadFeatures(around(7), 1, PROJECTION);
    const requests = ranges.length;
    source.refresh();
    expect(source.getFeatures()).toHaveLength(0);
    await source.loadFeatures(around(7), 1, PROJECTION);
    expect(ranges.length).toBe(2 * requests);
    expect(source.getFeatures()).toHaveLength(ROWS);
  });

  it('reports an unknown projection and an unsupported encoding', async () => {
    mockServer(sample({geo: {crs: {id: {authority: 'EPSG', code: 99999}}}}));
    await expect(new GeoParquet({url: URL}).getMetadata()).rejects.toThrow(/EPSG:99999/);
    mockServer(sample({geo: {encoding: 'point'}}));
    await expect(new GeoParquet({url: URL}).getMetadata()).rejects.toThrow(/encoding "point"/);
  });
});
