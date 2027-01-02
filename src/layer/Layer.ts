import type {FrameState, DrapeRequest, ViewState} from '../render/FrameState';
import type Source from '../source/Source';
import type SpvMap from '../Map';
import BaseLayer, {type Options as BaseOptions} from './Base';
import {unByKey} from '../Observable';
import type {EventsKey} from '../events/Target';

export type Options<S extends Source = Source> = BaseOptions & {
  source?: S;
  map?: SpvMap;
};

/**
 * `spv/layer/Layer`. Layers are either
 * - *drapeable* 2D layers (`isDrapeable()`): they paint themselves into a canvas for a ground extent (`drawTo`), or
 * - *scene* layers (terrain, 3D tiles): they own three.js objects (`attachToScene`, `renderScene`, `detachFromScene`).
 */
export default class Layer<S extends Source = Source> extends BaseLayer {
  private source_: S | null;
  private sourceChangeKey_: EventsKey | EventsKey[] | null = null;
  protected map_: SpvMap | null = null;

  constructor(options: Options<S>) {
    super(options);
    this.source_ = null;
    if (options.map) {
      this.setMap(options.map);
    }
    if (options.source !== undefined) {
      this.setSource(options.source);
    }
  }

  getSource(): S | null {
    return this.source_;
  }

  setSource(source: S | null): void {
    if (this.sourceChangeKey_) {
      unByKey(this.sourceChangeKey_);
      this.sourceChangeKey_ = null;
    }
    this.source_ = source;
    if (source) {
      this.sourceChangeKey_ = source.on('change', () => this.handleSourceChange());
    }
    this.changed();
    this.onSourceSet(source);
  }

  protected onSourceSet(_source: S | null): void {}

  protected handleSourceChange(): void {
    this.changed();
  }

  getSourceState(): string {
    return this.source_ ? this.source_.getState() : 'undefined';
  }

  isReady(): boolean {
    return this.getSourceState() === 'ready';
  }

  override setMap(map: SpvMap | null): void {
    this.map_ = map;
  }

  getMapInternal(): SpvMap | null {
    return this.map_;
  }

  /** Draws the layer into `request.ctx`. Resolves when all data was available. Default: draws nothing. */
  isDrapeable(): boolean {
    return false;
  }

  drawTo(_request: DrapeRequest): Promise<void> {
    return Promise.resolve();
  }

  /** Called by the map before each frame in which the layer is visible. */
  prepareFrame(viewState: ViewState): void {
    this.source_?.prepareFrame(viewState);
  }

  /** True for layers that render three.js objects themselves. */
  isSceneLayer(): boolean {
    return false;
  }

  /** Scene layers: true while their objects take their heights from the terrain. */
  followsTerrain(): boolean {
    return false;
  }

  /** Scene layers: create objects below `map.getSceneRoot()`. */
  attachToScene(_map: SpvMap): void {}

  /** Scene layers: update objects for the new frame. Call `frameState.requestRender()` while content is loading. */
  renderScene(_frameState: FrameState): void {}

  detachFromScene(_map: SpvMap): void {}

  protected override disposeInternal(): void {
    if (this.sourceChangeKey_) {
      unByKey(this.sourceChangeKey_);
    }
    this.source_ = null;
    super.disposeInternal();
  }
}
