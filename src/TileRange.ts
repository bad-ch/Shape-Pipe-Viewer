export default class TileRange {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;

  constructor(minX: number, maxX: number, minY: number, maxY: number) {
    this.minX = minX;
    this.maxX = maxX;
    this.minY = minY;
    this.maxY = maxY;
  }

  contains(tileCoord: number[]): boolean {
    return this.containsXY(tileCoord[1], tileCoord[2]);
  }
  containsTileRange(tileRange: TileRange): boolean {
    return this.minX <= tileRange.minX && tileRange.maxX <= this.maxX && this.minY <= tileRange.minY && tileRange.maxY <= this.maxY;
  }
  containsXY(x: number, y: number): boolean {
    return this.minX <= x && x <= this.maxX && this.minY <= y && y <= this.maxY;
  }
  equals(tileRange: TileRange): boolean {
    return this.minX == tileRange.minX && this.minY == tileRange.minY && this.maxX == tileRange.maxX && this.maxY == tileRange.maxY;
  }
  getHeight(): number {
    return this.maxY - this.minY + 1;
  }
  getWidth(): number {
    return this.maxX - this.minX + 1;
  }
  getSize(): number[] {
    return [this.getWidth(), this.getHeight()];
  }
  intersects(tileRange: TileRange): boolean {
    return this.minX <= tileRange.maxX && this.maxX >= tileRange.minX && this.minY <= tileRange.maxY && this.maxY >= tileRange.minY;
  }
}

export function createOrUpdate(minX: number, maxX: number, minY: number, maxY: number, tileRange?: TileRange): TileRange {
  if (tileRange !== undefined) {
    tileRange.minX = minX;
    tileRange.maxX = maxX;
    tileRange.minY = minY;
    tileRange.maxY = maxY;
    return tileRange;
  }
  return new TileRange(minX, maxX, minY, maxY);
}
