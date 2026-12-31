import type * as THREE from 'three';
import {FACES, UV_AXES, type Face} from './section';

/*
 * The cross-sections of the ground: what is below the terrain surface is solid, except where excavations removed it.
 */

/** What the cross-section needs to know about the terrain. */
export type Ground = {
  /** Height (m) of the drawn ground at `[x, y]`; `undefined` where none is drawn. */
  height(x: number, y: number): number | undefined;
  /** The drawn ground along a line: pieces `t0, t1, h0, h1` with straight height, `t` from 0 to 1. */
  profile(x0: number, y0: number, x1: number, y1: number): number[];
  /** Heights (m) `[low, high]` without ground at `[x, y]`, from excavations. */
  holes(x: number, y: number): Array<[number, number]>;
  /** False if there are no holes anywhere. */
  hasHoles: boolean;
  /** Lowest and highest ground (m) around the box. */
  range: [number, number];
};

export type GroundBox = {
  /** Half edges in the frame of the box. */
  half: THREE.Vector3;
  /** Height (m) of the centre of the box. */
  height: number;
  /** `[x, y]` in the view projection of a point of the box frame. */
  toMap(x: number, z: number): number[];
};

/** Triangles (`u, v` per corner) and outline segments (`u0, v0, u1, v1`) of one face. */
export type GroundSection = {face: Face; triangles: number[]; outline: number[]};

export function sectionGround(ground: Ground, box: GroundBox): GroundSection[] {
  return FACES.map((face) => (face.axis === 1 ? levelFace(ground, box, face) : uprightFace(ground, box, face)));
}

/** `parts` without the range from `low` to `high`. */
function subtract(parts: Array<[number, number]>, low: number, high: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of parts) {
    if (high <= a || low >= b) out.push([a, b]);
    else {
      if (low > a) out.push([a, low]);
      if (high < b) out.push([high, b]);
    }
  }
  return out;
}

/** The sides of the box: soil from the bottom of the face up to the ground. */
function uprightFace(ground: Ground, box: GroundBox, face: Face): GroundSection {
  const {half} = box;
  const hu = half.getComponent(UV_AXES[face.axis][0]);
  const top = half.y;
  const bottom = -half.y;
  const at = (u: number) => (face.axis === 0 ? box.toMap(face.sign * half.x, u) : box.toMap(u, face.sign * half.z));
  const triangles: number[] = [];
  const outline: number[] = [];

  /** The ranges of `v` with soil at `u`, below the ground level `v`. Empty (not missing) where it just reaches the face. */
  const soil = (u: number, v: number): Array<[number, number]> => {
    let parts: Array<[number, number]> = v < bottom - 1e-6 ? [] : [[bottom, Math.max(bottom, Math.min(v, top))]];
    if (ground.hasHoles && parts.length) {
      const [x, y] = at(u);
      for (const [low, high] of ground.holes(x, y)) parts = subtract(parts, low - box.height, high - box.height);
    }
    return parts;
  };

  const quad = (u0: number, a: [number, number], u1: number, b: [number, number]) => {
    triangles.push(u0, a[0], u1, b[0], u1, b[1], u0, a[0], u1, b[1], u0, a[1]);
    // the ground surface and the edges of holes
    if (a[0] > bottom + 1e-6 || b[0] > bottom + 1e-6) outline.push(u0, a[0], u1, b[0]);
    if (a[1] < top - 1e-6 || b[1] < top - 1e-6) outline.push(u0, a[1], u1, b[1]);
  };

  const strip = (u0: number, v0: number, u1: number, v1: number) => {
    const a = soil(u0, v0);
    const b = soil(u1, v1);
    if (a.length === b.length) {
      a.forEach((part, i) => quad(u0, part, u1, b[i]));
    } else {
      const middle = (u0 + u1) / 2;
      for (const part of a) quad(u0, part, middle, part);
      for (const part of b) quad(middle, part, u1, part);
    }
  };

  const from = at(-hu);
  const to = at(hu);
  const pieces = ground.profile(from[0], from[1], to[0], to[1]);
  // excavations are found by sampling
  const step = ground.hasHoles ? Math.max(0.25, hu / 256) : Infinity;
  for (let i = 0; i + 3 < pieces.length; i += 4) {
    const u0 = hu * (2 * pieces[i] - 1);
    const u1 = hu * (2 * pieces[i + 1] - 1);
    const v0 = pieces[i + 2] - box.height;
    const v1 = pieces[i + 3] - box.height;
    const stops = [0, 1];
    // where the ground crosses the bottom or the top of the box
    for (const level of [bottom, top]) {
      const f = (level - v0) / (v1 - v0);
      if (f > 0 && f < 1) stops.push(f);
    }
    const n = Math.ceil((u1 - u0) / step);
    for (let k = 1; k < n; k++) stops.push(k / n);
    stops.sort((a, b) => a - b);
    for (let k = 0; k + 1 < stops.length; k++) {
      const a = stops[k];
      const b = stops[k + 1];
      if (b - a > 1e-9) strip(u0 + (u1 - u0) * a, v0 + (v1 - v0) * a, u0 + (u1 - u0) * b, v0 + (v1 - v0) * b);
    }
  }
  return {face, triangles, outline};
}

/** Bottom and top of the box: soil where the ground is above the face (marching squares). */
function levelFace(ground: Ground, box: GroundBox, face: Face): GroundSection {
  const {half} = box;
  const level = box.height + face.sign * half.y;
  const triangles: number[] = [];
  const outline: number[] = [];
  const soil = (u: number, v: number): boolean => {
    const [x, y] = box.toMap(u, v);
    const h = ground.height(x, y);
    return h !== undefined && h > level && !(ground.hasHoles && ground.holes(x, y).some(([low, high]) => level > low && level < high));
  };
  const rectangle = (u0: number, v0: number, u1: number, v1: number) => triangles.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  // nothing to search when all of the ground is below the face, or all of it above
  if (ground.range[1] <= level) return {face, triangles, outline};
  if (ground.range[0] > level && !ground.hasHoles) {
    rectangle(-half.x, -half.z, half.x, half.z);
    return {face, triangles, outline};
  }

  const nx = Math.min(128, Math.max(4, Math.ceil(2 * half.x * 2)));
  const nz = Math.min(128, Math.max(4, Math.ceil(2 * half.z * 2)));
  const u = (i: number) => -half.x + (2 * half.x * i) / nx;
  const v = (j: number) => -half.z + (2 * half.z * j) / nz;
  const nodes: boolean[] = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) nodes.push(soil(u(i), v(j)));
  if (nodes.every(Boolean)) {
    rectangle(-half.x, -half.z, half.x, half.z);
    return {face, triangles, outline};
  }

  /** The border of the soil between a point with and one without it. */
  const border = (a: number[], b: number[]): number[] => {
    let inside = a;
    let outside = b;
    for (let i = 0; i < 10; i++) {
      const middle = [(inside[0] + outside[0]) / 2, (inside[1] + outside[1]) / 2];
      if (soil(middle[0], middle[1])) inside = middle;
      else outside = middle;
    }
    return inside;
  };

  for (let j = 0; j < nz; j++) {
    // full cells next to each other become one rectangle
    let run = -1;
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const corners = i < nx ? [nodes[k], nodes[k + 1], nodes[k + nx + 2], nodes[k + nx + 1]] : [];
      if (corners.length && corners.every(Boolean)) {
        if (run < 0) run = i;
        continue;
      }
      if (run >= 0) rectangle(u(run), v(j), u(i), v(j + 1));
      run = -1;
      if (!corners.some(Boolean)) continue;
      const points = [
        [u(i), v(j)],
        [u(i + 1), v(j)],
        [u(i + 1), v(j + 1)],
        [u(i), v(j + 1)],
      ];
      const polygon: Array<{point: number[]; border: boolean}> = [];
      for (let c = 0; c < 4; c++) {
        const d = (c + 1) % 4;
        if (corners[c]) polygon.push({point: points[c], border: false});
        if (corners[c] !== corners[d]) polygon.push({point: corners[c] ? border(points[c], points[d]) : border(points[d], points[c]), border: true});
      }
      for (let c = 2; c < polygon.length; c++) triangles.push(...polygon[0].point, ...polygon[c - 1].point, ...polygon[c].point);
      polygon.forEach((p, c) => {
        const next = polygon[(c + 1) % polygon.length];
        if (p.border && next.border) outline.push(...p.point, ...next.point);
      });
    }
  }
  return {face, triangles, outline};
}
