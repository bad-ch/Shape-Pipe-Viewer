import Layer, {type Options as LayerOptions} from './Layer';
import type TileSource from '../source/Tile';
import type {DrapeRequest} from '../render/FrameState';
import {abortable} from '../net';
import {createCanvas, createContext, throwIfAborted, whenSourceReady, withGroupAlpha} from '../render/canvas';
import {calculateSourceExtent, calculateSourceResolution, drawImageToExtent, reproject} from '../render/reproject';
import {equivalent} from '../proj';
import {TileState} from '../Tile';
import {getCenter, getIntersection, isEmpty, type Extent} from '../extent';
import type ImageTile from '../ImageTile';
import type TileRange from '../TileRange';
import type TileGrid from '../tilegrid/TileGrid';
import type Projection from '../proj/Projection';

export type Options<S extends TileSource = TileSource> = LayerOptions<S> & {
  /** Parsed for compatibility; tiles are loaded for the requested extent only. */
  preload?: number;
  useInterimTilesOnError?: boolean;
  /** Max tiles composed for one request; coarser zoom levels are used beyond (default 64). */
  maxTiles?: number;
};

/** Max size in px of the intermediate mosaic used when reprojecting. */
const MAX_MOSAIC = 4096;
/** How many zoom levels are searched for a substitute of a missing tile. */
const MAX_FALLBACK_LEVELS = 4;

type Item = {image: CanvasImageSource; extent: Extent; clip?: Extent; z?: number};

/** `spv/layer/Tile` – a tiled raster layer, draped on the terrain through `drawTo`. */
export default class TileLayer<S extends TileSource = TileSource> extends Layer<S> {
  private maxTiles_: number;

  constructor(options: Options<S> = {}) {
    super(options);
    this.on('propertychange', () => this.changed());
    this.maxTiles_ = options.maxTiles ?? 64;
    this.setPreload(options.preload !== undefined ? options.preload : 0);
    this.setUseInterimTilesOnError(options.useInterimTilesOnError !== undefined ? options.useInterimTilesOnError : true);
  }

  getPreload(): number {
    return this.get('preload');
  }
  setPreload(preload: number): void {
    this.set('preload', preload);
  }
  getUseInterimTilesOnError(): boolean {
    return this.get('useInterimTilesOnError');
  }
  setUseInterimTilesOnError(use: boolean): void {
    this.set('useInterimTilesOnError', use);
  }

  override isDrapeable(): boolean {
    return true;
  }

  override async drawTo(request: DrapeRequest): Promise<void> {
    const source = this.getSource();
    const {ctx, extent, projection, width, height, signal} = request;
    if (!source || !(await whenSourceReady(source, signal))) return;
    throwIfAborted(signal);

    const sourceProjection = source.getProjection() ?? projection;
    const same = equivalent(sourceProjection, projection);
    const sourceExtent = same ? extent : calculateSourceExtent(extent, projection, sourceProjection);
    if (isEmpty(sourceExtent)) return;
    const sourceResolution = same ? request.resolution : calculateSourceResolution(sourceProjection, projection, getCenter(extent), request.resolution);
    const grid = source.getTileGridForProjection(sourceProjection);
    const pixelRatio = request.pixelRatio ?? 1;

    let z = grid.getZForResolution(sourceResolution, source.zDirection);
    let range = this.getTileRange(source, grid, sourceExtent, z, sourceProjection.canWrapX());
    while (range.getWidth() * range.getHeight() > this.maxTiles_ && z > grid.getMinZoom()) {
      range = this.getTileRange(source, grid, sourceExtent, --z, sourceProjection.canWrapX());
    }

    const tiles: ImageTile[] = [];
    const coords: number[][] = [];
    for (let x = range.minX; x <= range.maxX; ++x) {
      for (let y = range.minY; y <= range.maxY; ++y) {
        tiles.push(source.getTile(z, x, y, pixelRatio, sourceProjection) as ImageTile);
        coords.push([z, x, y]);
      }
    }
    await abortable(Promise.all(tiles.map((t) => t.load(signal))), signal);

    const items: Item[] = [];
    const fallbacks = new Map<string, Item>();
    // missing tiles are substituted in parallel, so many failing tiles cost one round of requests per level
    const jobs: Array<Promise<void>> = [];
    for (let i = 0; i < tiles.length; ++i) {
      const tile = tiles[i];
      const image = tile.getState() === TileState.LOADED ? tile.getImageOrNull() : null;
      const tileExtent = grid.getTileCoordExtent(coords[i]);
      if (image) {
        items.push({image, extent: tileExtent});
      } else if (tile.getState() === TileState.ERROR && this.getUseInterimTilesOnError()) {
        jobs.push(
          this.findFallback(source, grid, coords[i], tileExtent, sourceProjection, pixelRatio, signal).then((fb) => {
            if (fb) fallbacks.set(fb.key, fb.item);
          }),
        );
      }
    }
    if (jobs.length) await abortable(Promise.all(jobs), signal);
    throwIfAborted(signal);
    // substitutes from coarser levels go below the regular tiles
    const drawList = [...[...fallbacks.values()].sort((a, b) => (a.z ?? 0) - (b.z ?? 0)), ...items];
    if (!drawList.length) return;
    const interpolate = source.getInterpolate();

    if (same) {
      withGroupAlpha(ctx, width, height, (c) => {
        for (const item of drawList) {
          drawImageToExtent(c, item.image, item.extent, extent, width, height, {interpolate, clipExtent: item.clip});
        }
      });
      return;
    }

    const mosaicExtent = grid.getTileRangeExtent(z, range);
    const tileSize = grid.getTileSize(z);
    const scale = Math.min(1, MAX_MOSAIC / (range.getWidth() * tileSize[0]), MAX_MOSAIC / (range.getHeight() * tileSize[1]));
    const mosaic = createContext(createCanvas(range.getWidth() * tileSize[0] * scale, range.getHeight() * tileSize[1] * scale));
    for (const item of drawList) {
      drawImageToExtent(mosaic, item.image, item.extent, mosaicExtent, mosaic.canvas.width, mosaic.canvas.height, {clipExtent: item.clip, interpolate});
    }
    withGroupAlpha(ctx, width, height, (c) => {
      reproject(c, {image: mosaic.canvas as CanvasImageSource, extent: mosaicExtent, projection: sourceProjection}, {extent, width, height, projection}, {interpolate});
    });
  }

  private getTileRange(source: TileSource, grid: TileGrid, extent: Extent, z: number, canWrapX: boolean): TileRange {
    const range = grid.getTileRangeForExtentAndZ(extent, z);
    const full = grid.getFullTileRange(z);
    if (full) {
      const wrap = source.getWrapX() && canWrapX;
      range.minY = Math.max(range.minY, full.minY);
      range.maxY = Math.min(range.maxY, full.maxY);
      if (!wrap) {
        range.minX = Math.max(range.minX, full.minX);
        range.maxX = Math.min(range.maxX, full.maxX);
      }
    }
    const gridExtent = grid.getExtent();
    if (gridExtent && !isEmpty(getIntersection(extent, gridExtent))) {
      const limit = grid.getTileRangeForExtentAndZ(gridExtent, z);
      range.minY = Math.max(range.minY, limit.minY);
      range.maxY = Math.min(range.maxY, limit.maxY);
    }
    if (range.maxX < range.minX) range.maxX = range.minX - 1;
    if (range.maxY < range.minY) range.maxY = range.minY - 1;
    return range;
  }

  private async findFallback(source: TileSource, grid: TileGrid, coord: number[], tileExtent: Extent, projection: Projection, pixelRatio: number, signal?: AbortSignal): Promise<{key: string; item: Item} | null> {
    const center = getCenter(tileExtent);
    for (let zz = coord[0] - 1; zz >= Math.max(grid.getMinZoom(), coord[0] - MAX_FALLBACK_LEVELS); --zz) {
      const pc = grid.getTileCoordForCoordAndZ(center, zz);
      const parent = source.getTile(pc[0], pc[1], pc[2], pixelRatio, projection) as ImageTile;
      await abortable(parent.load(signal), signal);
      const image = parent.getState() === TileState.LOADED ? parent.getImageOrNull() : null;
      if (image) {
        return {key: pc.join('/') + '|' + coord.join('/'), item: {image, extent: grid.getTileCoordExtent(pc), clip: tileExtent, z: zz}};
      }
    }
    return null;
  }
}
