import {fromUrl, fromUrls, type GeoTIFFImage, type Pool} from 'geotiff';
import proj4 from 'proj4';
import TileSource, {type Options as TileOptions} from './Tile';
import {getEpsgFromGeoKeys, getGeoReference, type GeoTIFFLike} from './DTMGeoTIFF';
import {getDefaultPool} from './geotiffPool';
import ImageTile from '../ImageTile';
import TileGrid from '../tilegrid/TileGrid';
import {RequestQueue} from '../net';
import {TileState} from '../Tile';
import {createCanvas, createContext} from '../render/canvas';
import {get as getProjection} from '../proj';
import {register} from '../proj/proj4';
import type Projection from '../proj/Projection';
import type {Extent} from '../extent';

export type Options = Omit<TileOptions, 'tileGrid' | 'state' | 'opaque' | 'tilePixelRatio'> & {
  /** URL of the Cloud Optimized GeoTIFF (read with HTTP range requests). */
  url: string;
  /** External overview files (`.ovr`) for a GeoTIFF without internal overviews. */
  overviewUrls?: string[];
  /**
   * Zero based bands to show: `[grey]`, `[grey, alpha]`, `[r, g, b]` or `[r, g, b, alpha]`
   * (default: the first three, plus the alpha band if there is one; `[0]` for files with less than three).
   */
  bands?: number[];
  /** Sample values shown as black / full intensity (default: 0 / 255 for 8 bit data, else the GDAL statistics). */
  min?: number;
  max?: number;
  /** Pixels with this value in all bands are transparent (default: the file's nodata value; `null` disables). */
  noDataValue?: number | null;
  /** Request headers for `url`. */
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  /** Accept servers that ignore `Range` and send the whole file (default false). */
  allowFullFile?: boolean;
  /** Block size of the range request cache in bytes (default 64 KiB). */
  blockSize?: number;
  /** Number of cached blocks (default 100). */
  blockCacheSize?: number;
  /** Max number of tiles that are read at the same time (default 6). */
  maxConcurrent?: number;
  /** Failed tiles are read again after this many ms (default 60000). */
  retryDelay?: number;
  /** geotiff.js worker pool for decompression (default: a shared pool of up to 4 workers; `null` = main thread). */
  pool?: Pool | null;
};

type Level = {image: GeoTIFFImage; mask: GeoTIFFImage | null; width: number; height: number; resX: number; resY: number};

/** Pixels of a tile: RGBA of a part of it, placed at `x`, `y` (tile pixels) with the size `dw`×`dh`. */
export type TilePixels = {data: Uint8ClampedArray; width: number; height: number; x: number; y: number; dw: number; dh: number};

const PHOTOMETRIC = {palette: 3, cmyk: 5, yCbCr: 6, cieLab: 8};
/** Bit of `NewSubfileType` of a transparency mask. */
const MASK_SUBFILE = 4;
/** Decoded tiles that are kept by default (bytes). */
const TILE_CACHE_BYTES = 192 * 1024 * 1024;

/** WGS 84 and ETRS89 UTM zones, the usual CRS of satellite scenes and aerial photos, need no registration. */
function registerUtm(code: string): Projection | null {
  const match = /^EPSG:(326|327|258)(\d\d)$/.exec(code);
  const zone = match ? Number(match[2]) : 0;
  if (!match || zone < 1 || zone > 60) return null;
  const datum = match[1] === '258' ? '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0' : '+datum=WGS84';
  proj4.defs(code, `+proj=utm +zone=${zone}${match[1] === '327' ? ' +south' : ''} ${datum} +units=m +no_defs`);
  register(proj4);
  return getProjection(code);
}

/** Internal tiles are read one by one when they have a handy size, so that every tile is decoded only once. */
function tileSizeOf(image: GeoTIFFImage): [number, number] {
  const size: [number, number] = [image.getTileWidth(), image.getTileHeight()];
  return image.isTiled && size.every((s) => s >= 128 && s <= 1024) ? size : [512, 512];
}

/**
 * `spv/source/COG` – aerial photos and satellite images from a Cloud Optimized GeoTIFF (north-up, any registered CRS),
 * to be shown by a `TileLayer`. Only the header and the internal tiles of the overview that fits the view are fetched
 * with HTTP range requests (`206 Partial Content`; the server must allow `Range`, and CORS for it in browsers).
 * The tile grid follows the file: its levels are the image and its overviews, in the CRS of the file.
 */
export default class COG extends TileSource {
  private options_: Options;
  private levels_: Level[] = [];
  private cache_ = new Map<string, ImageTile>();
  private queue_: RequestQueue;
  private retryDelay_: number;
  private pool_: Pool | null;
  private bands_: number[] = [];
  private min_ = 0;
  private max_ = 255;
  private alphaMax_ = 255;
  private noData_: number | null = null;
  private yCbCr_ = false;
  private extent_: Extent | undefined;
  private readyPromise_: Promise<void>;
  private error_: Error | null = null;

  constructor(options: Options) {
    super({
      attributions: options.attributions,
      projection: options.projection,
      interpolate: options.interpolate,
      cacheSize: options.cacheSize,
      zDirection: options.zDirection,
      key: options.key,
      state: 'loading',
    });
    this.options_ = options;
    this.queue_ = new RequestQueue(options.maxConcurrent ?? 6);
    this.retryDelay_ = options.retryDelay ?? 60000;
    this.pool_ = options.pool !== undefined ? options.pool : getDefaultPool();
    this.readyPromise_ = this.init_();
    this.readyPromise_.catch(() => undefined);
  }

  /** Resolves once metadata is read (extent, projection, tile grid); rejects if the file is unusable. */
  ready(): Promise<void> {
    return this.readyPromise_;
  }

  getError(): Error | null {
    return this.error_;
  }

  /** Bounds of the image in its CRS (after {@link ready}). */
  override getExtent(): Extent | undefined {
    return this.extent_;
  }

  private async open_(): Promise<GeoTIFFLike> {
    const o = this.options_;
    const remote = {
      headers: o.headers,
      credentials: o.credentials,
      maxRanges: 0,
      allowFullFile: o.allowFullFile ?? false,
      blockSize: o.blockSize ?? 65536,
      cacheSize: o.blockCacheSize ?? 100,
    };
    return o.overviewUrls?.length ? fromUrls(o.url, o.overviewUrls, remote) : fromUrl(o.url, remote);
  }

  private async init_(): Promise<void> {
    try {
      const tiff = await this.open_();
      const count = await tiff.getImageCount();
      const first = await tiff.getImage(0);
      const ref = getGeoReference(first);

      const levels: Level[] = [{image: first, mask: null, width: ref.width, height: ref.height, resX: ref.resX, resY: ref.resY}];
      const masks: GeoTIFFImage[] = [];
      for (let i = 1; i < count; ++i) {
        const image = await tiff.getImage(i);
        const type = (image.fileDirectory.getValue('NewSubfileType') as number | undefined) ?? 0;
        const width = image.getWidth();
        const height = image.getHeight();
        if (type & MASK_SUBFILE) {
          masks.push(image);
        } else if (width < ref.width && height < ref.height) {
          levels.push({image, mask: null, width, height, resX: (ref.resX * ref.width) / width, resY: (ref.resY * ref.height) / height});
        }
      }
      levels.sort((a, b) => b.width - a.width);
      for (const level of levels) {
        level.mask = masks.find((m) => m.getWidth() === level.width && m.getHeight() === level.height) ?? null;
      }

      await this.initBands_(first);
      this.setProjection(this.findProjection_(first));
      this.levels_ = levels;
      this.extent_ = ref.extent;

      // grid level 0 is the coarsest overview
      const grid = [...levels].reverse();
      const tileSizes = grid.map((l) => tileSizeOf(l.image));
      this.tileGrid = new TileGrid({extent: ref.extent, origin: ref.origin, resolutions: grid.map((l) => l.resX), tileSizes});
      if (this.options_.cacheSize === undefined) {
        const bytes = Math.max(...tileSizes.map(([w, h]) => w * h * 4));
        this.cacheSize_ = Math.max(16, Math.floor(TILE_CACHE_BYTES / bytes));
      }
      if (count === 1 && !this.options_.overviewUrls?.length && Math.max(ref.width, ref.height) > 2048) {
        console.warn(`COG: ${this.options_.url} has no overviews (${ref.width}×${ref.height}); zoomed out views will read much more data than necessary`);
      }
      this.setState('ready');
    } catch (e) {
      this.error_ = e instanceof Error ? e : new Error(String(e));
      console.warn(`COG: ${this.options_.url} cannot be used`, this.error_);
      this.setState('error');
      throw this.error_;
    }
  }

  private findProjection_(image: GeoTIFFImage): Projection {
    let projection = getProjection(this.options_.projection) ?? this.getProjection();
    if (projection) return projection;
    const epsg = getEpsgFromGeoKeys(image);
    projection = epsg ? (getProjection(epsg.code) ?? registerUtm(epsg.code)) : null;
    if (!projection && epsg?.geographic) {
      projection = getProjection('EPSG:4326'); // other geographic datums differ by metres only
    }
    if (!projection) {
      throw new Error(`COG: unknown projection${epsg ? ' ' + epsg.code : ''}; register it (shape-pipe-viewer/proj/proj4) or pass the \`projection\` option`);
    }
    return projection;
  }

  private async initBands_(image: GeoTIFFImage): Promise<void> {
    const o = this.options_;
    const samples = image.getSamplesPerPixel();
    const photometric = image.fileDirectory.getValue('PhotometricInterpretation') as number | undefined;
    if (photometric === PHOTOMETRIC.palette || photometric === PHOTOMETRIC.cmyk || photometric === PHOTOMETRIC.cieLab) {
      throw new Error('COG: palette, CMYK and CIELab images are not supported');
    }
    const extra = image.fileDirectory.getValue('ExtraSamples') as ArrayLike<number> | undefined;
    const alpha = samples > 3 && (extra?.[0] === 1 || extra?.[0] === 2);
    const bands = o.bands ?? (samples < 3 ? [0] : alpha ? [0, 1, 2, 3] : [0, 1, 2]);
    if (bands.length < 1 || bands.length > 4 || bands.some((b) => !(b >= 0 && b < samples))) {
      throw new Error(`COG: bands [${bands}] do not fit a file with ${samples} bands`);
    }
    this.bands_ = bands;
    this.yCbCr_ = photometric === PHOTOMETRIC.yCbCr && bands.length >= 3 && bands[0] === 0 && bands[1] === 1 && bands[2] === 2;
    this.noData_ = o.noDataValue !== undefined ? o.noDataValue : image.getGDALNoData();

    const bits = image.getBitsPerSample(bands[0]);
    const format = image.getSampleFormat(bands[0]); // 1 unsigned, 2 signed, 3 float
    const typeMax = format === 3 ? 1 : 2 ** (format === 2 ? bits - 1 : bits) - 1;
    this.alphaMax_ = typeMax;
    let min = o.min;
    let max = o.max;
    if ((min === undefined || max === undefined) && !(format !== 2 && format !== 3 && bits === 8)) {
      const stats = await image.getGDALMetadata(bands[0]);
      if (stats?.STATISTICS_MINIMUM !== undefined && stats.STATISTICS_MAXIMUM !== undefined) {
        min ??= Number(stats.STATISTICS_MINIMUM);
        max ??= Number(stats.STATISTICS_MAXIMUM);
      }
    }
    this.min_ = min ?? 0;
    this.max_ = max ?? typeMax;
  }

  /** RGBA pixels of a tile of the source's tile grid; `null` when the tile is outside of the image. */
  async readTile(tileCoord: number[]): Promise<TilePixels | null> {
    await this.ready();
    const grid = this.tileGrid!;
    const [z] = tileCoord;
    const level = this.levels_[this.levels_.length - 1 - z];
    if (!level) return null;
    const [tw, th] = grid.getTileSize(z);
    const [minX, , , maxY] = grid.getTileCoordExtent(tileCoord);
    const [ox, oy] = grid.getOrigin(z);
    // the tile in (fractional) pixels of the level; integers for square pixels
    const snap = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v);
    const left = snap((minX - ox) / level.resX);
    const top = snap((oy - maxY) / level.resY);
    const spanY = snap((th * level.resX) / level.resY);
    const x0 = Math.max(0, Math.floor(left));
    const y0 = Math.max(0, Math.floor(top));
    const x1 = Math.min(level.width, Math.ceil(left + tw));
    const y1 = Math.min(level.height, Math.ceil(top + spanY));
    if (x1 <= x0 || y1 <= y0) return null;

    const window = [x0, y0, x1, y1];
    const pool = this.pool_ ?? undefined;
    const [samples, mask] = await Promise.all([
      level.image.readRasters({window, samples: this.bands_, interleave: false, pool}),
      level.mask ? level.mask.readRasters({window, samples: [0], interleave: false, pool}) : null,
    ]);
    const width = x1 - x0;
    const height = y1 - y0;
    return {
      data: this.toRGBA_(samples as unknown as ArrayLike<number>[], (mask as unknown as ArrayLike<number>[] | null)?.[0], width * height),
      width,
      height,
      x: x0 - left,
      y: (y0 - top) * (th / spanY),
      dw: width,
      dh: height * (th / spanY),
    };
  }

  private toRGBA_(samples: ArrayLike<number>[], mask: ArrayLike<number> | undefined, length: number): Uint8ClampedArray {
    const colors = samples.length < 3 ? 1 : 3;
    const red = samples[0];
    const green = samples[colors === 3 ? 1 : 0];
    const blue = samples[colors === 3 ? 2 : 0];
    const alpha = samples.length > colors ? samples[colors] : null;
    const noData = this.noData_;
    const isNoData = noData === null ? null : Number.isNaN(noData) ? Number.isNaN : (v: number) => v === noData || v === Math.fround(noData);
    const min = this.min_;
    const scale = 255 / (this.max_ - min || 1);
    const out = new Uint8ClampedArray(length * 4);
    for (let i = 0, o = 0; i < length; ++i, o += 4) {
      const r = red[i];
      const g = green[i];
      const b = blue[i];
      if ((mask && !mask[i]) || (isNoData && isNoData(r) && isNoData(g) && isNoData(b))) continue;
      if (this.yCbCr_) {
        out[o] = r + 1.402 * (b - 128);
        out[o + 1] = r - 0.344136 * (g - 128) - 0.714136 * (b - 128);
        out[o + 2] = r + 1.772 * (g - 128);
      } else {
        out[o] = (r - min) * scale;
        out[o + 1] = (g - min) * scale;
        out[o + 2] = (b - min) * scale;
      }
      out[o + 3] = alpha ? (alpha[i] * 255) / this.alphaMax_ : 255;
    }
    return out;
  }

  private async loadTile_(tile: ImageTile): Promise<void> {
    const pixels = await this.readTile(tile.tileCoord);
    const [tw, th] = this.tileGrid!.getTileSize(tile.tileCoord[0]);
    const canvas = createCanvas(tw, th);
    const ctx = createContext(canvas);
    if (pixels) {
      const {data, width, height, x, y, dw, dh} = pixels;
      const image = ctx.createImageData(width, height);
      image.data.set(data);
      if (Number.isInteger(x) && Number.isInteger(y) && dw === width && dh === height) {
        ctx.putImageData(image, x, y);
      } else {
        const part = createContext(createCanvas(width, height));
        part.putImageData(image, 0, 0);
        ctx.drawImage(part.canvas, x, y, dw, dh);
      }
    }
    tile.setImage(canvas as CanvasImageSource);
  }

  override getTile(z: number, x: number, y: number): ImageTile {
    const key = `${z}/${x}/${y}`;
    let tile = this.cache_.get(key);
    if (tile && tile.getState() === TileState.ERROR && Date.now() - tile.errorTime >= this.retryDelay_) {
      tile = undefined;
    }
    if (tile) {
      this.cache_.delete(key);
    } else {
      const inside = this.tileGrid?.getFullTileRange(z)?.containsXY(x, y);
      tile = new ImageTile([z, x, y], inside ? `${this.options_.url}#${key}` : undefined, (t) => this.loadTile_(t), {queue: this.queue_});
    }
    // before the header is read there is no grid yet: such an empty tile must not stick
    if (this.tileGrid) this.cache_.set(key, tile);
    while (this.cache_.size > this.cacheSize_) {
      this.cache_.delete(this.cache_.keys().next().value as string);
    }
    return tile;
  }

  override clear(): void {
    this.cache_.clear();
  }
}
