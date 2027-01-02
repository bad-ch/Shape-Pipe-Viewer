export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function modulo(a: number, b: number): number {
  const r = a % b;
  return r * b < 0 ? r + b : r;
}

export function lerp(a: number, b: number, x: number): number {
  return a + x * (b - a);
}

export function toRadians(angleInDegrees: number): number {
  return (angleInDegrees * Math.PI) / 180;
}

export function toDegrees(angleInRadians: number): number {
  return (angleInRadians * 180) / Math.PI;
}

export function squaredDistance(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return dx * dx + dy * dy;
}

/** Normalizes an angle to (-PI, PI]. */
export function normalizeAngle(angle: number): number {
  return angle - 2 * Math.PI * Math.floor((angle + Math.PI) / (2 * Math.PI));
}

/** `resolution` rounded to half zoom steps: what depends on the zoom is not rebuilt on every change of it. */
export function snapResolution(resolution: number): number {
  return 2 ** (Math.round(Math.log2(resolution) * 2) / 2);
}

export function solveLinearSystem(): never {
  throw new Error('not implemented');
}
