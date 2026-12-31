// DTM source for the elevation tiles of the Geospatial Information Authority of Japan (GSI): bare earth heights
// encoded in the colours of 256 px PNG tiles (web mercator XYZ).
import {default as DTMSource, type ElevationRaster, type ElevationTile} from 'spv/source/DTM';
import {createXYZ} from 'spv/tilegrid';
import type Projection from 'spv/proj/Projection';

const URL_BASE = 'https://cyberjapandata.gsi.go.jp/xyz/dem_png';
/** Deepest level of the data (10 m grid). */
const MAX_DATA_ZOOM = 14;

/** `x = R·2¹⁶ + G·2⁸ + B` is the height in centimetres (two's complement); `2²³` and missing pixels are void. */
async function decode(blob: Blob): Promise<Float32Array> {
  const bitmap = await createImageBitmap(blob, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'});
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', {willReadFrequently: true})!;
  context.drawImage(bitmap, 0, 0);
  const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const data = new Float32Array(bitmap.width * bitmap.height);
  for (let i = 0; i < data.length; i++) {
    const x = pixels[4 * i] * 65536 + pixels[4 * i + 1] * 256 + pixels[4 * i + 2];
    data[i] = x === 2 ** 23 ? NaN : (x < 2 ** 23 ? x : x - 2 ** 24) * 0.01;
  }
  return data;
}

export default class GSITerrain extends DTMSource {
  private cache_ = new Map<string, Promise<ElevationRaster | null>>();

  constructor() {
    super({projection: 'EPSG:3857', maxZoom: MAX_DATA_ZOOM + 2, attributions: 'Elevation: <a href="https://maps.gsi.go.jp/development/ichiran.html">GSI Japan</a>'});
  }

  private load_(z: number, x: number, y: number, projection: Projection): Promise<ElevationRaster | null> {
    const key = `${z}/${x}/${y}`;
    let promise = this.cache_.get(key);
    if (promise) return promise;
    promise = fetch(`${URL_BASE}/${key}.png`).then(async (response) => {
      // no tile: open sea or outside of Japan
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`GSI elevation: ${key} responded ${response.status}`);
      const extent = createXYZ({projection}).getTileCoordExtent([z, x, y]);
      return {data: await decode(await response.blob()), width: 256, height: 256, extent};
    });
    this.cache_.set(key, promise);
    promise.catch(() => this.cache_.delete(key));
    return promise;
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    signal?.throwIfAborted();
    const grid = this.getTileGrid(projection);
    const extent = grid.getTileCoordExtent(tileCoord);
    // a data tile two levels up still has a pixel per mesh vertex
    const z = Math.min(Math.max(tileCoord[0] - 2, 0), MAX_DATA_ZOOM);
    const [, x, y] = grid.getTileCoordForCoordAndZ([(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2], z);
    const raster = await this.load_(z, x, y, projection);
    signal?.throwIfAborted();
    return raster && this.sampleRaster(raster, this.getProjection()!, tileCoord, extent, projection, gridSize);
  }
}
