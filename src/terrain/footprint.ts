import * as THREE from 'three';

/**
 * The shape of an object as seen from above: a grid of `size × size` nodes, each with the lowest and the highest surface
 * of the object in that vertical column. It works with any mesh (open or closed, convex or not, several parts, holes).
 */
export type Footprint = {
  size: number;
  /** Lower left corner of the grid in object coordinates (`x`/`z`, Y is up). */
  x0: number;
  z0: number;
  /** Cell size. */
  dx: number;
  dz: number;
  /** Lowest / highest surface per node, row by row along +z; an empty node has `min > max`. */
  min: Float32Array;
  max: Float32Array;
};

/** Marks of an empty node. */
export const EMPTY_MIN = 1e30;
export const EMPTY_MAX = -1e30;

/**
 * Collects the triangles of all visible meshes below `root` in the coordinate system of `root` (9 numbers per triangle).
 * Objects with `userData.excavate === false` are skipped together with their children, as are lines and points.
 */
export function collectTriangles(root: THREE.Object3D): number[] {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4();
  const instance = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const out: number[] = [];
  const visit = (object: THREE.Object3D): void => {
    if ((object !== root && !object.visible) || object.userData.excavate === false) return;
    const mesh = object as THREE.Mesh & {isLineSegments2?: boolean; isInstancedMesh?: boolean; count?: number};
    const position = mesh.isMesh && !mesh.isLineSegments2 ? mesh.geometry.getAttribute('position') : undefined;
    if (position) {
      const index = mesh.geometry.getIndex();
      const n = index ? index.count : position.count;
      const instances = mesh.isInstancedMesh ? mesh.count! : 1;
      for (let k = 0; k < instances; k++) {
        matrix.multiplyMatrices(inverse, mesh.matrixWorld);
        if (mesh.isInstancedMesh) {
          (mesh as unknown as THREE.InstancedMesh).getMatrixAt(k, instance);
          matrix.multiply(instance);
        }
        for (let i = 0; i + 2 < n; i += 3) {
          for (let c = 0; c < 3; c++) {
            v.fromBufferAttribute(position, index ? index.getX(i + c) : i + c).applyMatrix4(matrix);
            out.push(v.x, v.y, v.z);
          }
        }
      }
    }
    for (const child of object.children) visit(child);
  };
  visit(root);
  return out;
}

/** Rasterises triangles (see {@link collectTriangles}) seen from above; `null` if there are none. */
export function createFootprint(triangles: number[], size = 512): Footprint | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < triangles.length; i += 3) {
    minX = Math.min(minX, triangles[i]);
    maxX = Math.max(maxX, triangles[i]);
    minZ = Math.min(minZ, triangles[i + 2]);
    maxZ = Math.max(maxZ, triangles[i + 2]);
  }
  if (!(maxX >= minX && maxZ >= minZ)) return null;
  size = Math.max(8, Math.round(size));
  // one empty node around the shape, so that its outline is always closed
  const dx = Math.max(maxX - minX, 1e-3) / (size - 2);
  const dz = Math.max(maxZ - minZ, 1e-3) / (size - 2);
  const fp: Footprint = {size, x0: minX - dx, z0: minZ - dz, dx, dz, min: new Float32Array(size * size).fill(EMPTY_MIN), max: new Float32Array(size * size).fill(EMPTY_MAX)};

  const put = (i: number, j: number, y: number): void => {
    const k = j * size + i;
    if (y < fp.min[k]) fp.min[k] = y;
    if (y > fp.max[k]) fp.max[k] = y;
  };
  const cell = (v: number) => Math.min(size - 2, Math.max(1, Math.floor(v)));

  for (let t = 0; t + 8 < triangles.length; t += 9) {
    const ax = triangles[t];
    const ay = triangles[t + 1];
    const az = triangles[t + 2];
    const bx = triangles[t + 3];
    const by = triangles[t + 4];
    const bz = triangles[t + 5];
    const cx = triangles[t + 6];
    const cy = triangles[t + 7];
    const cz = triangles[t + 8];
    // in grid units
    const au = (ax - fp.x0) / dx;
    const av = (az - fp.z0) / dz;
    const bu = (bx - fp.x0) / dx;
    const bv = (bz - fp.z0) / dz;
    const cu = (cx - fp.x0) / dx;
    const cv = (cz - fp.z0) / dz;
    const area = (bu - au) * (cv - av) - (bv - av) * (cu - au);

    // interior: all nodes (cell centres) covered by the projected triangle
    if (Math.abs(area) > 1e-9) {
      const i0 = Math.max(0, Math.ceil(Math.min(au, bu, cu) - 0.5));
      const i1 = Math.min(size - 1, Math.floor(Math.max(au, bu, cu) - 0.5));
      const j0 = Math.max(0, Math.ceil(Math.min(av, bv, cv) - 0.5));
      const j1 = Math.min(size - 1, Math.floor(Math.max(av, bv, cv) - 0.5));
      for (let j = j0; j <= j1; j++) {
        const v = j + 0.5;
        for (let i = i0; i <= i1; i++) {
          const u = i + 0.5;
          const wa = ((bu - u) * (cv - v) - (bv - v) * (cu - u)) / area;
          const wb = ((cu - u) * (av - v) - (cv - v) * (au - u)) / area;
          const wc = 1 - wa - wb;
          if (wa >= -1e-6 && wb >= -1e-6 && wc >= -1e-6) put(i, j, wa * ay + wb * by + wc * cy);
        }
      }
    }

    // vertical and very thin faces cover (almost) no node: their edges mark the cells they run through
    const longest = Math.max(Math.hypot(bu - au, bv - av), Math.hypot(cu - bu, cv - bv), Math.hypot(au - cu, av - cv));
    if (Math.abs(area) <= longest * 1.5) {
      const edge = (u0: number, v0: number, y0: number, u1: number, v1: number, y1: number): void => {
        const steps = Math.max(1, Math.ceil(2 * Math.max(Math.abs(u1 - u0), Math.abs(v1 - v0))));
        for (let s = 0; s <= steps; s++) {
          const f = s / steps;
          put(cell(u0 + (u1 - u0) * f), cell(v0 + (v1 - v0) * f), y0 + (y1 - y0) * f);
        }
      };
      edge(au, av, ay, bu, bv, by);
      edge(bu, bv, by, cu, cv, cy);
      edge(cu, cv, cy, au, av, ay);
    }
  }
  return fp;
}

/** `[min, max]` of the column containing `(x, z)`, or `null` outside of the shape. */
export function sampleFootprint(fp: Footprint, x: number, z: number): [number, number] | null {
  const i = Math.floor((x - fp.x0) / fp.dx);
  const j = Math.floor((z - fp.z0) / fp.dz);
  if (i < 0 || j < 0 || i >= fp.size || j >= fp.size) return null;
  const k = j * fp.size + i;
  return fp.min[k] <= fp.max[k] ? [fp.min[k], fp.max[k]] : null;
}

/**
 * Outlines of the covered area (outer borders and holes) as closed polylines of `[x, z]`, simplified to about one cell.
 * The covered area is on the left of the direction of travel (x to the right, z "up").
 */
export function outlineFootprint(fp: Footprint): number[][][] {
  const {size} = fp;
  const inside = (i: number, j: number) => fp.min[j * size + i] <= fp.max[j * size + i];
  // marching squares: crossing points are the middles of grid edges, identified by 2·node (+1 for vertical edges)
  const next = new Map<number, number>();
  for (let j = 0; j < size - 1; j++) {
    for (let i = 0; i < size - 1; i++) {
      // corners counter clockwise, and the edge from each corner to the following one
      const corner = [inside(i, j), inside(i + 1, j), inside(i + 1, j + 1), inside(i, j + 1)];
      const edge = [2 * (j * size + i), 2 * (j * size + i + 1) + 1, 2 * ((j + 1) * size + i), 2 * (j * size + i) + 1];
      for (let e = 0; e < 4; e++) {
        // a segment starts where the walk around the cell leaves the shape, and ends where it had entered it
        if (!corner[e] || corner[(e + 1) % 4]) continue;
        for (let back = 1; back < 4; back++) {
          const f = (e + 4 - back) % 4;
          if (!corner[f] && corner[(f + 1) % 4]) {
            next.set(edge[e], edge[f]);
            break;
          }
        }
      }
    }
  }
  const point = (id: number): number[] => {
    const node = id >> 1;
    const i = node % size;
    const j = Math.floor(node / size);
    return id & 1 ? [i + 0.5, j + 1] : [i + 1, j + 0.5];
  };
  const loops: number[][][] = [];
  while (next.size) {
    const start = next.keys().next().value as number;
    const loop: number[][] = [];
    let id: number | undefined = start;
    while (id !== undefined && next.has(id)) {
      loop.push(point(id));
      const following: number = next.get(id)!;
      next.delete(id);
      id = following;
    }
    if (loop.length >= 3) loops.push(simplifyLoop(loop, 0.9).map(([u, v]) => [fp.x0 + u * fp.dx, fp.z0 + v * fp.dz]));
  }
  return loops;
}

/** Douglas-Peucker for a closed polyline. */
function simplifyLoop(points: number[][], tolerance: number): number[][] {
  const n = points.length;
  if (n <= 8) return points;
  let far = 0;
  let farthest = 0;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]);
    if (d > farthest) {
      farthest = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const stack: Array<[number, number]> = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const p = points[a];
    const q = points[b % n];
    const lx = q[0] - p[0];
    const ly = q[1] - p[1];
    const length = Math.hypot(lx, ly) || 1;
    let worst = -1;
    let distance = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(lx * (points[i][1] - p[1]) - ly * (points[i][0] - p[0])) / length;
      if (d > distance) {
        distance = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
