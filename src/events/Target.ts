import Disposable from '../Disposable';
import BaseEvent from './Event';

export type Listener = ((evt: any) => unknown) | {handleEvent: (evt: any) => unknown};
export type EventsKey = {target: Target; type: string; listener: Listener; once?: boolean};

/** Event target with the `spv/events/Target` API. */
export default class Target extends Disposable {
  private eventTarget_: any;
  private listeners_: Record<string, Listener[]> = {};

  constructor(target?: any) {
    super();
    this.eventTarget_ = target;
  }

  addEventListener(type: string, listener: Listener): void {
    if (!type || !listener) {
      return;
    }
    const listeners = (this.listeners_[type] ??= []);
    if (!listeners.includes(listener)) {
      listeners.push(listener);
    }
  }

  dispatchEvent(event: BaseEvent | string): boolean | void {
    const isString = typeof event === 'string';
    const type = isString ? event : event.type;
    const evt: BaseEvent = isString ? new BaseEvent(event) : event;
    if (!evt.target) {
      evt.target = this.eventTarget_ || this;
    }
    const listeners = this.listeners_[type];
    let propagate: unknown;
    if (listeners) {
      // iterate over a copy so that listeners may be removed while dispatching
      for (const l of listeners.slice()) {
        propagate = typeof l === 'function' ? l.call(this, evt) : l.handleEvent(evt);
        if (propagate === false || evt.propagationStopped) {
          propagate = false;
          break;
        }
      }
      return propagate as boolean | void;
    }
  }

  protected override disposeInternal(): void {
    this.listeners_ = {};
  }

  getListeners(type: string): Listener[] | undefined {
    return this.listeners_[type];
  }

  hasListener(type?: string): boolean {
    return type ? type in this.listeners_ : Object.keys(this.listeners_).length > 0;
  }

  removeEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners_[type];
    if (!listeners) {
      return;
    }
    const index = listeners.indexOf(listener);
    if (index !== -1) {
      listeners.splice(index, 1);
      if (listeners.length === 0) {
        delete this.listeners_[type];
      }
    }
  }
}
