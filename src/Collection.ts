import BaseEvent from './events/Event';
import BaseObject from './Object';

export const CollectionEventType = {ADD: 'add', REMOVE: 'remove'} as const;

export class CollectionEvent<T = any> extends BaseEvent {
  element: T;
  index: number;

  constructor(type: string, element: T, index: number) {
    super(type);
    this.element = element;
    this.index = index;
  }
}

export type CollectionOptions = {unique?: boolean};

/** `spv/Collection` */
export default class Collection<T = any> extends BaseObject {
  private unique_: boolean;
  private array_: T[];

  constructor(array?: T[], options?: CollectionOptions) {
    super();
    this.unique_ = !!options?.unique;
    this.array_ = array ? array : [];
    if (this.unique_) {
      for (let i = 0, ii = this.array_.length; i < ii; ++i) {
        this.assertUnique_(this.array_[i], i);
      }
    }
    this.updateLength_();
  }

  clear(): void {
    while (this.getLength() > 0) {
      this.pop();
    }
  }

  extend(arr: T[]): this {
    for (let i = 0, ii = arr.length; i < ii; ++i) {
      this.push(arr[i]);
    }
    return this;
  }

  forEach(f: (elem: T, index: number, array: T[]) => unknown): void {
    const array = this.array_;
    for (let i = 0, ii = array.length; i < ii; ++i) {
      f(array[i], i, array);
    }
  }

  getArray(): T[] {
    return this.array_;
  }

  item(index: number): T {
    return this.array_[index];
  }

  getLength(): number {
    return this.get('length');
  }

  insertAt(index: number, elem: T): void {
    if (index < 0 || index > this.getLength()) {
      throw new Error('Index out of bounds: ' + index);
    }
    if (this.unique_) {
      this.assertUnique_(elem);
    }
    this.array_.splice(index, 0, elem);
    this.updateLength_();
    this.dispatchEvent(new CollectionEvent(CollectionEventType.ADD, elem, index));
  }

  pop(): T | undefined {
    return this.removeAt(this.getLength() - 1);
  }

  push(elem: T): number {
    if (this.unique_) {
      this.assertUnique_(elem);
    }
    const n = this.getLength();
    this.insertAt(n, elem);
    return this.getLength();
  }

  remove(elem: T): T | undefined {
    const arr = this.array_;
    for (let i = 0, ii = arr.length; i < ii; ++i) {
      if (arr[i] === elem) {
        return this.removeAt(i);
      }
    }
    return undefined;
  }

  removeAt(index: number): T | undefined {
    if (index < 0 || index >= this.getLength()) {
      return undefined;
    }
    const prev = this.array_[index];
    this.array_.splice(index, 1);
    this.updateLength_();
    this.dispatchEvent(new CollectionEvent(CollectionEventType.REMOVE, prev, index));
    return prev;
  }

  setAt(index: number, elem: T): void {
    const n = this.getLength();
    if (index >= n) {
      this.insertAt(index, elem);
      return;
    }
    if (index < 0) {
      throw new Error('Index out of bounds: ' + index);
    }
    if (this.unique_) {
      this.assertUnique_(elem, index);
    }
    const prev = this.array_[index];
    this.array_[index] = elem;
    this.dispatchEvent(new CollectionEvent(CollectionEventType.REMOVE, prev, index));
    this.dispatchEvent(new CollectionEvent(CollectionEventType.ADD, elem, index));
  }

  private updateLength_(): void {
    this.set('length', this.array_.length);
  }

  private assertUnique_(elem: T, except?: number): void {
    for (let i = 0, ii = this.array_.length; i < ii; ++i) {
      if (this.array_[i] === elem && i !== except) {
        throw new Error('Duplicate item added to a unique collection');
      }
    }
  }
}
