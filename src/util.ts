let uidCounter = 0;
const uidKey = Symbol('spv_uid');

/** `spv/util.getUid` */
export function getUid(obj: any): string {
  return (obj[uidKey] ??= String(++uidCounter));
}

export const VERSION = '0.1.0';

export function abstract(): never {
  throw new Error('Unimplemented abstract method.');
}

export function inherits(): void {}
