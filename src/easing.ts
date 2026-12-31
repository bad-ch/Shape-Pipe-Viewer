export function easeIn(t: number): number {
  return t * t * t;
}

export function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function inAndOut(t: number): number {
  return 3 * t * t - 2 * t * t * t;
}

export function linear(t: number): number {
  return t;
}

export function upAndDown(t: number): number {
  if (t < 0.5) {
    return inAndOut(2 * t);
  }
  return 1 - inAndOut(2 * (t - 0.5));
}
