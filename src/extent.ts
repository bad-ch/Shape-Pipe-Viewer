export type Coordinate = number[];
export type Extent = number[];
export type Size = number[];

export function createEmpty(): Extent {
  return [Infinity, Infinity, -Infinity, -Infinity];
}

export function createOrUpdate(minX: number, minY: number, maxX: number, maxY: number, dest?: Extent): Extent {
  if (dest) {
    dest[0] = minX;
    dest[1] = minY;
    dest[2] = maxX;
    dest[3] = maxY;
    return dest;
  }
  return [minX, minY, maxX, maxY];
}

export function boundingExtent(coordinates: Coordinate[]): Extent {
  const extent = createEmpty();
  for (const c of coordinates) {
    extendCoordinate(extent, c);
  }
  return extent;
}

export function buffer(extent: Extent, value: number, dest?: Extent): Extent {
  return createOrUpdate(extent[0] - value, extent[1] - value, extent[2] + value, extent[3] + value, dest);
}

export function clone(extent: Extent): Extent {
  return extent.slice();
}

export function containsCoordinate(extent: Extent, coordinate: Coordinate): boolean {
  return containsXY(extent, coordinate[0], coordinate[1]);
}

export function containsExtent(e1: Extent, e2: Extent): boolean {
  return e1[0] <= e2[0] && e2[2] <= e1[2] && e1[1] <= e2[1] && e2[3] <= e1[3];
}

export function containsXY(extent: Extent, x: number, y: number): boolean {
  return extent[0] <= x && x <= extent[2] && extent[1] <= y && y <= extent[3];
}

export function equals(e1: Extent, e2: Extent): boolean {
  return e1[0] == e2[0] && e1[2] == e2[2] && e1[1] == e2[1] && e1[3] == e2[3];
}

export function extend(e1: Extent, e2: Extent): Extent {
  if (e2[0] < e1[0]) e1[0] = e2[0];
  if (e2[2] > e1[2]) e1[2] = e2[2];
  if (e2[1] < e1[1]) e1[1] = e2[1];
  if (e2[3] > e1[3]) e1[3] = e2[3];
  return e1;
}

export function extendCoordinate(extent: Extent, coordinate: Coordinate): void {
  if (coordinate[0] < extent[0]) extent[0] = coordinate[0];
  if (coordinate[0] > extent[2]) extent[2] = coordinate[0];
  if (coordinate[1] < extent[1]) extent[1] = coordinate[1];
  if (coordinate[1] > extent[3]) extent[3] = coordinate[1];
}

export function getArea(extent: Extent): number {
  return isEmpty(extent) ? 0 : getWidth(extent) * getHeight(extent);
}

export function getBottomLeft(extent: Extent): Coordinate {
  return [extent[0], extent[1]];
}
export function getBottomRight(extent: Extent): Coordinate {
  return [extent[2], extent[1]];
}
export function getTopLeft(extent: Extent): Coordinate {
  return [extent[0], extent[3]];
}
export function getTopRight(extent: Extent): Coordinate {
  return [extent[2], extent[3]];
}

export function getCenter(extent: Extent): Coordinate {
  return [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2];
}

export function getCorners(extent: Extent): Coordinate[] {
  return [getBottomLeft(extent), getBottomRight(extent), getTopRight(extent), getTopLeft(extent)];
}

export function getForViewAndSize(center: Coordinate, resolution: number, rotation: number, size: Size, dest?: Extent): Extent {
  const [x, y] = center;
  const dx = (resolution * size[0]) / 2;
  const dy = (resolution * size[1]) / 2;
  const cosRotation = Math.cos(rotation);
  const sinRotation = Math.sin(rotation);
  const xCos = dx * cosRotation;
  const xSin = dx * sinRotation;
  const yCos = dy * cosRotation;
  const ySin = dy * sinRotation;
  const xs = [x - xCos + ySin, x - xCos - ySin, x + xCos - ySin, x + xCos + ySin];
  const ys = [y - xSin - yCos, y - xSin + yCos, y + xSin + yCos, y + xSin - yCos];
  return createOrUpdate(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), dest);
}

export function getHeight(extent: Extent): number {
  return extent[3] - extent[1];
}

export function getWidth(extent: Extent): number {
  return extent[2] - extent[0];
}

export function getSize(extent: Extent): Size {
  return [extent[2] - extent[0], extent[3] - extent[1]];
}

export function getIntersection(e1: Extent, e2: Extent, dest?: Extent): Extent {
  const intersection = dest ?? createEmpty();
  if (intersects(e1, e2)) {
    intersection[0] = Math.max(e1[0], e2[0]);
    intersection[1] = Math.max(e1[1], e2[1]);
    intersection[2] = Math.min(e1[2], e2[2]);
    intersection[3] = Math.min(e1[3], e2[3]);
  } else {
    intersection[0] = intersection[1] = Infinity;
    intersection[2] = intersection[3] = -Infinity;
  }
  return intersection;
}

export function intersects(e1: Extent, e2: Extent): boolean {
  return e1[0] <= e2[2] && e1[2] >= e2[0] && e1[1] <= e2[3] && e1[3] >= e2[1];
}

export function isEmpty(extent: Extent): boolean {
  return extent[2] < extent[0] || extent[3] < extent[1];
}

export function scaleFromCenter(extent: Extent, value: number): void {
  const deltaX = ((extent[2] - extent[0]) / 2) * (value - 1);
  const deltaY = ((extent[3] - extent[1]) / 2) * (value - 1);
  extent[0] -= deltaX;
  extent[2] += deltaX;
  extent[1] -= deltaY;
  extent[3] += deltaY;
}

export function applyTransform(extent: Extent, transformFn: (input: number[], output?: number[], dimension?: number) => number[], dest?: Extent, stops = 10): Extent {
  const coordinates: number[] = [];
  const w = extent[2] - extent[0];
  const h = extent[3] - extent[1];
  const n = Math.max(1, stops);
  for (let i = 0; i <= n; ++i) {
    const t = i / n;
    coordinates.push(extent[0] + w * t, extent[1], extent[2], extent[1] + h * t, extent[2] - w * t, extent[3], extent[0], extent[3] - h * t);
  }
  const out = transformFn(coordinates, undefined, 2);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < out.length; i += 2) {
    if (Number.isFinite(out[i]) && Number.isFinite(out[i + 1])) {
      xs.push(out[i]);
      ys.push(out[i + 1]);
    }
  }
  if (!xs.length) {
    return createOrUpdate(Infinity, Infinity, -Infinity, -Infinity, dest);
  }
  return createOrUpdate(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), dest);
}
