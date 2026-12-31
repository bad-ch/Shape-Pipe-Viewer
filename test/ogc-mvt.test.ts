import {afterEach, describe, expect, it, vi} from 'vitest';
import {PbfWriter} from 'pbf';
import MVT from '../src/format/MVT';
import VectorTileSource from '../src/source/VectorTile';
import OGCVectorTile from '../src/source/OGCVectorTile';
import OGCMapTile from '../src/source/OGCMapTile';
import {equivalent, fromLonLat, get as getProjection} from '../src/proj';
import {mockFetch} from './ogc-helpers';

const zz = (n: number) => (n << 1) ^ (n >> 31);
const cmd = (id: number, count: number) => (count << 3) | id;

/** Encodes a path as MVT geometry commands: `[[x,y], ...]` rings/lines (absolute tile coordinates). */
function geometry(parts: number[][][], close: boolean): number[] {
  const out: number[] = [];
  let cx = 0;
  let cy = 0;
  for (const part of parts) {
    out.push(cmd(1, 1), zz(part[0][0] - cx), zz(part[0][1] - cy));
    cx = part[0][0];
    cy = part[0][1];
    if (part.length > 1) {
      out.push(cmd(2, part.length - 1));
      for (const [x, y] of part.slice(1)) {
        out.push(zz(x - cx), zz(y - cy));
        cx = x;
        cy = y;
      }
    }
    if (close) out.push(cmd(7, 1));
  }
  return out;
}

type F = {id?: number; type: 1 | 2 | 3; tags: number[]; geom: number[]};

function encodeTile(layerName: string, keys: string[], values: string[], features: F[]): Uint8Array {
  const tile = new PbfWriter();
  tile.writeMessage(
    3,
    (_: null, layer: PbfWriter) => {
      layer.writeVarintField(15, 2);
      layer.writeStringField(1, layerName);
      for (const f of features) {
        layer.writeMessage(
          2,
          (feature: F, w: PbfWriter) => {
            if (feature.id !== undefined) w.writeVarintField(1, feature.id);
            w.writePackedVarint(2, feature.tags);
            w.writeVarintField(3, feature.type);
            w.writePackedVarint(4, feature.geom);
          },
          f,
        );
      }
      keys.forEach((k) => layer.writeStringField(3, k));
      values.forEach((v) => layer.writeMessage(4, (s: string, w: PbfWriter) => w.writeStringField(1, s), v));
      layer.writeVarintField(5, 4096);
    },
    null,
  );
  return tile.finish();
}

const square = [[0, 0], [4096, 0], [4096, 4096], [0, 4096]];
const hole = [[1024, 1024], [1024, 3072], [3072, 3072], [3072, 1024]];

const bytes = encodeTile('water', ['name', 'kind'], ['lake', 'point'], [
  {id: 7, type: 1, tags: [0, 0], geom: geometry([[[2048, 2048]]], false)},
  {type: 2, tags: [1, 1], geom: geometry([[[0, 0], [4096, 4096]]], false)},
  {type: 3, tags: [0, 0], geom: geometry([square, hole], true)},
]);

describe('MVT', () => {
  it('decodes points, lines and polygons with holes into map units', () => {
    const features = new MVT().readFeatures(bytes, {extent: [1000, 2000, 3000, 4000]});
    expect(features).toHaveLength(3);
    const [point, line, polygon] = features;
    expect(point.getId()).toBe(7);
    expect(point.get('layer')).toBe('water');
    expect(point.get('name')).toBe('lake');
    expect(point.getGeometry()!.getType()).toBe('Point');
    expect((point.getGeometry() as any).getCoordinates()).toEqual([2000, 3000]);
    expect(line.get('kind')).toBe('point');
    expect((line.getGeometry() as any).getCoordinates()).toEqual([[1000, 4000], [3000, 2000]]);
    expect(polygon.getGeometry()!.getType()).toBe('Polygon');
    const rings = (polygon.getGeometry() as any).getCoordinates();
    expect(rings).toHaveLength(2);
    expect(rings[0][0]).toEqual([1000, 4000]);
    expect(rings[1]).toHaveLength(5);
    expect(polygon.getGeometry()!.getExtent()).toEqual([1000, 2000, 3000, 4000]);
  });

  it('transforms from the tile projection to the feature projection and filters layers', () => {
    const [point] = new MVT().readFeatures(bytes, {extent: [0, 0, 10, 10], dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857'});
    const c = (point.getGeometry() as any).getCoordinates();
    const expected = fromLonLat([5, 5]);
    expect(c[0]).toBeCloseTo(expected[0], 3);
    expect(c[1]).toBeCloseTo(expected[1], 3);
    expect(new MVT({layers: ['roads']}).readFeatures(bytes)).toHaveLength(0);
    expect(new MVT({layerName: 'src'}).readFeatures(bytes)[0].get('src')).toBe('water');
  });

  it('defaults to tile pixel space', () => {
    const [point] = new MVT().readFeatures(bytes);
    expect((point.getGeometry() as any).getCoordinates()).toEqual([2048, 2048]);
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('vector tile sources', () => {
  it('VectorTileSource loads and decodes a tile into tile-grid map units', async () => {
    const m = mockFetch((url) => (url.endsWith('/1/1/0.pbf') ? bytes : undefined));
    const source = new VectorTileSource({url: 'https://v.test/{z}/{x}/{y}.pbf'});
    const features = await source.loadVectorTile([1, 1, 0]);
    expect(m.urls).toEqual(['https://v.test/1/1/0.pbf']);
    expect(features).toHaveLength(3);
    // z1 tile (1,0): x from 0 to 20037508.34, y from 0 to 20037508.34; the point is in the middle
    const c = (features[0].getGeometry() as any).getCoordinates();
    expect(c[0]).toBeCloseTo(20037508.342789244 / 2, 3);
    expect(c[1]).toBeCloseTo(20037508.342789244 / 2, 3);
    expect(await source.loadVectorTile([1, 0, 0])).toEqual([]);
    expect(source.getTile(1, 1, 0, 1, getProjection('EPSG:3857')!)).toBe(source.getTile(1, 1, 0, 1, getProjection('EPSG:3857')!));
  });

  it('OGCVectorTile resolves tileset metadata into a grid and URL function', async () => {
    const tileset = {
      dataType: 'vector',
      links: [
        {rel: 'item', type: 'application/geo+json', href: 'https://o.test/tiles/geo/{tileMatrix}/{tileRow}/{tileCol}'},
        {rel: 'item', type: 'application/vnd.mapbox-vector-tile', href: '/tiles/{tileMatrix}/{tileRow}/{tileCol}?f=mvt'},
      ],
      tileMatrixSet: {
        id: 'Custom',
        crs: 'http://www.opengis.net/def/crs/EPSG/0/3857',
        tileMatrices: [
          {id: '1', cellSize: 78271.51696402048, pointOfOrigin: [-20037508.342789244, 20037508.342789244], matrixWidth: 2, matrixHeight: 2, tileWidth: 256, tileHeight: 256},
          {id: '0', cellSize: 156543.03392804097, pointOfOrigin: [-20037508.342789244, 20037508.342789244], matrixWidth: 1, matrixHeight: 1, tileWidth: 256, tileHeight: 256},
        ],
      },
    };
    mockFetch(() => tileset);
    const source = new OGCVectorTile({url: 'https://o.test/collections/c/tiles/Custom'});
    expect(source.getState()).toBe('loading');
    await new Promise<void>((resolve) => source.on('change', () => source.getState() === 'ready' && resolve()));
    expect(equivalent(source.getProjection()!, getProjection('EPSG:3857')!)).toBe(true);
    expect(source.getTileGrid()!.getResolutions()).toEqual([156543.03392804097, 78271.51696402048]);
    expect(source.getTileUrl([1, 1, 0], 1, getProjection('EPSG:3857')!)).toBe('https://o.test/tiles/1/0/1?f=mvt');
  });

  it('OGCVectorTile resolves relative links of a relative metadata URL against the page', async () => {
    vi.stubGlobal('location', {href: 'https://app.test/examples/viewer.html'});
    const m = mockFetch((url) =>
      url.includes('tileMatrixSets')
        ? {id: 'S', crs: 'http://www.opengis.net/def/crs/EPSG/0/3857', tileMatrices: [{id: '0', cellSize: 156543.03392804097, pointOfOrigin: [-20037508.342789244, 20037508.342789244], matrixWidth: 1, matrixHeight: 1, tileWidth: 256, tileHeight: 256}]}
        : {
            dataType: 'vector',
            links: [
              {rel: 'item', type: 'application/vnd.mapbox-vector-tile', href: 'WebMercatorQuad/{tileMatrix}/{tileRow}/{tileCol}'},
              {rel: 'http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme', type: 'application/json', href: '/api/tileMatrixSets/S'},
            ],
          },
    );
    const source = new OGCVectorTile({url: '/api/tiles/WebMercatorQuad'});
    await new Promise<void>((resolve) => source.on('change', () => source.getState() === 'ready' && resolve()));
    expect(m.urls).toEqual(['/api/tiles/WebMercatorQuad', 'https://app.test/api/tileMatrixSets/S']);
    expect(source.getTileUrl([0, 0, 0], 1, getProjection('EPSG:3857')!)).toBe('https://app.test/api/tiles/WebMercatorQuad/0/0/0');
  });

  it('OGCVectorTile supports direct templates with a well known tile matrix set', () => {
    const source = new OGCVectorTile({url: 'https://o.test/tiles/{tileMatrixSetId}/{tileMatrix}/{tileRow}/{tileCol}'});
    return new Promise<void>((resolve) =>
      source.on('change', () => {
        if (source.getState() !== 'ready') return;
        expect(source.getTileUrl([3, 4, 2], 1, getProjection('EPSG:3857')!)).toBe('https://o.test/tiles/WebMercatorQuad/3/2/4');
        resolve();
      }),
    );
  });

  it('OGCMapTile honours tileMatrixSetLimits and bottomLeft origins', async () => {
    const tileset = {
      dataType: 'map',
      links: [{rel: 'item', type: 'image/png', href: 'tiles/{tileMatrix}/{tileRow}/{tileCol}.png'}],
      tileMatrixSetLimits: [{tileMatrix: '1', minTileRow: 0, maxTileRow: 0, minTileCol: 1, maxTileCol: 1}],
      tileMatrixSet: {
        id: 'S',
        crs: {uri: 'http://www.opengis.net/def/crs/EPSG/0/3857'},
        tileMatrices: [{id: '1', cellSize: 78271.51696402048, pointOfOrigin: [-20037508.342789244, -20037508.342789244], cornerOfOrigin: 'bottomLeft', matrixWidth: 2, matrixHeight: 2, tileWidth: 256, tileHeight: 256}],
      },
    };
    mockFetch(() => tileset);
    const source = new OGCMapTile({url: 'https://o.test/maps/tileset.json'});
    await new Promise<void>((resolve) => source.on('change', () => source.getState() === 'ready' && resolve()));
    const p = getProjection('EPSG:3857')!;
    // bottomLeft: tileRow = -y - 1, limited to row 0 / col 1 (the south-east tile)
    expect(source.getTileUrl([0, 1, -1], 1, p)).toBe('https://o.test/maps/tiles/1/0/1.png');
    expect(source.getTileUrl([0, 0, -1], 1, p)).toBeUndefined();
    expect(source.getTileGrid()!.getExtent()).toEqual([0, -20037508.342789244, 20037508.342789244, 0]);
  });
});
