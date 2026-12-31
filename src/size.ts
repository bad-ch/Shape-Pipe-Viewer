export type Size = number[];

export function toSize(size: number | Size, dest?: Size): Size {
  if (Array.isArray(size)) {
    return size;
  }
  if (dest === undefined) {
    return [size, size];
  }
  dest[0] = size;
  dest[1] = size;
  return dest;
}

export function hasArea(size: Size): boolean {
  return size[0] > 0 && size[1] > 0;
}
