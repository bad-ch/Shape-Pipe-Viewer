import type {EventsKey, Listener} from './events/Target';
import EventTarget from './events/Target';
import BaseEvent from './events/Event';

/** `spv/Observable`: events with change counter. */
export default class Observable extends EventTarget {
  private revision_ = 0;

  changed(): void {
    ++this.revision_;
    this.dispatchEvent('change');
  }

  getRevision(): number {
    return this.revision_;
  }

  on(type: string | string[], listener: Listener): EventsKey | EventsKey[] {
    if (Array.isArray(type)) {
      return type.map((t) => this.on(t, listener) as EventsKey);
    }
    this.addEventListener(type, listener);
    return {target: this, type, listener};
  }

  once(type: string | string[], listener: Listener): EventsKey | EventsKey[] {
    if (Array.isArray(type)) {
      return type.map((t) => this.once(t, listener) as EventsKey);
    }
    const wrapper = (evt: BaseEvent) => {
      this.removeEventListener(type, wrapper);
      return typeof listener === 'function' ? listener.call(this, evt) : listener.handleEvent(evt);
    };
    this.addEventListener(type, wrapper);
    return {target: this, type, listener: wrapper, once: true};
  }

  un(type: string | string[], listener: Listener): void {
    if (Array.isArray(type)) {
      type.forEach((t) => this.un(t, listener));
      return;
    }
    this.removeEventListener(type, listener);
  }
}

export function unByKey(key: EventsKey | EventsKey[]): void {
  if (Array.isArray(key)) {
    key.forEach(unByKey);
  } else {
    key.target.removeEventListener(key.type, key.listener);
  }
}
