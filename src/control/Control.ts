import BaseObject from '../Object';
import type SpvMap from '../Map';
import type {MapEvent} from '../MapBrowserEvent';

export type ControlOptions = {
  element?: HTMLElement;
  render?: (e: MapEvent) => void;
  target?: HTMLElement | string;
};

/** `spv/control/Control` */
export default class Control extends BaseObject {
  protected element: HTMLElement;
  protected target_: HTMLElement | null = null;
  protected map_: SpvMap | null = null;
  protected listenerKeys: Array<() => void> = [];
  render: (e: MapEvent) => void;

  constructor(options: ControlOptions) {
    super();
    this.element = options.element ?? (typeof document !== 'undefined' ? document.createElement('div') : (null as any));
    this.render = options.render || (() => {});
    if (options.target) {
      this.setTarget(options.target);
    }
  }

  getMap(): SpvMap | null {
    return this.map_;
  }

  setMap(map: SpvMap | null): void {
    if (this.map_) {
      this.element?.remove();
    }
    for (const un of this.listenerKeys) un();
    this.listenerKeys.length = 0;
    this.map_ = map;
    if (this.map_) {
      const target = this.target_ ?? this.map_.getOverlayContainerStopEvent();
      target.appendChild(this.element);
      const m = this.map_;
      const handler = (e: any) => this.render(e);
      m.on('postrender', handler);
      this.listenerKeys.push(() => m.un('postrender', handler));
      m.render();
    }
  }

  setTarget(target: HTMLElement | string): void {
    this.target_ = typeof target === 'string' ? document.getElementById(target) : target;
  }
}
