import type {Extent} from '../extent';
import {getIntersection, isEmpty} from '../extent';
import {equivalent, getTransform, transformExtent, type TransformFunction} from '../proj';
import type Projection from '../proj/Projection';
import {imageSize} from './canvas';

export type Affine = [number, number, number, number, number, number];

/** Source coordinates of the nodes of a regular grid laid over the target canvas. */
export type LookupGrid = {
  divisions: number;
  /** target canvas size in px */
  width: number;
  height: number;
  /** (divisions+1)² source x / y coordinates, row-major starting at the top-left canvas corner */
  x: Float64Array;
  y: Float64Array;
};

export const DEFAULT_DIVISIONS = 16;

/**
 * For the `(divisions+1)²` nodes of a grid over `targetExtent` (canvas px (0,0) = top-left corner), computes the
 * corresponding coordinates in the source projection using `transform` (target → source).
 */
export function createLookupGrid(targetExtent: Extent, width: number, height: number, transform: TransformFunction, divisions = DEFAULT_DIVISIONS): LookupGrid {
  const n = divisions + 1;
  const input = new Array<number>(n * n * 2);
  const w = targetExtent[2] - targetExtent[0];
  const h = targetExtent[3] - targetExtent[1];
  for (let j = 0; j < n; ++j) {
    for (let i = 0; i < n; ++i) {
      const k = (j * n + i) * 2;
      input[k] = targetExtent[0] + (w * i) / divisions;
      input[k + 1] = targetExtent[3] - (h * j) / divisions;
    }
  }
  const out = transform(input, undefined, 2);
  const x = new Float64Array(n * n);
  const y = new Float64Array(n * n);
  for (let k = 0; k < n * n; ++k) {
    x[k] = out[k * 2];
    y[k] = out[k * 2 + 1];
  }
  return {divisions, width, height, x, y};
}

/** Bilinearly interpolated source coordinate for the target canvas position (`px`, `py`). */
export function lookup(grid: LookupGrid, px: number, py: number, out: number[] = [0, 0]): number[] {
  const d = grid.divisions;
  const n = d + 1;
  const gx = Math.min(Math.max((px / grid.width) * d, 0), d);
  const gy = Math.min(Math.max((py / grid.height) * d, 0), d);
  const i = Math.min(Math.floor(gx), d - 1);
  const j = Math.min(Math.floor(gy), d - 1);
  const fx = gx - i;
  const fy = gy - j;
  const k00 = j * n + i;
  const k10 = k00 + 1;
  const k01 = k00 + n;
  const k11 = k01 + 1;
  const bi = (a: Float64Array) => a[k00] * (1 - fx) * (1 - fy) + a[k10] * fx * (1 - fy) + a[k01] * (1 - fx) * fy + a[k11] * fx * fy;
  out[0] = bi(grid.x);
  out[1] = bi(grid.y);
  return out;
}

/** Source map coordinate → pixel position in an image of `width`×`height` px covering `extent`. */
export function coordinateToPixel(x: number, y: number, extent: Extent, width: number, height: number, out: number[] = [0, 0]): number[] {
  out[0] = ((x - extent[0]) / (extent[2] - extent[0])) * width;
  out[1] = ((extent[3] - y) / (extent[3] - extent[1])) * height;
  return out;
}

/**
 * Affine transform `[a,b,c,d,e,f]` (canvas `setTransform` convention) mapping the triangle `src` onto `dst`
 * (each `[x0,y0,x1,y1,x2,y2]`), or `null` for degenerate triangles.
 */
export function affineFromTriangles(src: number[], dst: number[]): Affine | null {
  const [u0, v0, u1, v1, u2, v2] = src;
  const det = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const solve = (p0: number, p1: number, p2: number): [number, number, number] => [
    (p0 * (v1 - v2) + p1 * (v2 - v0) + p2 * (v0 - v1)) / det,
    (p0 * (u2 - u1) + p1 * (u0 - u2) + p2 * (u1 - u0)) / det,
    (p0 * (u1 * v2 - u2 * v1) + p1 * (u2 * v0 - u0 * v2) + p2 * (u0 * v1 - u1 * v0)) / det,
  ];
  const [a, c, e] = solve(dst[0], dst[2], dst[4]);
  const [b, d, f] = solve(dst[1], dst[3], dst[5]);
  return [a, b, c, d, e, f];
}

/** Resolution (source units per px) in `sourceProjection` equivalent to `resolution` in `targetProjection` at `center`. */
export function calculateSourceResolution(sourceProjection: Projection, targetProjection: Projection, center: number[], resolution: number): number {
  if (sourceProjection === targetProjection) return resolution;
  const t = getTransform(targetProjection, sourceProjection);
  const p = t([center[0], center[1]], undefined, 2);
  const px = t([center[0] + resolution, center[1]], undefined, 2);
  const py = t([center[0], center[1] + resolution], undefined, 2);
  const r = (Math.hypot(px[0] - p[0], px[1] - p[1]) + Math.hypot(py[0] - p[0], py[1] - p[1])) / 2;
  return Number.isFinite(r) && r > 0 ? r : resolution;
}

/** Extent of `targetExtent` in the source projection, clipped to the source projection extent when known. */
export function calculateSourceExtent(targetExtent: Extent, targetProjection: Projection, sourceProjection: Projection): Extent {
  if (equivalent(targetProjection, sourceProjection)) return targetExtent.slice();
  let extent = transformExtent(targetExtent, targetProjection, sourceProjection, 16);
  const limit = sourceProjection.getExtent();
  if (limit && !isEmpty(extent)) {
    extent = getIntersection(extent, limit);
  }
  return extent;
}

export type DrawOptions = {
  /** `false` disables image smoothing (nearest neighbour). Default `true`. */
  interpolate?: boolean;
  /** Restrict painting to this extent (in the extent space of the target). */
  clipExtent?: Extent;
  /** Round image edges outwards to whole pixels to avoid seams between adjacent images (default `true`). */
  snap?: boolean;
};

/** Draws `image` (covering `imageExtent`) into a canvas `width`×`height` covering `targetExtent`; both in the same projection. */
export function drawImageToExtent(ctx: CanvasRenderingContext2D, image: CanvasImageSource, imageExtent: Extent, targetExtent: Extent, width: number, height: number, options: DrawOptions = {}): void {
  const [iw, ih] = imageSize(image);
  if (!iw || !ih) return;
  const sx = width / (targetExtent[2] - targetExtent[0]);
  const sy = height / (targetExtent[3] - targetExtent[1]);
  let dx0 = (imageExtent[0] - targetExtent[0]) * sx;
  let dx1 = (imageExtent[2] - targetExtent[0]) * sx;
  let dy0 = (targetExtent[3] - imageExtent[3]) * sy;
  let dy1 = (targetExtent[3] - imageExtent[1]) * sy;
  if (dx1 < 0 || dy1 < 0 || dx0 > width || dy0 > height) return;
  if (options.snap !== false) {
    dx0 = Math.floor(dx0 + 1e-6);
    dy0 = Math.floor(dy0 + 1e-6);
    dx1 = Math.ceil(dx1 - 1e-6);
    dy1 = Math.ceil(dy1 - 1e-6);
  }
  ctx.save();
  ctx.imageSmoothingEnabled = options.interpolate !== false;
  const clip = options.clipExtent;
  if (clip) {
    const cx0 = (clip[0] - targetExtent[0]) * sx;
    const cx1 = (clip[2] - targetExtent[0]) * sx;
    const cy0 = (targetExtent[3] - clip[3]) * sy;
    const cy1 = (targetExtent[3] - clip[1]) * sy;
    ctx.beginPath();
    ctx.rect(cx0, cy0, cx1 - cx0, cy1 - cy0);
    ctx.clip();
  }
  ctx.drawImage(image, 0, 0, iw, ih, dx0, dy0, dx1 - dx0, dy1 - dy0);
  ctx.restore();
}

export type ReprojectSource = {
  image: CanvasImageSource;
  /** Extent covered by the image, in `projection`. */
  extent: Extent;
  projection: Projection;
};

export type ReprojectTarget = {
  extent: Extent;
  width: number;
  height: number;
  projection: Projection;
};

export type ReprojectOptions = {
  /** Grid cells per side (default 16). Each cell is drawn as two affine triangles. */
  divisions?: number;
  interpolate?: boolean;
};

/**
 * Paints `source.image` into `ctx` (canvas covering `target.extent` in `target.projection`), reprojecting from
 * `source.projection` through a coarse lookup grid; every grid cell is rendered as two affinely mapped triangles.
 */
export function reproject(ctx: CanvasRenderingContext2D, source: ReprojectSource, target: ReprojectTarget, options: ReprojectOptions = {}): void {
  if (equivalent(source.projection, target.projection)) {
    drawImageToExtent(ctx, source.image, source.extent, target.extent, target.width, target.height, {interpolate: options.interpolate});
    return;
  }
  const [iw, ih] = imageSize(source.image);
  if (!iw || !ih) return;
  const d = options.divisions ?? DEFAULT_DIVISIONS;
  const grid = createLookupGrid(target.extent, target.width, target.height, getTransform(target.projection, source.projection), d);
  const n = d + 1;
  const u = new Float64Array(n * n);
  const v = new Float64Array(n * n);
  const tmp = [0, 0];
  for (let k = 0; k < n * n; ++k) {
    coordinateToPixel(grid.x[k], grid.y[k], source.extent, iw, ih, tmp);
    u[k] = tmp[0];
    v[k] = tmp[1];
  }
  ctx.save();
  ctx.imageSmoothingEnabled = options.interpolate !== false;
  const cw = target.width / d;
  const ch = target.height / d;
  const tri = (a: number, b: number, c: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    if (!(Number.isFinite(u[a] + u[b] + u[c] + v[a] + v[b] + v[c]))) return;
    const minU = Math.min(u[a], u[b], u[c]);
    const maxU = Math.max(u[a], u[b], u[c]);
    const minV = Math.min(v[a], v[b], v[c]);
    const maxV = Math.max(v[a], v[b], v[c]);
    if (maxU < 0 || maxV < 0 || minU > iw || minV > ih) return;
    const m = affineFromTriangles([u[a], v[a], u[b], v[b], u[c], v[c]], [ax, ay, bx, by, cx, cy]);
    if (!m) return;
    // grow the clip triangle by ~0.5px so neighbouring triangles overlap instead of leaving hairline gaps
    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3;
    const grow = (x: number, y: number): [number, number] => {
      const l = Math.hypot(x - mx, y - my) || 1;
      return [x + ((x - mx) / l) * 0.7, y + ((y - my) / l) * 0.7];
    };
    const [gax, gay] = grow(ax, ay);
    const [gbx, gby] = grow(bx, by);
    const [gcx, gcy] = grow(cx, cy);
    const sx0 = Math.max(0, Math.floor(minU) - 1);
    const sy0 = Math.max(0, Math.floor(minV) - 1);
    const sx1 = Math.min(iw, Math.ceil(maxU) + 1);
    const sy1 = Math.min(ih, Math.ceil(maxV) + 1);
    if (sx1 <= sx0 || sy1 <= sy0) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(gax, gay);
    ctx.lineTo(gbx, gby);
    ctx.lineTo(gcx, gcy);
    ctx.closePath();
    ctx.clip();
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(source.image, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0);
    ctx.restore();
  };
  for (let j = 0; j < d; ++j) {
    for (let i = 0; i < d; ++i) {
      const k00 = j * n + i;
      const k10 = k00 + 1;
      const k01 = k00 + n;
      const k11 = k01 + 1;
      const x0 = i * cw;
      const x1 = (i + 1) * cw;
      const y0 = j * ch;
      const y1 = (j + 1) * ch;
      tri(k00, k10, k01, x0, y0, x1, y0, x0, y1);
      tri(k10, k11, k01, x1, y0, x1, y1, x0, y1);
    }
  }
  ctx.restore();
}
