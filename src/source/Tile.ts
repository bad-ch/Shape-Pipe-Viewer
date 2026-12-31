import Source, {type Options as SourceOptions} from './Source';
import type Tile from '../Tile';
import type Projection from '../proj/Projection';
import {equivalent} from '../proj';
import {createForProjection} from '../tilegrid';
import type TileGrid from '../tilegrid/TileGrid';

export type Options = SourceOptions & {
  /** Max number of tiles kept in the source cache (default 512). */
  cacheSize?: number;
  opaque?: boolean;
  tilePixelRatio?: number;
  tileGrid?: TileGrid | null;
  transition?: number;
  key?: string;
  zDirection?: number | ((value: number, high: number, low: number) => number);
};

/** `spv/source/Tile` */
export default abstract class TileSource extends Source {
  protected tileGrid: TileGrid | null;
  protected opaque: boolean;
  protected tilePixelRatio: number;
  protected key_: string;
  protected cacheSize_: number;
  zDirection: number | ((value: number, high: number, low: number) => number);
  private tileGridForProjection_: Map<string, TileGrid> = new Map();

  constructor(options: Options = {}) {
    super({
      attributions: options.attributions,
      projection: options.projection,
      state: options.state,
      wrapX: options.wrapX,
      interpolate: options.interpolate !== undefined ? options.interpolate : true,
    });
    this.opaque = !!options.opaque;
    this.tilePixelRatio = options.tilePixelRatio ?? 1;
    this.tileGrid = options.tileGrid ?? null;
    this.key_ = options.key ?? '';
    this.cacheSize_ = options.cacheSize ?? 512;
    this.zDirection = options.zDirection ?? 0;
  }

  getOpaque(): boolean {
    return this.opaque;
  }

  getKey(): string {
    return this.key_;
  }

  setKey(key: string): void {
    if (this.key_ !== key) {
      this.key_ = key;
      this.changed();
    }
  }

  getWrapX(): boolean {
    return this.wrapX;
  }

  getTileGrid(): TileGrid | null {
    return this.tileGrid;
  }

  getTileGridForProjection(projection: Projection): TileGrid {
    const thisProj = this.getProjection();
    if (this.tileGrid && (!thisProj || equivalent(thisProj, projection))) {
      return this.tileGrid;
    }
    const key = projection.getCode();
    let grid = this.tileGridForProjection_.get(key);
    if (!grid) {
      grid = createForProjection(projection);
      this.tileGridForProjection_.set(key, grid);
    }
    return grid;
  }

  getTilePixelRatio(_pixelRatio?: number): number {
    return this.tilePixelRatio;
  }

  getGutterForProjection(_projection?: Projection): number {
    return 0;
  }

  getResolutions(projection?: Projection): number[] | null {
    const grid = projection ? this.getTileGridForProjection(projection) : this.tileGrid;
    return grid ? grid.getResolutions() : null;
  }

  /** Returns the (cached) tile; start loading it with `tile.load()`. */
  abstract getTile(z: number, x: number, y: number, pixelRatio: number, projection: Projection): Tile;

  /** Drops all cached tiles. */
  clear(): void {}

  override refresh(): void {
    this.clear();
    super.refresh();
  }
}
