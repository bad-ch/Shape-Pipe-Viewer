import BaseObject from '../Object';
import type {ViewState} from '../render/FrameState';
import type {Extent} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';

export type State = 'undefined' | 'loading' | 'ready' | 'error';
export type Attribution = string | string[] | ((frameState: any) => string | string[]);

export type Options = {
  attributions?: Attribution;
  projection?: ProjectionLike;
  state?: State;
  wrapX?: boolean;
  interpolate?: boolean;
};

/** `spv/source/Source` */
export default class Source extends BaseObject {
  private projection_: Projection | null;
  private attributions_: Attribution | null;
  private state_: State;
  protected wrapX: boolean;
  protected interpolate: boolean;

  constructor(options: Options = {}) {
    super();
    this.projection_ = getProjection(options.projection);
    this.attributions_ = options.attributions ?? null;
    this.state_ = options.state !== undefined ? options.state : 'ready';
    this.wrapX = options.wrapX !== undefined ? options.wrapX : false;
    this.interpolate = !!options.interpolate;
  }

  getAttributions(): Attribution | null {
    return this.attributions_;
  }
  setAttributions(attributions: Attribution | null | undefined): void {
    this.attributions_ = attributions ?? null;
    this.changed();
  }
  getProjection(): Projection | null {
    return this.projection_;
  }
  protected setProjection(projection: ProjectionLike): void {
    this.projection_ = getProjection(projection);
  }
  getState(): State {
    return this.state_;
  }
  protected setState(state: State): void {
    this.state_ = state;
    this.changed();
  }
  getInterpolate(): boolean {
    return this.interpolate;
  }
  /** Called by a map before each frame in which a layer with this source is visible. */
  prepareFrame(_viewState: ViewState): void {}
  /** Reloads the source data. */
  refresh(): void {
    this.changed();
  }
  getExtent?(): Extent | undefined;
}
