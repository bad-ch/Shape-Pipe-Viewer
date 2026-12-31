import BaseEvent from './events/Event';
import Observable from './Observable';

export class ObjectEvent extends BaseEvent {
  key: string;
  oldValue: any;

  constructor(type: string, key: string, oldValue: any) {
    super(type);
    this.key = key;
    this.oldValue = oldValue;
  }
}

/** `spv/Object`: key-value store with `change:key` notification. */
export default class BaseObject extends Observable {
  private values_: Record<string, any> | null = null;

  constructor(values?: Record<string, any>) {
    super();
    if (values) {
      this.setProperties(values);
    }
  }

  get(key: string): any {
    return this.values_ ? this.values_[key] : undefined;
  }

  getKeys(): string[] {
    return (this.values_ && Object.keys(this.values_)) || [];
  }

  getProperties(): Record<string, any> {
    return (this.values_ && {...this.values_}) || {};
  }

  hasProperties(): boolean {
    return !!this.values_;
  }

  notify(key: string, oldValue: any): void {
    this.dispatchEvent(new ObjectEvent(`change:${key}`, key, oldValue));
    this.dispatchEvent(new ObjectEvent('propertychange', key, oldValue));
  }

  addChangeListener(key: string, listener: (evt: any) => unknown): void {
    this.addEventListener(`change:${key}`, listener);
  }

  removeChangeListener(key: string, listener: (evt: any) => unknown): void {
    this.removeEventListener(`change:${key}`, listener);
  }

  set(key: string, value: any, silent?: boolean): void {
    const values = (this.values_ ??= {});
    if (silent) {
      values[key] = value;
    } else {
      const oldValue = values[key];
      values[key] = value;
      if (oldValue !== value) {
        this.notify(key, oldValue);
      }
    }
  }

  setProperties(values: Record<string, any>, silent?: boolean): void {
    for (const key in values) {
      this.set(key, values[key], silent);
    }
  }

  applyProperties(source: BaseObject): void {
    if (source.values_) {
      Object.assign((this.values_ ??= {}), source.values_);
    }
  }

  unset(key: string, silent?: boolean): void {
    if (this.values_ && key in this.values_) {
      const oldValue = this.values_[key];
      delete this.values_[key];
      if (Object.keys(this.values_).length === 0) {
        this.values_ = null;
      }
      if (!silent) {
        this.notify(key, oldValue);
      }
    }
  }
}
