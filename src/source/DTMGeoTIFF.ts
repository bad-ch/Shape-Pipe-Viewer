import {fromArrayBuffer, fromBlob, fromUrl, type GeoTIFF, type GeoTIFFImage, type MultiGeoTIFF, type Pool} from 'geotiff';
import type {Extent} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {createXYZ} from '../tilegrid';
import DTMSource, {type DTMOptions, type ElevationRaster, type ElevationTile} from './DTM';
import {abortable, getMaxZoomForPixelSize, LRUCache, tileExtentInRaster} from './DTMRaster';
import {getDefaultPool} from './geotiffPool';

export type GeoTIFFLike = GeoTIFF | MultiGeoTIFF;

export type Options = DTMOptions & {
  url?: string;
  blob?: Blob;
  arrayBuffer?: ArrayBuffer;
  /** An already opened geotiff.js instance (`GeoTIFF` or `MultiGeoTIFF`). */
  geotiff?: GeoTIFFLike;
  /** Zero based band (sample) holding the elevation (default 0). */
  band?: number;
  /** CRS of the data; derived from the GeoKeys when omitted. */
  projection?: ProjectionLike;
  /** Request headers for `url`. */
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  /** Max. ranges per HTTP request (0 = no multi-range requests). */
  maxRanges?: number;
  /** Block size of the range request cache in bytes (default 64 KiB). */
  blockSize?: number;
  /** Number of cached blocks (default 100). */
  cacheSize?: number;
  /** Number of recent window reads that are kept in memory (default 8). */
  windowCacheSize?: number;
  /**
   * MiB of decoded image blocks (internal tiles / strips) kept in memory, so that neighbouring terrain tiles that
   * read the same block do not decompress it again (default 64; 0 disables).
   */
  decodedCacheSize?: number;
  /** geotiff.js worker pool for decompression (default: a shared pool of up to 4 workers; `null` = main thread). */
  pool?: Pool | null;
};

type Level = {image: GeoTIFFImage; width: number; height: number; resX: number; resY: number};

type BlockData = Exclude<ElevationRaster['data'], number[]>;

/** Largest block (in pixels) that is decoded and cached as a whole; images with bigger strips read windows. */
const MAX_CACHED_BLOCK = 2048 * 2048;

export type GeoReference = {width: number; height: number; origin: [number, number]; resX: number; resY: number; extent: Extent};

/**
 * Axis aligned georeference of the first image of a GeoTIFF: upper-left corner of the upper-left *cell edge*
 * (PixelIsPoint rasters are shifted by half a pixel like GDAL does), positive `resX`/`resY` (north-up only).
 */
export function getGeoReference(image: GeoTIFFImage): GeoReference {
  const width = image.getWidth();
  const height = image.getHeight();
  const fd = image.fileDirectory;
  const transformation = fd.getValue('ModelTransformation') as number[] | undefined;
  const tiePoints = fd.getValue('ModelTiepoint') as number[] | undefined;
  const scale = fd.getValue('ModelPixelScale') as number[] | undefined;
  let ox: number;
  let oy: number;
  let resX: number;
  let resY: number;
  if (scale && tiePoints && tiePoints.length >= 6) {
    resX = scale[0];
    resY = scale[1];
    ox = tiePoints[3] - tiePoints[0] * resX;
    oy = tiePoints[4] + tiePoints[1] * resY;
  } else if (transformation) {
    if (transformation[1] !== 0 || transformation[4] !== 0) {
      throw new Error('Rotated GeoTIFFs are not supported');
    }
    resX = transformation[0];
    resY = -transformation[5];
    ox = transformation[3];
    oy = transformation[7];
  } else {
    throw new Error('The GeoTIFF has no georeference (ModelTiepoint/ModelPixelScale)');
  }
  if (!(resX > 0) || !(resY > 0)) {
    throw new Error('Only north-up GeoTIFFs are supported');
  }
  if (image.getGeoKeys()?.GTRasterTypeGeoKey === 2) {
    ox -= resX / 2;
    oy += resY / 2;
  }
  return {width, height, origin: [ox, oy], resX, resY, extent: [ox, oy - resY * height, ox + resX * width, oy]};
}

/** EPSG code of the CRS stored in the GeoKeys (`null` if user defined / missing); `geographic` tells the kind. */
export function getEpsgFromGeoKeys(image: GeoTIFFImage): {code: string; geographic: boolean} | null {
  const keys = (image.getGeoKeys() ?? {}) as Record<string, number | undefined>;
  const projected = keys.ProjectedCSTypeGeoKey;
  if (projected && projected !== 32767) {
    return {code: `EPSG:${projected}`, geographic: false};
  }
  const geographic = keys.GeographicTypeGeoKey;
  if (geographic && geographic !== 32767) {
    return {code: `EPSG:${geographic}`, geographic: true};
  }
  return keys.GTModelTypeGeoKey === 2 ? {code: 'EPSG:4326', geographic: true} : null;
}

/**
 * DTM from a GeoTIFF (north-up, any registered CRS), given as `url`, `blob`, `arrayBuffer` or an opened `geotiff`.
 * Only the window needed for a tile is read, from the overview that matches the tile resolution.
 * Use {@link DTMGeoTIFF.ready} to await the metadata.
 */
export default class DTMGeoTIFF extends DTMSource {
  protected options_: Options;
  protected band_: number;
  protected tiff_: GeoTIFFLike | null = null;
  protected levels_: Level[] = [];
  protected reference_: GeoReference | null = null;
  protected fileNoData_: number | null = null;
  protected readyPromise_: Promise<void>;
  protected error_: Error | null = null;
  protected windowCache_: LRUCache<ElevationRaster>;
  private maxZoomCache_ = new Map<string, number>();
  private pool_: Pool | null;
  /** Decoded blocks by `level:bx,by` (created once the block size is known). */
  private blockCache_: LRUCache<BlockData> | null = null;
  private pendingBlocks_ = new Map<string, Promise<BlockData>>();

  constructor(options: Options = {}) {
    super({...options, state: 'loading'});
    this.options_ = options;
    this.band_ = options.band ?? 0;
    this.windowCache_ = new LRUCache(options.windowCacheSize ?? 8);
    this.pool_ = options.pool !== undefined ? options.pool : getDefaultPool();
    // deferred so that subclasses finish their construction before `open_` runs
    this.readyPromise_ = Promise.resolve().then(() => this.init_());
    this.readyPromise_.catch(() => undefined);
  }

  /** Resolves once metadata is read (extent, projection, nodata); rejects if the file is unusable. */
  ready(): Promise<void> {
    return this.readyPromise_;
  }

  getError(): Error | null {
    return this.error_;
  }

  /** The underlying geotiff.js object (after {@link ready}). */
  getGeoTIFF(): GeoTIFFLike | null {
    return this.tiff_;
  }

  /** Number of images (full resolution + overviews) that are used for reading. */
  getLevelCount(): number {
    return this.levels_.length;
  }

  protected async open_(): Promise<GeoTIFFLike> {
    const o = this.options_;
    if (o.geotiff) {
      return o.geotiff;
    }
    if (o.arrayBuffer) {
      return fromArrayBuffer(o.arrayBuffer);
    }
    if (o.blob) {
      return typeof FileReader !== 'undefined' ? fromBlob(o.blob) : fromArrayBuffer(await o.blob.arrayBuffer());
    }
    if (o.url) {
      const remote = {
        headers: o.headers,
        credentials: o.credentials,
        maxRanges: o.maxRanges,
        allowFullFile: true,
        blockSize: o.blockSize ?? 65536,
        cacheSize: o.cacheSize ?? 100,
      };
      return fromUrl(o.url, remote);
    }
    throw new Error('DTMGeoTIFF: one of `url`, `blob`, `arrayBuffer` or `geotiff` is required');
  }

  /** Called with the number of images once the file is open. */
  protected onOpened_(_imageCount: number): void {}

  protected async init_(): Promise<void> {
    try {
      const tiff = await this.open_();
      const count = await tiff.getImageCount();
      const first = await tiff.getImage(0);
      const ref = getGeoReference(first);
      if (this.band_ >= first.getSamplesPerPixel()) {
        throw new Error(`DTMGeoTIFF: band ${this.band_} does not exist (${first.getSamplesPerPixel()} bands)`);
      }
      const levels: Level[] = [{image: first, width: ref.width, height: ref.height, resX: ref.resX, resY: ref.resY}];
      for (let i = 1; i < count; ++i) {
        const image = await tiff.getImage(i);
        const newSubfileType = (image.fileDirectory.getValue('NewSubfileType') as number | undefined) ?? 0;
        if (newSubfileType & 4 || image.getWidth() >= ref.width || image.getHeight() >= ref.height) {
          continue;
        }
        const width = image.getWidth();
        const height = image.getHeight();
        levels.push({image, width, height, resX: (ref.resX * ref.width) / width, resY: (ref.resY * ref.height) / height});
      }
      levels.sort((a, b) => b.width - a.width);
      let projection = getProjection(this.options_.projection) ?? this.getProjection();
      if (!projection) {
        const epsg = getEpsgFromGeoKeys(first);
        projection = epsg ? getProjection(epsg.code) : null;
        if (!projection && epsg?.geographic) {
          projection = getProjection('EPSG:4326'); // other geographic datums differ by metres only
        }
        if (!projection) {
          throw new Error(
            `DTMGeoTIFF: unknown projection${epsg ? ' ' + epsg.code : ''}; register it (shape-pipe-viewer/proj/proj4) or pass the \`projection\` option`,
          );
        }
      }
      this.fileNoData_ = first.getGDALNoData();
      this.tiff_ = tiff;
      this.levels_ = levels;
      this.reference_ = ref;
      this.createBlockCache_(first);
      this.setProjection(projection);
      this.extent_ = this.extent_ ?? ref.extent;
      this.onOpened_(count);
      this.setState('ready');
    } catch (e) {
      this.error_ = e instanceof Error ? e : new Error(String(e));
      this.setState('error');
      throw this.error_;
    }
  }

  override getMaxZoom(projection: ProjectionLike): number {
    if (this.maxZoom_ !== undefined) {
      return this.maxZoom_;
    }
    const proj = getProjection(projection);
    const rasterProj = this.getProjection();
    const ref = this.reference_;
    if (!ref || !proj || !rasterProj) {
      return super.getMaxZoom(projection);
    }
    let z = this.maxZoomCache_.get(proj.getCode());
    if (z === undefined) {
      const grid = this.tileGrid_ ?? createXYZ({projection: proj, tileSize: this.tileSize_});
      const [x0, y0, x1, y1] = ref.extent;
      z = getMaxZoomForPixelSize(grid, rasterProj, proj, [(x0 + x1) / 2, (y0 + y1) / 2], ref.resX, ref.resY);
      this.maxZoomCache_.set(proj.getCode(), z);
    }
    return z;
  }

  /** Min/max of the band (metres) from GDAL statistics metadata when present, otherwise `null` (no pixel scan). */
  async getMinMax(): Promise<{min: number; max: number} | null> {
    await this.ready();
    const first = this.levels_[0].image;
    for (const md of [await first.getGDALMetadata(this.band_), await first.getGDALMetadata()]) {
      const min = Number(md?.STATISTICS_MINIMUM);
      const max = Number(md?.STATISTICS_MAXIMUM);
      if (md && md.STATISTICS_MINIMUM !== undefined && Number.isFinite(min) && Number.isFinite(max)) {
        return {min: min * this.elevationScale_ + this.elevationOffset_, max: max * this.elevationScale_ + this.elevationOffset_};
      }
    }
    return null;
  }

  /**
   * Reads the window of the best fitting level that covers `extent` (raster CRS), snapped outwards to pixel
   * boundaries. The returned raster extent is the true georeferenced bounds of the pixels that were read.
   */
  protected async readWindow_(extent: Extent, gridSize: number, signal?: AbortSignal): Promise<ElevationRaster | null> {
    const ref = this.reference_!;
    const wantX = (extent[2] - extent[0]) / (gridSize * 1.5);
    const wantY = (extent[3] - extent[1]) / (gridSize * 1.5);
    let level = 0;
    for (let i = this.levels_.length - 1; i >= 0; --i) {
      const l = this.levels_[i];
      if (l.resX <= wantX && l.resY <= wantY) {
        level = i;
        break;
      }
    }
    const {image, width, height, resX, resY} = this.levels_[level];
    const [ox, oy] = ref.origin;
    const eps = 1e-6;
    const x0 = Math.max(0, Math.floor((extent[0] - ox) / resX + eps));
    const x1 = Math.min(width, Math.ceil((extent[2] - ox) / resX - eps));
    const y0 = Math.max(0, Math.floor((oy - extent[3]) / resY + eps));
    const y1 = Math.min(height, Math.ceil((oy - extent[1]) / resY - eps));
    if (x1 <= x0 || y1 <= y0) {
      return null;
    }
    let w = x1 - x0;
    let h = y1 - y0;
    // a window far beyond the tile resolution (e.g. no overviews) is decimated while reading
    const maxDim = gridSize * 4;
    if (Math.max(w, h) > maxDim) {
      const s = (gridSize * 2) / Math.max(w, h);
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }
    const key = `${level}:${x0},${y0},${x1},${y1}:${w}x${h}`;
    const cached = this.windowCache_.get(key);
    if (cached) {
      return cached;
    }
    const noData = this.noDataValue_ ?? this.fileNoData_;
    let data: ElevationRaster['data'];
    if (this.blockCache_ && w === x1 - x0 && h === y1 - y0) {
      data = await this.readBlocks_(level, x0, y0, x1, y1, signal);
    } else {
      const result = await image.readRasters({
        window: [x0, y0, x1, y1],
        width: w,
        height: h,
        samples: [this.band_],
        interleave: false,
        // bilinear decimation would blend no-data values into valid neighbours
        resampleMethod: noData === null ? 'bilinear' : 'nearest',
        pool: this.pool_ ?? undefined,
        signal,
      });
      data = (Array.isArray(result) ? result[0] : result) as ElevationRaster['data'];
    }
    const raster: ElevationRaster = {
      data,
      width: w,
      height: h,
      extent: [ox + x0 * resX, oy - y1 * resY, ox + x1 * resX, oy - y0 * resY],
      noData: noData === null ? null : data instanceof Float32Array ? Math.fround(noData) : noData,
    };
    this.windowCache_.set(key, raster);
    return raster;
  }

  /** Size of the cached blocks: the internal tiles, or strips grouped to about 256 rows. */
  protected blockSize_(image: GeoTIFFImage): [number, number] {
    const tw = image.getTileWidth();
    const th = image.getTileHeight();
    return image.isTiled ? [tw, th] : [tw, th * Math.max(1, Math.floor(256 / th))];
  }

  private createBlockCache_(first: GeoTIFFImage): void {
    const [bw, bh] = this.blockSize_(first);
    const bytes = bw * bh * Math.max(1, first.getSampleByteSize(this.band_));
    const entries = Math.floor(((this.options_.decodedCacheSize ?? 64) * 1024 * 1024) / bytes);
    this.blockCache_ = entries >= 1 && bw * bh <= MAX_CACHED_BLOCK ? new LRUCache(entries) : null;
  }

  /** One decoded block of a level; shared by concurrent readers, so it is not tied to one caller's signal. */
  private getBlock_(level: number, bx: number, by: number): Promise<BlockData> {
    const key = `${level}:${bx},${by}`;
    const cached = this.blockCache_!.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }
    let promise = this.pendingBlocks_.get(key);
    if (!promise) {
      const {image, width, height} = this.levels_[level];
      const [bw, bh] = this.blockSize_(image);
      promise = image
        .readRasters({
          window: [bx * bw, by * bh, Math.min(width, (bx + 1) * bw), Math.min(height, (by + 1) * bh)],
          samples: [this.band_],
          interleave: false,
          pool: this.pool_ ?? undefined,
        })
        .then((result) => {
          const data = (Array.isArray(result) ? result[0] : result) as BlockData;
          this.blockCache_?.set(key, data);
          return data;
        })
        .finally(() => this.pendingBlocks_.delete(key));
      this.pendingBlocks_.set(key, promise);
    }
    return promise;
  }

  /** Pixels `[x0, x1) × [y0, y1)` of a level, assembled from (cached) decoded blocks. */
  private async readBlocks_(level: number, x0: number, y0: number, x1: number, y1: number, signal?: AbortSignal): Promise<BlockData> {
    const {image, width, height} = this.levels_[level];
    const [bw, bh] = this.blockSize_(image);
    const jobs: Array<Promise<{bx: number; by: number; data: BlockData}>> = [];
    for (let by = Math.floor(y0 / bh); by <= Math.floor((y1 - 1) / bh); ++by) {
      for (let bx = Math.floor(x0 / bw); bx <= Math.floor((x1 - 1) / bw); ++bx) {
        jobs.push(this.getBlock_(level, bx, by).then((data) => ({bx, by, data})));
      }
    }
    const blocks = await abortable(Promise.all(jobs), signal);
    const w = x1 - x0;
    const out = new (blocks[0].data.constructor as new (n: number) => BlockData)(w * (y1 - y0));
    for (const {bx, by, data} of blocks) {
      const left = bx * bw;
      const top = by * bh;
      const rowLength = Math.min(width, left + bw) - left;
      const cx0 = Math.max(x0, left);
      const cx1 = Math.min(x1, left + rowLength);
      const cy1 = Math.min(y1, top + bh, height);
      for (let y = Math.max(y0, top); y < cy1; ++y) {
        const start = (y - top) * rowLength + (cx0 - left);
        out.set(data.subarray(start, start + cx1 - cx0) as any, (y - y0) * w + (cx0 - x0));
      }
    }
    return out;
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    await abortable(this.readyPromise_, signal);
    signal?.throwIfAborted();
    const rasterProj = this.getProjection()!;
    const tileExtent = this.getTileGrid(projection).getTileCoordExtent(tileCoord);
    const need = tileExtentInRaster(tileExtent, projection, rasterProj, gridSize, this.extent_);
    if (!need) {
      return null;
    }
    const raster = await this.readWindow_(need, gridSize, signal);
    signal?.throwIfAborted();
    return raster ? this.sampleRaster(raster, rasterProj, tileCoord, tileExtent, projection, gridSize) : null;
  }
}
