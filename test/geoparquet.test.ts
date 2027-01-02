import {parquetWriteBuffer} from 'hyparquet-writer';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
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

/** A file with a geometry column in a GeoArrow encoding: `depth` lists around positions with the fields `dims`. */
function geoArrow(encoding: string, depth: number, data: unknown[], {dims = ['x', 'y'], rowGroupSize = ROWS} = {}): ArrayBuffer {
  const node = (name: string, level: number, repetition_type: 'OPTIONAL' | 'REQUIRED'): any[] =>
    level
      ? [{name, repetition_type, converted_type: 'LIST', num_children: 1}, {name: 'list', repetition_type: 'REPEATED', num_children: 1}, ...node('element', level - 1, 'REQUIRED')]
      : [{name, repetition_type, num_children: dims.length}, ...dims.map((dim) => ({name: dim, type: 'DOUBLE', repetition_type: 'REQUIRED'}))];
  return parquetWriteBuffer({
    schema: [{name: 'root', num_children: 1}, ...node('geometry', depth, 'OPTIONAL')],
    columnData: [{name: 'geometry', data}],
    rowGroupSize,
    kvMetadata: [{key: 'geo', value: JSON.stringify({version: '1.1.0', primary_column: 'geometry', columns: {geometry: {encoding}}})}],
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

  it('fetches a footer of up to 1 MiB with one request', async () => {
    const ranges = mockServer();
    await new GeoParquet({url: URL}).getMetadata();
    expect(ranges).toHaveLength(1);
  });

  it('is progressive unless told otherwise', () => {
    expect(new GeoParquet({url: URL}).progressive).toBe(true);
    expect(new GeoParquet({url: URL, progressive: false}).progressive).toBe(false);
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

  describe('GeoArrow encodings', () => {
    const position = ([x, y]: number[]) => ({x, y});
    const line = [[7, 47], [7.1, 47], [7.1, 47.1]];
    const ring = [...line, line[0]];
    const hole = [[7.06, 47.02], [7.08, 47.02], [7.08, 47.04], [7.06, 47.02]];

    it.each([
      ['point', 'Point', 0, line[0]],
      ['linestring', 'LineString', 1, line],
      ['polygon', 'Polygon', 2, [ring, hole]],
      ['multipoint', 'MultiPoint', 1, line],
      ['multilinestring', 'MultiLineString', 2, [line, hole]],
      ['multipolygon', 'MultiPolygon', 3, [[ring, hole], [hole]]],
    ])('reads %s geometries', async (encoding, type, depth, coordinates) => {
      const nest = (value: any, level: number): any => (level ? value.map((part: any) => nest(part, level - 1)) : position(value));
      // the second row has no geometry
      const source = new GeoParquet({file: geoArrow(encoding, depth, [nest(coordinates, depth), null])});
      await source.loadFeatures([-180, -90, 180, 90], 1, getProjection('EPSG:4326')!);
      expect(source.getFeatures()).toHaveLength(1);
      const geometry = source.getFeatures()[0].getGeometry() as any;
      expect(geometry.getType()).toBe(type);
      expect(geometry.getCoordinates()).toEqual(coordinates);
    });

    it('keeps z', async () => {
      const source = new GeoParquet({file: geoArrow('point', 0, [{x: 7, y: 47, z: 500}], {dims: ['x', 'y', 'z']})});
      await source.loadFeatures([-180, -90, 180, 90], 1, getProjection('EPSG:4326')!);
      expect((source.getFeatures()[0].getGeometry() as any).getCoordinates()).toEqual([7, 47, 500]);
    });

    it('finds the row groups of the extent by the statistics of the x and y columns', async () => {
      // two row groups of squares, at longitude 7 and 8
      const squares = [7, 8].flatMap((lon) => Array.from({length: 3}, () => [[[lon, 47], [lon + 0.001, 47], [lon + 0.001, 47.001], [lon, 47]].map(position)]));
      const source = new GeoParquet({file: geoArrow('polygon', 2, squares, {rowGroupSize: 3})});
      const {rowGroups} = await source.getMetadata();
      expect(rowGroups.map((g) => g.extent)).toEqual([
        [7, 47, 7.001, 47.001],
        [8, 47, 8.001, 47.001],
      ]);
      await source.loadFeatures(around(8), 1, PROJECTION);
      expect(source.getFeatures().map((f) => f.getId())).toEqual([3, 4, 5]);
    });
  });

  describe('memory limit', () => {
    // a row group of the sample is estimated at 2.4 MiB: two fit into 5 MiB, the third does not
    const load = (source: GeoParquet, lon: number) => source.loadFeatures(around(lon), 1, PROJECTION);
    const longitudes = (source: GeoParquet) => [...new Set(source.getFeatures().map((f) => 7 + Math.floor(f.get('number') / ROWS)))].sort((a, b) => a - b);
    const create = (options: Partial<ConstructorParameters<typeof GeoParquet>[0]> = {}) => new GeoParquet({file: sample(), memoryLimit: 5, ...options});

    beforeEach(() => {
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('unloads the least recently requested row group and loads it again on demand', async () => {
      const source = create();
      await load(source, 7);
      await load(source, 8);
      await load(source, 7);
      expect(source.getMemoryUsage()).toBeGreaterThan(4);
      vi.advanceTimersByTime(3000);
      await load(source, 9);
      vi.advanceTimersByTime(2000);
      expect(longitudes(source)).toEqual([7, 9]);
      expect(source.getMemoryUsage()).toBeLessThan(5);
      expect(source.getFeatureById(ROWS)).toBeNull();

      vi.advanceTimersByTime(3000);
      await load(source, 8);
      vi.advanceTimersByTime(2000);
      expect(longitudes(source)).toEqual([8, 9]);
    });

    it('waits for the requests to calm down before it unloads anything', async () => {
      const source = create();
      await load(source, 7);
      await load(source, 8);
      await load(source, 9);
      vi.advanceTimersByTime(1500);
      await load(source, 9);
      vi.advanceTimersByTime(1500);
      expect(longitudes(source)).toEqual([7, 8, 9]);
      vi.advanceTimersByTime(2000);
      expect(longitudes(source)).toEqual([8, 9]);
    });

    it('unloads what was left behind long ago while requests keep coming', async () => {
      const source = create();
      await load(source, 7);
      await load(source, 8);
      await load(source, 9);
      for (let second = 0; second < 35; second++) {
        vi.advanceTimersByTime(1000);
        await load(source, 9);
      }
      expect(longitudes(source)).toEqual([8, 9]);
    });

    it('is more careful with a row group which had to be loaded again', async () => {
      const source = create();
      const settle = async (...lons: number[]) => {
        for (const lon of lons) await load(source, lon);
        vi.advanceTimersByTime(2000);
      };
      await settle(7, 8, 9); // unloads 7
      await settle(7); // unloads 8
      await settle(10); // 7 was requested before 9, but is not given up so soon again
      expect(longitudes(source)).toEqual([7, 10]);
      vi.advanceTimersByTime(30000);
      expect(longitudes(source)).toEqual([7, 10]);
    });

    it('keeps what is still requested, even beyond the limit', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const source = create();
      const view = () => Promise.all([7, 8, 9].map((lon) => load(source, lon)));
      await view();
      const changes = vi.fn();
      source.on('change', changes);
      await view(); // the redraw of a layer
      vi.advanceTimersByTime(10000);
      await view();
      vi.advanceTimersByTime(10000);
      expect(longitudes(source)).toEqual([7, 8, 9]);
      expect(changes).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('does not keep data for extents which the strategy leaves out', async () => {
      const source = create({strategy: (extent) => (extent[2] - extent[0] < 10000 ? [extent] : [])});
      await load(source, 7);
      await load(source, 8);
      vi.advanceTimersByTime(3000);
      await source.loadFeatures(transformExtent([6, 46, 11, 48], 'EPSG:4326', PROJECTION), 1, PROJECTION);
      await load(source, 9);
      vi.advanceTimersByTime(2000);
      expect(longitudes(source)).toEqual([8, 9]);
    });

    it('can be switched off', async () => {
      const source = create({memoryLimit: Infinity});
      for (const lon of [7, 8, 9, 10]) {
        await load(source, lon);
        vi.advanceTimersByTime(3000);
      }
      expect(longitudes(source)).toEqual([7, 8, 9, 10]);
    });

    it('starts over after \`clear()\` and \`refresh()\`', async () => {
      const source = create();
      await load(source, 7);
      source.clear();
      expect(source.getMemoryUsage()).toBe(0);
      source.refresh();
      await load(source, 7);
      expect(longitudes(source)).toEqual([7]);
    });
  });

  it('reports an unknown projection and an unsupported encoding', async () => {
    mockServer(sample({geo: {crs: {id: {authority: 'EPSG', code: 99999}}}}));
    await expect(new GeoParquet({url: URL}).getMetadata()).rejects.toThrow(/EPSG:99999/);
    mockServer(sample({geo: {encoding: 'WKT'}}));
    await expect(new GeoParquet({url: URL}).getMetadata()).rejects.toThrow(/encoding "WKT"/);
  });
});
