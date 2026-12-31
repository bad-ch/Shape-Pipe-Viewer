import type Projection from '../proj/Projection';
import DTMSource, {type DTMOptions, type ElevationTile} from './DTM';

export type Options = DTMOptions & {
  /** Constant elevation in metres (default 0). */
  elevation?: number;
};

/**
 * Constant, unbounded elevation.
 * Tiles are returned as minimal 2×2 grids regardless of the requested `gridSize`
 * (the terrain accepts any grid size ≥ 2 for the elevation of a tile).
 */
export default class DTMFlat extends DTMSource {
  private elevation_: number;

  constructor(options: Options = {}) {
    super(options);
    this.elevation_ = options.elevation ?? 0;
  }

  getElevation(): number {
    return this.elevation_;
  }

  setElevation(elevation: number): void {
    this.elevation_ = elevation;
    this.changed();
  }

  override getMaxZoom(): number {
    return this.maxZoom_ ?? 18;
  }

  async loadElevationTile(tileCoord: number[], projection: Projection, _gridSize: number, signal?: AbortSignal): Promise<ElevationTile | null> {
    signal?.throwIfAborted();
    const e = this.elevation_;
    return {
      tileCoord,
      extent: this.getTileGrid(projection).getTileCoordExtent(tileCoord),
      width: 2,
      height: 2,
      data: new Float32Array(4).fill(e),
      minElevation: e,
      maxElevation: e,
    };
  }
}
