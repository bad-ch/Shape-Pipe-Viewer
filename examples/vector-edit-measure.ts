// Lengths and areas of the vector editing example: planar (on the WGS 84 ellipsoid, heights ignored) and along the
// surface of the DTM. Coordinates are EPSG:3857; heights are the metres of the DTM, without any exaggeration.
import {buffer, type Coordinate, type Extent} from 'spv/extent';
import type Geometry from 'spv/geom/Geometry';
import {GeometryCollection, LineString, MultiLineString, MultiPolygon, Polygon} from 'spv/geom/geometries';
import type Projection from 'spv/proj/Projection';
import type {default as DTMSource, ElevationTile} from 'spv/source/DTM';

export type Heights = {
  /** Height (m) at `[x, y]`, `NaN` if unknown. */
  at(x: number, y: number): number;
  /** Ground distance (m) between the height samples. */
  spacing: number;
};

/** `terrain` follows the DTM; it is missing if the heights are not known. */
export type Value = {planar: number; terrain?: number};

export type Measurement = {length?: Value; area?: Value; perimeter?: Value};

const RADIUS = 6378137;
/** Squared eccentricity of the WGS 84 ellipsoid. */
const E2 = 0.00669437999014;

/** Pieces a line is cut into at most, and cells an area is sampled with. */
const MAX_PIECES = 20000;
const MAX_CELLS = 40000;

/** Metres on the ground per Web Mercator unit, east and north, at the northing `y`. */
export function groundScale(y: number): [number, number] {
  const lat = 2 * Math.atan(Math.exp(y / RADIUS)) - Math.PI / 2;
  const s = 1 - E2 * Math.sin(lat) ** 2;
  return [Math.cos(lat) / Math.sqrt(s), (Math.cos(lat) * (1 - E2)) / s ** 1.5];
}

function distance(a: Coordinate, b: Coordinate): number {
  const [kx, ky] = groundScale((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky);
}

/** Calls `fn` for the pieces of at most `step` metres of a path. */
function forEachPiece(coords: Coordinate[], step: number, fn: (a: Coordinate, b: Coordinate, ground: number) => void): void {
  for (let i = 0; i + 1 < coords.length; i++) {
    const p = coords[i];
    const q = coords[i + 1];
    const total = distance(p, q);
    const n = Math.max(1, Math.ceil(total / step));
    let a = p;
    for (let k = 1; k <= n; k++) {
      const b = [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n];
      fn(a, b, total / n);
      a = b;
    }
  }
}

function lengthOf(paths: Coordinate[][], heights: Heights | undefined): Value {
  let rough = 0;
  for (const path of paths) for (let i = 0; i + 1 < path.length; i++) rough += distance(path[i], path[i + 1]);
  const step = Math.max(heights?.spacing ?? 100, rough / MAX_PIECES);
  let planar = 0;
  let terrain = 0;
  for (const path of paths) {
    forEachPiece(path, step, (a, b, ground) => {
      planar += ground;
      if (heights) terrain += Math.hypot(ground, heights.at(b[0], b[1]) - heights.at(a[0], a[1]));
    });
  }
  return {planar, terrain: heights && Number.isFinite(terrain) ? terrain : undefined};
}

/** Planar area (m²) inside a ring: Green's theorem, with the ground size of a map unit integrated northwards. */
function ringArea(ring: Coordinate[]): number {
  const y0 = ring[0][1];
  const size = (y: number) => groundScale(y)[0] * groundScale(y)[1];
  // Simpson's rule for the integral of `size` from y0 to y
  const integral = (y: number) => ((y - y0) / 6) * (size(y0) + 4 * size((y0 + y) / 2) + size(y));
  let sum = 0;
  forEachPiece(ring, 1000, (a, b) => (sum += integral((a[1] + b[1]) / 2) * (b[0] - a[0])));
  return Math.abs(sum);
}

/**
 * Mean ratio of surface to planar area within the rings (even-odd, so holes are outside), from the slope of the DTM
 * at the points of a regular grid.
 */
function slopeFactor(rings: Coordinate[][], area: number, heights: Heights): number {
  const xs = rings[0].map((c) => c[0]);
  const ys = rings[0].map((c) => c[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [kx, ky] = groundScale((minY + maxY) / 2);
  // as fine as the DTM, finer for small areas, coarser for huge ones
  const cell = Math.max(Math.min(heights.spacing, Math.sqrt(area) / 20), Math.sqrt(((maxX - minX) * kx * (maxY - minY) * ky) / MAX_CELLS), 0.1);
  const dx = cell / kx;
  const dy = cell / ky;
  const factor = (x: number, y: number) => {
    const east = (heights.at(x + dx / 2, y) - heights.at(x - dx / 2, y)) / cell;
    const north = (heights.at(x, y + dy / 2) - heights.at(x, y - dy / 2)) / cell;
    return Math.hypot(1, east, north);
  };

  let sum = 0;
  let count = 0;
  for (let y = minY + dy / 2; y < maxY; y += dy) {
    // scan line: where the row crosses the rings; inside is between the 1st and 2nd, 3rd and 4th, ...
    const crossings: number[] = [];
    for (const ring of rings) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[i + 1];
        if (ay > y !== by > y) crossings.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      // the columns are the same in every row
      for (let x = minX + (Math.ceil((crossings[i] - minX) / dx - 0.5) + 0.5) * dx; x < crossings[i + 1]; x += dx) {
        sum += factor(x, y);
        count++;
      }
    }
  }
  if (count) return sum / count;
  // a sliver between the grid points: take the slope at its corners
  return rings[0].reduce((s, [x, y]) => s + factor(x, y), 0) / rings[0].length;
}

function areaOf(polygons: Coordinate[][][], heights: Heights | undefined): Value {
  let planar = 0;
  let terrain = 0;
  for (const rings of polygons) {
    const [outer, ...holes] = rings.map(ringArea);
    const area = outer - holes.reduce((a, b) => a + b, 0);
    planar += area;
    if (heights && area > 0) terrain += area * slopeFactor(rings, area, heights);
  }
  return {planar, terrain: heights && Number.isFinite(terrain) ? terrain : undefined};
}

function collect(geometry: Geometry, lines: Coordinate[][], polygons: Coordinate[][][]): void {
  if (geometry instanceof LineString) lines.push(geometry.getCoordinates());
  else if (geometry instanceof MultiLineString) lines.push(...geometry.getCoordinates());
  else if (geometry instanceof Polygon) polygons.push(geometry.getCoordinates());
  else if (geometry instanceof MultiPolygon) polygons.push(...geometry.getCoordinates());
  else if (geometry instanceof GeometryCollection) for (const g of geometry.getGeometries()) collect(g, lines, polygons);
}

/** Length of lines, area and perimeter (all rings) of polygons; `null` for points. */
export function measure(geometry: Geometry, heights?: Heights): Measurement | null {
  const lines: Coordinate[][] = [];
  const polygons: Coordinate[][][] = [];
  collect(geometry, lines, polygons);
  if (!lines.length && !polygons.length) return null;
  const result: Measurement = {};
  if (lines.length) result.length = lengthOf(lines, heights);
  if (polygons.length) {
    result.area = areaOf(polygons, heights);
    result.perimeter = lengthOf(polygons.flat(), heights);
  }
  return result;
}

/** Samples per side of an elevation tile: one per pixel of the 512 px raster tiles. */
const GRID_SIZE = 513;
/** Tiles read for one measurement: larger shapes are measured on a coarser level of the DTM. */
const MAX_TILES = 64;
const CACHED_TILES = 96;

/**
 * Heights from the finest level of a DTM. The terrain on screen is coarser the farther it is from the camera; these
 * values do not depend on the view.
 */
export function dtmHeights(source: DTMSource, projection: Projection) {
  const tiles = new Map<string, ElevationTile | null>();
  const grid = source.getTileGrid(projection);

  /** The tiles covering `extent` (with a margin) on the finest level that needs few enough of them. */
  const cover = (extent: Extent) => {
    const padded = buffer(extent, 100 + 0.01 * Math.max(extent[2] - extent[0], extent[3] - extent[1]));
    for (let z = source.getMaxZoom(projection); ; z--) {
      const a = grid.getTileCoordForCoordAndZ([padded[0], padded[1]], z);
      const b = grid.getTileCoordForCoordAndZ([padded[2], padded[3]], z);
      const count = (Math.abs(b[1] - a[1]) + 1) * (Math.abs(b[2] - a[2]) + 1);
      if (count > MAX_TILES && z > grid.getMinZoom()) continue;
      const coords: number[][] = [];
      for (let x = Math.min(a[1], b[1]); x <= Math.max(a[1], b[1]); x++) {
        for (let y = Math.min(a[2], b[2]); y <= Math.max(a[2], b[2]); y++) coords.push([z, x, y]);
      }
      return {z, coords};
    }
  };

  const heightsOn = (z: number, extent: Extent): Heights => {
    const tileExtent = grid.getTileCoordExtent(grid.getTileCoordForCoordAndZ([extent[0], extent[1]], z));
    return {
      spacing: ((tileExtent[2] - tileExtent[0]) / (GRID_SIZE - 1)) * groundScale((extent[1] + extent[3]) / 2)[0],
      at(x, y) {
        const tile = tiles.get(grid.getTileCoordForCoordAndZ([x, y], z).join('/'));
        if (!tile) return NaN;
        const {data, width, height, extent: e} = tile;
        // bilinear; the samples sit on the tile edges
        const u = Math.min(Math.max(((x - e[0]) / (e[2] - e[0])) * (width - 1), 0), width - 1);
        const v = Math.min(Math.max(((e[3] - y) / (e[3] - e[1])) * (height - 1), 0), height - 1);
        const i = Math.min(Math.floor(u), width - 2);
        const j = Math.min(Math.floor(v), height - 2);
        const k = j * width + i;
        const north = data[k] + (data[k + 1] - data[k]) * (u - i);
        const south = data[k + width] + (data[k + width + 1] - data[k + width]) * (u - i);
        return north + (south - north) * (v - j);
      },
    };
  };

  return {
    /** The heights of `extent` if they are loaded already. */
    peek(extent: Extent): Heights | null {
      const {z, coords} = cover(extent);
      return coords.every((c) => tiles.has(c.join('/'))) ? heightsOn(z, extent) : null;
    },
    async load(extent: Extent): Promise<Heights> {
      const {z, coords} = cover(extent);
      await Promise.all(
        coords.map(async (c) => {
          const key = c.join('/');
          if (!tiles.has(key)) tiles.set(key, await source.loadElevationTile(c, projection, GRID_SIZE));
        }),
      );
      // drop the oldest tiles, but none of the ones just asked for
      const used = new Set(coords.map((c) => c.join('/')));
      for (const key of tiles.keys()) {
        if (tiles.size <= CACHED_TILES) break;
        if (!used.has(key)) tiles.delete(key);
      }
      return heightsOn(z, extent);
    },
  };
}
