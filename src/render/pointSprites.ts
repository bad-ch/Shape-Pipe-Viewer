import * as THREE from 'three';
import {PointsNodeMaterial} from 'three/webgpu';
import {attribute, materialColor} from 'three/tsl';

/*
 * WebGPU has no point size: `THREE.Points` are one pixel wide in `WebGPURenderer`. Larger points are instances of a
 * square facing the camera (a `THREE.Sprite` with a `count`), sized in CSS pixels by the material.
 */

export type ColorArray = {array: Float32Array; itemSize: number};

/** Sprites with one square at each of the `positions` (`[x, y, z, …]`), optionally with a colour per point. */
export function createPointSprites(positions: Float32Array, material: PointsNodeMaterial, colors?: ColorArray): THREE.Sprite {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('spvCenter', new THREE.InstancedBufferAttribute(positions, 3));
  material.positionNode = attribute('spvCenter', 'vec3');
  if (colors) {
    geometry.setAttribute('spvColor', new THREE.InstancedBufferAttribute(colors.array, colors.itemSize));
    material.colorNode = (materialColor as any).mul(attribute('spvColor', colors.itemSize === 4 ? 'vec4' : 'vec3'));
  }
  const sprite = new THREE.Sprite(material as unknown as THREE.SpriteMaterial);
  sprite.geometry = geometry;
  sprite.count = positions.length / 3;
  // the bounds of a sprite are those of one square at its origin
  sprite.frustumCulled = false;
  sprite.raycast = () => {};
  sprite.userData.spvPointSprites = true;
  return sprite;
}

export function isPointSprites(object: THREE.Object3D): object is THREE.Sprite {
  return !!object.userData.spvPointSprites;
}

/** Frees the geometry; the material is left to the caller. */
export function disposePointSprites(sprite: THREE.Sprite): void {
  sprite.geometry.dispose();
}

// ---- point clouds ---------------------------------------------------------------------------------------------------

/** The components of an attribute (normalized and interleaved ones too) in a plain float array. */
function toFloats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) {
    for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
  }
  return out;
}

/**
 * Draws all `THREE.Points` below `root` as sprites: they are added as a child and the points themselves are hidden (they
 * stay in place for picking and statistics). Their material stays the one to change, see `syncPointCloudSprites`.
 */
export function addPointCloudSprites(root: THREE.Object3D): void {
  const clouds: THREE.Points[] = [];
  root.traverse((o) => {
    if ((o as THREE.Points).isPoints) clouds.push(o as THREE.Points);
  });
  for (const points of clouds) {
    const position = points.geometry.getAttribute('position');
    if (!position?.count || points.children.some(isPointSprites)) continue;
    const source = points.material as THREE.PointsMaterial;
    const color = source.vertexColors ? points.geometry.getAttribute('color') : undefined;
    const material = new PointsNodeMaterial({color: source.color, map: source.map, alphaTest: source.alphaTest});
    points.add(createPointSprites(toFloats(position), material, color && {array: toFloats(color), itemSize: color.itemSize}));
  }
}

/** Takes over size and opacity from the materials of the points. */
export function syncPointCloudSprites(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!isPointSprites(o) || !(o.parent as THREE.Points | null)?.isPoints) return;
    const source = (o.parent as THREE.Points).material as THREE.PointsMaterial;
    const material = o.material as unknown as PointsNodeMaterial;
    source.visible = false;
    if (material.transparent !== source.transparent || material.sizeAttenuation !== source.sizeAttenuation) material.needsUpdate = true;
    material.transparent = source.transparent;
    material.sizeAttenuation = source.sizeAttenuation;
    material.opacity = source.opacity;
    material.size = source.size;
  });
}

export function disposePointCloudSprites(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!isPointSprites(o)) return;
    disposePointSprites(o);
    o.material.dispose();
  });
}
