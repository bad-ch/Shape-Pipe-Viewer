// DTM source for swisstopo's terrain (quantized-mesh 1.0 tiles, geographic TMS): the bare earth model (swissALTI3D)
// that the swisstopo 3D tilesets stand on. Also an example of a custom `DTMSource`.
import {sampleRasterAt, default as DTMSource, type ElevationRaster, type ElevationTile} from 'spv/source/DTM';
import {getTransform} from 'spv/proj';
import type Projection from 'spv/proj/Projection';

const URL_BASE = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20250101';
const VERSION = '1.43646.0';
/** Deepest level used; level L of the geographic scheme is as wide as web mercator zoom L + 1. */
const MAX_LEVEL = 17;
/** Samples per side of the raster a mesh is converted to. */
const SIZE = 129;
const CACHE_SIZE = 400;

/** Rasterises the triangles of a quantized-mesh tile into a north-up grid of `SIZE`² vertex samples. */
function rasterize(buffer: ArrayBuffer): Float32Array {
  const view = new DataView(buffer);
  const minHeight = view.getFloat32(24, true);
  const maxHeight = view.getFloat32(28, true);
  const count = view.getUint32(88, true);
  let offset = 92;
  // u (east), v (north), height: zig-zag encoded deltas in 0..32767
  const attribute = () => {
    const out = new Float64Array(count);
    let value = 0;
    for (let i = 0; i < count; i++, offset += 2) {
      const n = view.getUint16(offset, true);
      value += (n >> 1) ^ -(n & 1);
      out[i] = value;
    }
    return out;
  };
  const u = attribute();
  const v = attribute();
  const h = attribute();
  const wide = count > 65536;
  if (wide) offset = Math.ceil(offset / 4) * 4;
  const triangles = view.getUint32(offset, true);
  offset += 4;
  // "high water mark" encoded indices
  const indices = new Uint32Array(triangles * 3);
  let highest = 0;
  for (let i = 0; i < indices.length; i++, offset += wide ? 4 : 2) {
    const code = wide ? view.getUint32(offset, true) : view.getUint16(offset, true);
    indices[i] = highest - code;
    if (code === 0) highest++;
  }

  const data = new Float32Array(SIZE * SIZE).fill(NaN);
  const scale = (SIZE - 1) / 32767;
  const dz = (maxHeight - minHeight) / 32767;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    const ax = u[a] * scale, ay = (32767 - v[a]) * scale;
    const bx = u[b] * scale, by = (32767 - v[b]) * scale;
    const cx = u[c] * scale, cy = (32767 - v[c]) * scale;
    const area = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (!area) continue;
    for (let y = Math.ceil(Math.min(ay, by, cy) - 1e-6); y <= Math.max(ay, by, cy) + 1e-6; y++) {
      for (let x = Math.ceil(Math.min(ax, bx, cx) - 1e-6); x <= Math.max(ax, bx, cx) + 1e-6; x++) {
        const wa = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / area;
        const wb = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / area;
        const wc = 1 - wa - wb;
        if (wa < -1e-4 || wb < -1e-4 || wc < -1e-4) continue;
        data[y * SIZE + x] = minHeight + (wa * h[a] + wb * h[b] + wc * h[c]) * dz;
      }
    }
  }
  return data;
}

export default class SwisstopoTerrain extends DTMSource {
  private cache_ = new Map<string, Promise<ElevationRaster | null>>();

  constructor() {
    super({projection: 'EPSG:4326', maxZoom: MAX_LEVEL + 1, attributions: 'Terrain © <a href="https://www.swisstopo.admin.ch">swisstopo</a>'});
  }

  /** The raster of a geographic tile, `null` where the service has no data at this level. */
  private load_(z: number, x: number, y: number): Promise<ElevationRaster | null> {
    const key = `${z}/${x}/${y}`;
    let promise = this.cache_.get(key);
    if (promise) return promise;
    promise = fetch(`${URL_BASE}/${key}.terrain?v=${VERSION}`).then(async (response) => {
      if (response.status === 403 || response.status === 404) return null;
      if (!response.ok) throw new Error(`swisstopo terrain: ${key} responded ${response.status}`);
      const size = 180 / 2 ** z;
      const half = size / (SIZE - 1) / 2;
      const west = x * size - 180;
      const south = y * size - 90;
      return {data: rasterize(await response.arrayBuffer()), width: SIZE, height: SIZE, extent: [west - half, south - half, west + size + half, south + size + half]};
    });
    this.cache_.set(key, promise);
    // failed requests are tried again, and the oldest entries make room
    promise.catch(() => this.cache_.delete(key));
    if (this.cache_.size > CACHE_SIZE) this.cache_.delete(this.cache_.keys().next().value!);
    return promise;
  }

  /** The finest tile at or above `level` containing the position. */
  private async find_(lon: number, lat: number, level: number): Promise<ElevationRaster | null> {
    for (let z = level; z >= 0; z--) {
      const size = 180 / 2 ** z;
      const raster = await this.load_(z, Math.floor((lon + 180) / size), Math.floor((lat + 90) / size));
      if (raster) return raster;
    }
    return null;
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    signal?.throwIfAborted();
    const extent = this.getTileGrid(projection).getTileCoordExtent(tileCoord);
    const n = gridSize;
    const coordinates: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        coordinates.push(extent[0] + (i / (n - 1)) * (extent[2] - extent[0]), extent[3] - (j / (n - 1)) * (extent[3] - extent[1]));
      }
    }
    const lonLat = getTransform(projection, 'EPSG:4326')(coordinates, undefined, 2);
    const level = Math.min(Math.max(tileCoord[0] - 1, 0), MAX_LEVEL);
    const size = 180 / 2 ** level;

    // one look-up per geographic tile under the terrain tile
    const keys: string[] = [];
    const rasters = new Map<string, Promise<ElevationRaster | null>>();
    for (let k = 0; k < n * n; k++) {
      // the antimeridian and the poles are moved just inside of the last tile
      const lon = Math.min(Math.max(lonLat[2 * k], -180), 180 - 1e-9);
      const lat = Math.min(Math.max(lonLat[2 * k + 1], -90), 90 - 1e-9);
      lonLat[2 * k] = lon;
      lonLat[2 * k + 1] = lat;
      const key = `${Math.floor((lon + 180) / size)}/${Math.floor((lat + 90) / size)}`;
      keys.push(key);
      if (!rasters.has(key)) rasters.set(key, this.find_(lon, lat, level));
    }
    const loaded = new Map<string, ElevationRaster | null>();
    for (const [key, raster] of rasters) loaded.set(key, await raster);
    signal?.throwIfAborted();

    const data = new Float32Array(n * n);
    let min = Infinity;
    let max = -Infinity;
    for (let k = 0; k < n * n; k++) {
      const raster = loaded.get(keys[k]);
      const sample = raster ? sampleRasterAt(raster, lonLat[2 * k], lonLat[2 * k + 1]) : NaN;
      const value = Number.isNaN(sample) ? 0 : sample;
      data[k] = value;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    return {tileCoord, extent, width: n, height: n, data, minElevation: min, maxElevation: max};
  }
}
