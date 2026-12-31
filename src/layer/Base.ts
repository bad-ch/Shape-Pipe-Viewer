import BaseObject from '../Object';
import type {Extent} from '../extent';
import {clamp} from '../math';

export type State = {
  layer: BaseLayer;
  opacity: number;
  visible: boolean;
  managed: boolean;
  extent?: Extent;
  zIndex: number | undefined;
  maxResolution: number;
  minResolution: number;
  minZoom: number;
  maxZoom: number;
};

export type Options = {
  className?: string;
  opacity?: number;
  visible?: boolean;
  extent?: Extent;
  zIndex?: number;
  minResolution?: number;
  maxResolution?: number;
  minZoom?: number;
  maxZoom?: number;
  properties?: Record<string, any>;
  [key: string]: any;
};

/** `spv/layer/Base` */
export default class BaseLayer extends BaseObject {
  private state_: State | null = null;
  protected className_: string;

  constructor(options: Options = {}) {
    super();
    this.className_ = options.className !== undefined ? options.className : 'spv-layer';
    const properties: Record<string, any> = {opacity: 1, visible: true, zIndex: undefined, maxResolution: undefined, minResolution: undefined, minZoom: undefined, maxZoom: undefined, extent: undefined, ...(options.properties ?? {})};
    for (const k of ['opacity', 'visible', 'zIndex', 'maxResolution', 'minResolution', 'minZoom', 'maxZoom', 'extent']) {
      if (options[k] !== undefined) properties[k] = options[k];
    }
    this.setProperties(properties, true);
    // opacity/visible need validation → go through setters
    this.setOpacity(properties.opacity);
  }

  getClassName(): string {
    return this.className_;
  }

  getLayerState(managed?: boolean): State {
    const state = (this.state_ ??= {
      layer: this,
      opacity: 1,
      visible: true,
      managed: true,
      zIndex: undefined,
      maxResolution: Infinity,
      minResolution: 0,
      minZoom: -Infinity,
      maxZoom: Infinity,
    } as State);
    state.opacity = clamp(this.getOpacity(), 0, 1);
    state.visible = this.getVisible();
    state.extent = this.getExtent();
    state.zIndex = this.getZIndex();
    state.maxResolution = this.getMaxResolution();
    state.minResolution = Math.max(this.getMinResolution(), 0);
    state.minZoom = this.getMinZoom();
    state.maxZoom = this.getMaxZoom();
    state.managed = managed === undefined ? true : managed;
    return state;
  }

  /** Returns this layer plus (for groups) its descendants. */
  getLayersArray(array?: BaseLayer[]): BaseLayer[] {
    const arr = array ?? [];
    arr.push(this);
    return arr;
  }

  getExtent(): Extent | undefined {
    return this.get('extent');
  }
  getMaxResolution(): number {
    return this.get('maxResolution') ?? Infinity;
  }
  getMinResolution(): number {
    return this.get('minResolution') ?? 0;
  }
  getMinZoom(): number {
    return this.get('minZoom') ?? -Infinity;
  }
  getMaxZoom(): number {
    return this.get('maxZoom') ?? Infinity;
  }
  getOpacity(): number {
    return this.get('opacity');
  }
  getVisible(): boolean {
    return this.get('visible');
  }
  getZIndex(): number | undefined {
    return this.get('zIndex');
  }
  setExtent(extent: Extent | undefined): void {
    this.set('extent', extent);
  }
  setMaxResolution(v: number | undefined): void {
    this.set('maxResolution', v);
  }
  setMinResolution(v: number | undefined): void {
    this.set('minResolution', v);
  }
  setMaxZoom(v: number | undefined): void {
    this.set('maxZoom', v);
  }
  setMinZoom(v: number | undefined): void {
    this.set('minZoom', v);
  }
  setOpacity(opacity: number): void {
    this.set('opacity', opacity);
  }
  setVisible(visible: boolean): void {
    this.set('visible', visible);
  }
  setZIndex(zindex: number | undefined): void {
    this.set('zIndex', zindex);
  }

  /** @internal map assignment (3D specific hooks are in `Layer`). */
  setMap(_map: any): void {}

  protected override disposeInternal(): void {
    this.state_ = null;
    super.disposeInternal();
  }
}
