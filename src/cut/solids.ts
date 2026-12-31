import * as THREE from 'three';

/** A closed part of a mesh which is cut and filled on its own, see `userData.solids`. */
export type SolidRange = {
  /** Range of the index of the geometry, else of its vertices. */
  start: number;
  count: number;
  /** Ranges with the same owner, also in sibling meshes, are one object: their open cross-sections are joined. */
  owner?: number | string;
  /** Bounds in geometry coordinates (spares computing them). */
  box?: THREE.Box3;
};

export type Solid = SolidRange & {owner: number | string; material: THREE.Material};

/**
 * Visits the visible meshes below `root` which a cut box cuts open: not lines and points, and nothing with
 * `userData.cut = false`.
 */
export function forEachSolidMesh(root: THREE.Object3D, callback: (mesh: THREE.Mesh) => void): void {
  if (!root.visible || root.userData.cut === false) return;
  const mesh = root as THREE.Mesh & {isLineSegments2?: boolean; isBatchedMesh?: boolean};
  if (mesh.isMesh && !mesh.isLineSegments2 && !mesh.isBatchedMesh && !(mesh.geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) callback(mesh);
  for (const child of root.children) forEachSolidMesh(child, callback);
}

/** The parts of a mesh and the index their ranges are in, `null` for ranges of vertices. */
export type Solids = {index: ArrayLike<number> | null; solids: Solid[]};

type Batches = {version: string; index: Uint32Array; ranges: SolidRange[]};

const batched = new WeakMap<THREE.BufferGeometry, Batches>();

/**
 * 3D Tiles put many objects (buildings, …) into one mesh and number their vertices: the triangles sorted by that
 * number, one range for each object.
 */
function batchesOf(geometry: THREE.BufferGeometry): Batches | null {
  const ids = geometry.getAttribute('_batchid') ?? geometry.getAttribute('_feature_id_0');
  if (!ids) return null;
  const source = geometry.index;
  const position = geometry.getAttribute('position') as THREE.BufferAttribute & Partial<THREE.InterleavedBufferAttribute>;
  const version = `${source?.version ?? 0} ${position.data?.version ?? position.version}`;
  let result = batched.get(geometry);
  if (result?.version === version) return result;
  const total = source?.count ?? position.count;
  const vertex = (i: number) => (source ? source.getX(i) : i);
  const triangles = new Map<number, number[]>();
  for (let t = 0; t + 2 < total; t += 3) {
    // quantized ids come back close to the integer
    const id = Math.round(ids.getX(vertex(t)));
    const list = triangles.get(id);
    if (list) list.push(t);
    else triangles.set(id, [t]);
  }
  const index = new Uint32Array(total - (total % 3));
  const ranges: SolidRange[] = [];
  const point = new THREE.Vector3();
  let n = 0;
  for (const [id, list] of triangles) {
    const box = new THREE.Box3();
    ranges.push({start: n, count: list.length * 3, owner: id, box});
    for (const t of list) {
      for (let c = 0; c < 3; c++) {
        index[n] = vertex(t + c);
        box.expandByPoint(point.fromBufferAttribute(position, index[n++]));
      }
    }
  }
  batched.set(geometry, (result = {version, index, ranges}));
  return result;
}

/** The parts of a mesh: its `userData.solids`, else one per object of a batch or per material group, else all of it. */
export function solidsOf(mesh: THREE.Mesh): Solids {
  const geometry = mesh.geometry;
  const total = geometry.index?.count ?? geometry.getAttribute('position').count;
  const material = mesh.material;
  const index = geometry.index?.array ?? null;
  const first = Array.isArray(material) ? material[0] : material;
  // the primitives of one glTF mesh are untransformed siblings
  const own = mesh.position.lengthSq() === 0 && mesh.quaternion.w === 1 && mesh.scale.x === 1 && mesh.scale.y === 1 && mesh.scale.z === 1 ? 'parent' : mesh.id;
  const ranges = mesh.userData.solids as SolidRange[] | undefined;
  if (ranges) return {index, solids: ranges.map((r) => ({...r, owner: r.owner ?? `${mesh.id}/${r.start}`, material: first}))};
  const batches = Array.isArray(material) ? null : batchesOf(geometry);
  if (batches) return {index: batches.index, solids: batches.ranges.map((r) => ({...r, owner: r.owner!, material: first}))};
  if (Array.isArray(material)) {
    return {index, solids: geometry.groups.map((g) => ({start: g.start, count: Math.min(g.count, total - g.start), owner: own, material: material[g.materialIndex ?? 0]}))};
  }
  return {index, solids: [{start: 0, count: total, owner: own, material}]};
}

/** Used where a surface has a texture, whose colours say nothing about the inside. */
const TEXTURED = new THREE.Color(0xc4bcb0);

/** The colour of the cross-section of a solid: that of its surface, somewhat darker; `null` if it is not drawn. */
export function cutColor(geometry: THREE.BufferGeometry, solid: Solid, index: ArrayLike<number> | null): {color: THREE.Color; opacity: number} | null {
  const material = solid.material as THREE.MeshStandardMaterial | undefined;
  if (!material?.visible) return null;
  const opacity = material.transparent ? material.opacity : 1;
  if (opacity <= 0) return null;
  const color = material.map ? TEXTURED.clone() : (material.color?.clone() ?? TEXTURED.clone());
  const colors = geometry.getAttribute('color');
  if (material.vertexColors && colors && !material.map) {
    const i = index ? index[solid.start] : solid.start;
    color.multiply(new THREE.Color(colors.getX(i), colors.getY(i), colors.getZ(i)));
  }
  return {color: color.multiplyScalar(0.75), opacity};
}
