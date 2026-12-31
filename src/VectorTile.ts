import type Feature from './Feature';
import Tile, {TileState} from './Tile';
import type {TileCoord} from './tilegrid/TileGrid';
import type {RequestQueue} from './net';

export type TileFeaturesLoader = (tile: VectorTile) => Promise<Feature[]>;

/** `spv/VectorTile` – features are in the projection of the source's tile grid. */
export default class VectorTile extends Tile {
  src: string | undefined;
  private features_: Feature[] = [];
  private loader_: TileFeaturesLoader;

  constructor(tileCoord: TileCoord, src: string | undefined, loader: TileFeaturesLoader, queue?: RequestQueue) {
    super(tileCoord, src === undefined ? TileState.EMPTY : TileState.IDLE, queue);
    this.src = src;
    this.loader_ = loader;
  }

  getFeatures(): Feature[] {
    return this.features_;
  }

  setFeatures(features: Feature[]): void {
    this.features_ = features;
  }

  protected override async doLoad(): Promise<void> {
    if (this.src === undefined) {
      this.setState(TileState.EMPTY);
      return;
    }
    this.features_ = await this.loader_(this);
    this.setState(TileState.LOADED);
  }
}
