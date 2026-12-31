import * as THREE from 'three';

/*
 * Cross-sections of triangle meshes with the faces of a box, worked out in the frame of the box: metres from its centre,
 * x east, y up, z south. Every face has its own plane coordinates `(u, v)`; on the upright faces `v` is up.
 * Lists are flat: segments are `u0, v0, u1, v1` each, a chain or loop is `u0, v0, u1, v1, …`, triangles are three
 * corners each.
 */

export type Axis = 0 | 1 | 2;
export type Face = {axis: Axis; sign: 1 | -1};

export const FACES: readonly Face[] = [
  {axis: 0, sign: 1},
  {axis: 0, sign: -1},
  {axis: 1, sign: 1},
  {axis: 1, sign: -1},
  {axis: 2, sign: 1},
  {axis: 2, sign: -1},
];

/** The axes of the box frame along `u` and `v` of a face, by the axis of its normal. */
export const UV_AXES: readonly (readonly [Axis, Axis])[] = [
  [2, 1],
  [0, 2],
  [0, 1],
];

/** Coordinates closer than this (metres) to a face count as on it. */
const SNAP = 1e-6;
/** Loops with less area (m²) are not filled. */
const MIN_AREA = 1e-6;

/** Appends the point of a face `depth` metres inside the box. */
export function facePoint(face: Face, half: THREE.Vector3, u: number, v: number, depth: number, out: number[]): void {
  const [iu, iv] = UV_AXES[face.axis];
  const i = out.length;
  out.push(0, 0, 0);
  out[i + face.axis] = face.sign * (half.getComponent(face.axis) - depth);
  out[i + iu] = u;
  out[i + iv] = v;
}

/**
 * Cuts triangles with the plane `coords[axis] = offset` and appends the segments to `out`. `coords` has three values per
 * vertex; `start` and `count` are a range of `index`, else of the vertices.
 */
export function sliceTriangles(coords: ArrayLike<number>, index: ArrayLike<number> | null, start: number, count: number, axis: Axis, offset: number, out: number[]): void {
  const [iu, iv] = UV_AXES[axis];
  const d = [0, 0, 0];
  const k = [0, 0, 0];
  for (let t = start; t + 2 < start + count; t += 3) {
    let above = 0;
    for (let c = 0; c < 3; c++) {
      k[c] = (index ? index[t + c] : t + c) * 3;
      const x = coords[k[c] + axis] - offset;
      d[c] = Math.abs(x) < SNAP ? 0 : x;
      if (d[c] >= 0) above |= 1 << c;
    }
    if (above === 0 || above === 7) continue;
    // the corner that is alone on its side
    const lone = above === 1 || above === 6 ? 0 : above === 2 || above === 5 ? 1 : 2;
    for (let s = 1; s <= 2; s++) {
      const other = (lone + s) % 3;
      const f = d[lone] / (d[lone] - d[other]);
      out.push(
        coords[k[lone] + iu] + (coords[k[other] + iu] - coords[k[lone] + iu]) * f,
        coords[k[lone] + iv] + (coords[k[other] + iv] - coords[k[lone] + iv]) * f,
      );
    }
  }
}

// ---- chains -----------------------------------------------------------------------------------------------------------

export type Chains = {loops: number[][]; open: number[][]};

/** An edge between two nodes, straight or along a chain. */
type Edge = {a: number; b: number; path: number[] | null};

/** Gives points which are at most `tolerance` apart the same number. */
function createNodes(tolerance: number): {points: number[]; id(u: number, v: number): number} {
  const grid = new Map<number, number[]>();
  const points: number[] = [];
  return {
    points,
    id(u, v) {
      const i = Math.floor(u / tolerance);
      const j = Math.floor(v / tolerance);
      for (let a = i - 1; a <= i + 1; a++) {
        for (let b = j - 1; b <= j + 1; b++) {
          for (const n of grid.get(a * 1e8 + b) ?? []) if (Math.hypot(points[2 * n] - u, points[2 * n + 1] - v) <= tolerance) return n;
        }
      }
      const n = points.length / 2;
      points.push(u, v);
      const cell = grid.get(i * 1e8 + j);
      if (cell) cell.push(n);
      else grid.set(i * 1e8 + j, [n]);
      return n;
    },
  };
}

/** Appends the points of `source`, skipping one that repeats the last. */
function append(target: number[], source: number[], reverse: boolean): void {
  for (let i = 0; i < source.length; i += 2) {
    const j = reverse ? source.length - 2 - i : i;
    const n = target.length;
    if (n && Math.abs(target[n - 2] - source[j]) < SNAP && Math.abs(target[n - 1] - source[j + 1]) < SNAP) continue;
    target.push(source[j], source[j + 1]);
  }
}

/** Follows the edges from end to end; chains that come back to their start are loops. */
function walk(edges: Edge[], points: number[]): Chains {
  const adjacent = new Map<number, number[]>();
  const connect = (node: number, edge: number) => {
    const list = adjacent.get(node);
    if (list) list.push(edge);
    else adjacent.set(node, [edge]);
  };
  edges.forEach((e, i) => {
    connect(e.a, i);
    connect(e.b, i);
  });
  const used = new Uint8Array(edges.length);
  const result: Chains = {loops: [], open: []};
  const follow = (start: number) => {
    const chain: number[] = [];
    let node = start;
    for (;;) {
      const i = adjacent.get(node)!.find((j) => !used[j]);
      if (i === undefined) break;
      used[i] = 1;
      const e = edges[i];
      const forward = e.a === node;
      const next = forward ? e.b : e.a;
      if (e.path) append(chain, e.path, !forward);
      else append(chain, [points[2 * node], points[2 * node + 1], points[2 * next], points[2 * next + 1]], false);
      node = next;
      if (node === start) break;
    }
    if (node !== start) {
      result.open.push(chain);
      return;
    }
    const n = chain.length;
    if (n >= 4 && Math.abs(chain[0] - chain[n - 2]) < SNAP && Math.abs(chain[1] - chain[n - 1]) < SNAP) chain.length -= 2;
    if (chain.length >= 6) result.loops.push(chain);
  };
  // open chains first: they start and end where an odd number of edges meet
  for (const [node, list] of adjacent) {
    if (list.length % 2) while (list.some((i) => !used[i])) follow(node);
  }
  edges.forEach((e, i) => {
    if (!used[i]) follow(e.a);
  });
  return result;
}

/**
 * Joins segments with common ends. A segment that is there twice lies between two touching solids and is dropped. If
 * (nearly) all of them are there twice, the mesh has both sides of its surfaces: then each of those counts once.
 */
export function chainSegments(segments: ArrayLike<number>, tolerance = 1e-3): Chains {
  const nodes = createNodes(tolerance);
  const found = new Map<number, {a: number; b: number; n: number}>();
  for (let i = 0; i < segments.length; i += 4) {
    const a = nodes.id(segments[i], segments[i + 1]);
    const b = nodes.id(segments[i + 2], segments[i + 3]);
    if (a === b) continue;
    const key = a < b ? a * 1e7 + b : b * 1e7 + a;
    const edge = found.get(key);
    if (edge) edge.n++;
    else found.set(key, {a, b, n: 1});
  }
  let single = 0;
  for (const {n} of found.values()) if (n % 2) single++;
  const sides = single * 10 < found.size ? 2 : 1;
  const edges: Edge[] = [];
  for (const {a, b, n} of found.values()) if (Math.ceil(n / sides) % 2) edges.push({a, b, path: null});
  return walk(edges, nodes.points);
}

/** Joins open chains whose ends are at most `tolerance` apart; a chain may close itself. */
export function joinChains(chains: number[][], tolerance: number): Chains {
  const nodes = createNodes(tolerance);
  const edges = chains.map((path) => ({a: nodes.id(path[0], path[1]), b: nodes.id(path[path.length - 2], path[path.length - 1]), path}));
  return walk(edges, nodes.points);
}

/** The distance between the two ends of a chain. */
export function chainGap(chain: number[]): number {
  return Math.hypot(chain[chain.length - 2] - chain[0], chain[chain.length - 1] - chain[1]);
}

/**
 * True for an open chain of an upright face that looks like walls and a roof without a floor: both ends at the bottom.
 * Such chains can be closed; open-topped shapes (a basin, a trough) are not.
 */
export function isBottomless(chain: number[]): boolean {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 1; i < chain.length; i += 2) {
    min = Math.min(min, chain[i]);
    max = Math.max(max, chain[i]);
  }
  const limit = min + (max - min) * 0.25;
  return chain.length >= 6 && max - min > 0.05 && chain[1] <= limit && chain[chain.length - 1] <= limit;
}

// ---- filling ----------------------------------------------------------------------------------------------------------

function area(loop: number[]): number {
  let sum = 0;
  for (let i = 0, n = loop.length; i < n; i += 2) sum += loop[i] * loop[(i + 3) % n] - loop[(i + 2) % n] * loop[i + 1];
  return sum / 2;
}

function inside(u: number, v: number, loop: number[]): boolean {
  let result = false;
  for (let i = 0, n = loop.length, j = n - 2; i < n; j = i, i += 2) {
    if (loop[i + 1] > v !== loop[j + 1] > v && u < ((loop[j] - loop[i]) * (v - loop[i + 1])) / (loop[j + 1] - loop[i + 1]) + loop[i]) result = !result;
  }
  return result;
}

const toVectors = (loop: number[]) => Array.from({length: loop.length / 2}, (_, i) => new THREE.Vector2(loop[2 * i], loop[2 * i + 1]));

/** Triangles filling the loops; a loop inside another one is a hole in it (even-odd). */
export function fillLoops(loops: number[][]): number[] {
  const shapes = loops
    .map((points) => ({points, area: Math.abs(area(points)), depth: 0, holes: [] as number[][]}))
    .filter((s) => s.area > MIN_AREA)
    .sort((a, b) => b.area - a.area);
  shapes.forEach((s, i) => {
    const u = (s.points[0] + s.points[2]) / 2;
    const v = (s.points[1] + s.points[3]) / 2;
    // the smallest of the larger loops around it
    for (let j = i - 1; j >= 0; j--) {
      if (!inside(u, v, shapes[j].points)) continue;
      s.depth = shapes[j].depth + 1;
      if (s.depth % 2) shapes[j].holes.push(s.points);
      break;
    }
  });
  const out: number[] = [];
  for (const {points, depth, holes} of shapes) {
    if (depth % 2) continue;
    const contour = toVectors(points);
    const inner = holes.map(toVectors);
    const faces = THREE.ShapeUtils.triangulateShape(contour, inner);
    // read after triangulating, which may drop repeated points
    const corners = contour.concat(...inner);
    for (const face of faces) for (const i of face) out.push(corners[i].x, corners[i].y);
  }
  return out;
}

// ---- clipping to a face -----------------------------------------------------------------------------------------------

/** Appends the parts of the triangles inside `|u| ≤ hu`, `|v| ≤ hv`. */
export function clipTriangles(triangles: ArrayLike<number>, hu: number, hv: number, out: number[]): void {
  const limits = [
    [0, 1, hu],
    [0, -1, hu],
    [1, 1, hv],
    [1, -1, hv],
  ];
  for (let t = 0; t + 5 < triangles.length; t += 6) {
    let polygon = [triangles[t], triangles[t + 1], triangles[t + 2], triangles[t + 3], triangles[t + 4], triangles[t + 5]];
    for (const [c, sign, limit] of limits) {
      const next: number[] = [];
      for (let i = 0, n = polygon.length; i < n; i += 2) {
        const j = (i + 2) % n;
        const a = sign * polygon[i + c] - limit;
        const b = sign * polygon[j + c] - limit;
        if (a <= 0) next.push(polygon[i], polygon[i + 1]);
        if (a < 0 !== b < 0 && a !== b && a !== 0 && b !== 0) {
          const f = a / (a - b);
          next.push(polygon[i] + (polygon[j] - polygon[i]) * f, polygon[i + 1] + (polygon[j + 1] - polygon[i + 1]) * f);
        }
      }
      polygon = next;
      if (polygon.length < 6) break;
    }
    for (let i = 2; i + 3 < polygon.length; i += 2) out.push(polygon[0], polygon[1], polygon[i], polygon[i + 1], polygon[i + 2], polygon[i + 3]);
  }
}

/** The part of a segment inside `|u| ≤ hu`, `|v| ≤ hv`, else `null`. */
export function clipSegment(u0: number, v0: number, u1: number, v1: number, hu: number, hv: number): number[] | null {
  let t0 = 0;
  let t1 = 1;
  const du = u1 - u0;
  const dv = v1 - v0;
  for (const [p, q] of [
    [-du, u0 + hu],
    [du, hu - u0],
    [-dv, v0 + hv],
    [dv, hv - v0],
  ]) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  return t1 - t0 > 1e-9 ? [u0 + du * t0, v0 + dv * t0, u0 + du * t1, v0 + dv * t1] : null;
}
