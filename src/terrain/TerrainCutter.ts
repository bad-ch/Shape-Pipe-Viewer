import * as THREE from 'three';
import {MeshLambertNodeMaterial, type NodeMaterial} from 'three/webgpu';
import {Break, Fn, If, Loop, abs, bool, clamp, cross, dFdx, dFdy, float, floor, ivec2, length, positionWorld, texture, uniform, uniformArray, vec2, vec4} from 'three/tsl';
import type SpvMap from '../Map';
import Excavation, {EXCAVATION_EPSILON} from './Excavation';
import {EMPTY_MAX, EMPTY_MIN, sampleFootprint, type Footprint} from './footprint';

/** Excavations that can dig at the same time (size of the shader arrays). */
export const MAX_EXCAVATIONS = 16;

/** The values all patched materials share; the shader reads them every frame. */
function createUniforms() {
  return {
    /** One layer per excavation, `[min, max]` per node. */
    map: texture(emptyMap()),
    size: uniform(1, 'int'),
    matrix: uniformArray(Array.from({length: MAX_EXCAVATIONS}, () => new THREE.Matrix4()), 'mat4'),
    rect: uniformArray(Array.from({length: MAX_EXCAVATIONS}, () => new THREE.Vector4()), 'vec4'),
    mode: uniformArray(new Array<number>(MAX_EXCAVATIONS).fill(0), 'float'),
    count: uniform(0, 'int'),
  };
}

function mapTexture(data: Float32Array, size: number, layers: number): THREE.DataArrayTexture {
  const map = new THREE.DataArrayTexture(data, size, size, layers);
  map.format = THREE.RGFormat;
  map.type = THREE.FloatType;
  map.minFilter = map.magFilter = THREE.NearestFilter;
  map.needsUpdate = true;
  return map;
}

/** Bound while nothing digs. */
function emptyMap(): THREE.DataArrayTexture {
  return mapTexture(new Float32Array([EMPTY_MIN, EMPTY_MAX]), 1, 1);
}

/**
 * The mask of a patched material (TSL, so that it works with WebGPU and WebGL 2): `false` discards the pixel.
 * `self` is the index of the excavation whose walls are drawn, `-1` for the terrain.
 */
function cutMask(shared: ReturnType<typeof createUniforms>, self: any): any {
  const u = shared as any;
  const inColumn = (i: any, at: any, y: any): any => {
    const texel = clamp((ivec2 as any)(floor(at.mul(float(u.size)))), (ivec2 as any)(0), (ivec2 as any)(u.size.sub(1)));
    const column = u.map.load(texel).depth(i).rg;
    const below = u.mode.element(i).lessThan(0.5).or(y.lessThan(column.y.add(EXCAVATION_EPSILON)));
    return column.x.lessThanEqual(column.y).and(y.greaterThan(column.x.sub(EXCAVATION_EPSILON))).and(below);
  };

  return Fn(() => {
    // The vertical skirts of the terrain tiles would show in the narrow gap between a hole and its wall: upright faces of
    // the terrain are therefore also cut a few cells around pits.
    const face: any = cross(dFdx(positionWorld), dFdy(positionWorld)).toVar();
    const skirt: any = self.lessThan(0).and(abs(face.y).lessThan(length(face).mul(0.05))).toVar();
    const reach: any = vec2(3).div(float(u.size)).toVar();
    const cut: any = bool(false).toVar();
    Loop({start: 0, end: MAX_EXCAVATIONS, name: 'spvCut'} as any, ({spvCut: i}: any) => {
      If(i.greaterThanEqual(u.count), () => {
        Break();
      });
      If(i.notEqual(self), () => {
        const p: any = u.matrix.element(i).mul(vec4(positionWorld, 1)).xyz.toVar();
        const rect: any = u.rect.element(i);
        const at: any = p.xz.sub(rect.xy).mul(rect.zw).toVar();
        const near = at.x.greaterThanEqual(reach.x.negate()).and(at.y.greaterThanEqual(reach.y.negate()));
        If(near.and(at.x.lessThanEqual(reach.x.add(1))).and(at.y.lessThanEqual(reach.y.add(1))), () => {
          cut.assign(cut.or(inColumn(i, at, p.y)));
          If(skirt.and(u.mode.element(i).lessThan(0.5)), () => {
            Loop({start: 0, end: 3, name: 'spvX'} as any, ({spvX}: any) => {
              Loop({start: 0, end: 3, name: 'spvZ'} as any, ({spvZ}: any) => {
                const offset = vec2(float(spvX).sub(1), float(spvZ).sub(1)).mul(reach);
                cut.assign(cut.or(inColumn(i, at.add(offset), p.y)));
              });
            });
          });
        });
      });
    });
    return cut.not();
  })();
}

/** What the walls need to know about the drawn terrain. */
export type GroundSampler = {
  /** Height (m) of the drawn surface and the size of its mesh cells (map units) at `[x, y]`. */
  sample(x: number, y: number): {height: number; cell: number};
  /** Changes when the drawn surface does. */
  signature(): string;
};

type Walls = {mesh: THREE.Mesh<THREE.BufferGeometry, MeshLambertNodeMaterial>; key: string; self: {value: number}};

/**
 * Cuts the holes of the excavations into the materials of a terrain (a `discard` per pixel, so that the outline does not
 * depend on the resolution of the terrain mesh) and builds the earth walls of the pits.
 */
export default class TerrainCutter {
  private excavations_: Excavation[] = [];
  private walls_ = new Map<Excavation, Walls>();
  private textureKey_ = '';
  private warned_ = false;
  private uniforms_ = createUniforms();

  getExcavations(): Excavation[] {
    return this.excavations_.slice();
  }

  isEmpty(): boolean {
    return this.excavations_.length === 0;
  }

  add(excavation: Excavation): boolean {
    if (this.excavations_.includes(excavation)) return false;
    this.excavations_.push(excavation);
    return true;
  }

  remove(excavation: Excavation): boolean {
    const i = this.excavations_.indexOf(excavation);
    if (i < 0) return false;
    this.excavations_.splice(i, 1);
    this.removeWalls_(excavation);
    return true;
  }

  /** True if the ground at this scene position is removed. */
  isCut(position: THREE.Vector3): boolean {
    return this.excavations_.some((e) => e.contains(position));
  }

  /** Makes a terrain mesh (and its shadow) respect the holes. */
  patchMesh(mesh: THREE.Mesh): void {
    const material = mesh.material as NodeMaterial;
    if (material.userData.spvCut) return;
    this.patch_(material, uniform(-1, 'int'));
  }

  private patch_<M extends NodeMaterial>(material: M, self: unknown): M {
    material.userData.spvCut = true;
    // also applies to the shadow of the mesh
    material.maskNode = cutMask(this.uniforms_, self);
    material.needsUpdate = true;
    return material;
  }

  /** Once per frame, after all layers updated their objects. */
  update(map: SpvMap, parent: THREE.Object3D, ground: GroundSampler): void {
    let active = this.excavations_.filter((e) => e.isActive() && e.getFootprint());
    if (active.length > MAX_EXCAVATIONS) {
      if (!this.warned_) console.warn(`[spv] only ${MAX_EXCAVATIONS} excavations can dig at the same time`);
      this.warned_ = true;
      active = active.slice(0, MAX_EXCAVATIONS);
    }
    this.updateTexture_(active);
    const u = this.uniforms_;
    u.count.value = active.length;
    active.forEach((excavation, i) => {
      const object = excavation.getObject();
      object.updateWorldMatrix(true, false);
      (u.matrix.array[i] as THREE.Matrix4).copy(object.matrixWorld).invert();
      const f = excavation.getFootprint()!;
      (u.rect.array[i] as THREE.Vector4).set(f.x0, f.z0, 1 / (f.size * f.dx), 1 / (f.size * f.dz));
      (u.mode.array as number[])[i] = excavation.getMode() === 'tunnel' ? 1 : 0;
    });
    for (const excavation of this.excavations_) {
      const i = active.indexOf(excavation);
      if (i < 0 || excavation.getMode() !== 'pit' || !excavation.getWalls()) this.removeWalls_(excavation);
      else this.updateWalls_(excavation, i, map, parent, ground);
    }
  }

  /** One layer per excavation, `[min, max]` per node. */
  private updateTexture_(active: Excavation[]): void {
    const key = active.map((e) => `${e.id}:${e.getVersion()}`).join(',');
    if (key === this.textureKey_) return;
    this.textureKey_ = key;
    if (!active.length) {
      this.setMap_(emptyMap(), 1);
      return;
    }
    const footprints = active.map((e) => e.getFootprint()!);
    const size = Math.max(...footprints.map((f) => f.size));
    const data = new Float32Array(size * size * 2 * footprints.length);
    footprints.forEach((f, layer) => fillLayer(data, layer * size * size * 2, size, f));
    this.setMap_(mapTexture(data, size, footprints.length), size);
  }

  private setMap_(map: THREE.DataArrayTexture, size: number): void {
    this.uniforms_.map.value.dispose();
    this.uniforms_.map.value = map;
    this.uniforms_.size.value = size;
  }

  /** Earth walls along the outline of a pit: from the lowest surface of the object up to the ground. */
  private updateWalls_(excavation: Excavation, index: number, map: SpvMap, parent: THREE.Object3D, ground: GroundSampler): void {
    const object = excavation.getObject();
    const key = `${excavation.getVersion()}|${object.matrixWorld.elements.join(',')}|${excavation.getWallColor()}|${ground.signature()}`;
    let walls = this.walls_.get(excavation);
    if (walls) {
      walls.self.value = index;
      if (walls.mesh.parent !== parent) parent.add(walls.mesh);
      if (walls.key === key) return;
    } else {
      const self = uniform(index, 'int');
      const material = this.patch_(new MeshLambertNodeMaterial({side: THREE.DoubleSide}), self);
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = 'excavation-walls';
      mesh.receiveShadow = true;
      walls = {mesh, key: '', self};
      this.walls_.set(excavation, walls);
      parent.add(mesh);
    }
    walls.key = key;
    walls.mesh.material.color.set(excavation.getWallColor());

    const f = excavation.getFootprint()!;
    const toWorld = object.matrixWorld;
    const origin = map.getOrigin();
    const unitScale = map.getUnitScale();
    const heightScale = map.getVerticalScale() * unitScale;
    const anchor = new THREE.Vector3().setFromMatrixPosition(toWorld);
    const positions: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const p = new THREE.Vector3();

    /** `[x, bottom, top, z]` in scene units of the wall at the object coordinates `(x, z)`. */
    const column = (x: number, z: number): number[] => {
      let low = Infinity;
      // the lowest surface next to this point of the outline
      for (let r = 2; r <= 8 && low === Infinity; r *= 2) {
        for (let j = -r; j <= r; j++) {
          for (let i = -r; i <= r; i++) {
            const c = sampleFootprint(f, x + i * f.dx, z + j * f.dz);
            if (c) low = Math.min(low, c[0]);
          }
        }
      }
      p.set(x, low === Infinity ? 0 : low, z).applyMatrix4(toWorld);
      const h = ground.sample(p.x / unitScale + origin[0], -p.z / unitScale + origin[1]).height;
      return [p.x, p.y, Math.max(p.y, h * heightScale), p.z];
    };

    for (const loop of excavation.getOutline()) {
      // pushed outwards by 1.5 cells, so that the walls never lie in the faces of the object
      const n = loop.length;
      const normal = (i: number) => {
        const s = loop[i];
        const t = loop[(i + 1) % n];
        const x = (t[1] - s[1]) / f.dz;
        const z = -(t[0] - s[0]) / f.dx;
        const l = Math.hypot(x, z) || 1;
        return [x / l, z / l];
      };
      const shifted = loop.map((q, i) => {
        const n0 = normal((i + n - 1) % n);
        const n1 = normal(i);
        const miter = 1.5 / Math.max(0.5, 1 + n0[0] * n1[0] + n0[1] * n1[1]);
        return [q[0] + (n0[0] + n1[0]) * miter * f.dx, q[1] + (n0[1] + n1[1]) * miter * f.dz];
      });
      for (let i = 0; i < n; i++) {
        const s = shifted[i];
        const t = shifted[(i + 1) % n];
        a.set(s[0], 0, s[1]).applyMatrix4(toWorld);
        b.set(t[0], 0, t[1]).applyMatrix4(toWorld);
        // subdivided, so that the upper edge follows the ground
        const cell = ground.sample(a.x / unitScale + origin[0], -a.z / unitScale + origin[1]).cell * unitScale;
        const steps = Math.min(256, Math.max(1, Math.ceil(a.distanceTo(b) / (cell / 4))));
        let prev = column(s[0], s[1]);
        for (let k = 1; k <= steps; k++) {
          const next = column(s[0] + ((t[0] - s[0]) * k) / steps, s[1] + ((t[1] - s[1]) * k) / steps);
          if (prev[2] > prev[1] || next[2] > next[1]) {
            const corner = (c: number[], y: number) => positions.push(c[0] - anchor.x, c[y] - anchor.y, c[3] - anchor.z);
            corner(prev, 1), corner(next, 1), corner(next, 2);
            corner(prev, 1), corner(next, 2), corner(prev, 2);
          }
          prev = next;
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    walls.mesh.geometry.dispose();
    walls.mesh.geometry = geometry;
    walls.mesh.position.copy(anchor);
    walls.mesh.visible = positions.length > 0;
  }

  private removeWalls_(excavation: Excavation): void {
    const walls = this.walls_.get(excavation);
    if (!walls) return;
    walls.mesh.removeFromParent();
    walls.mesh.geometry.dispose();
    walls.mesh.material.dispose();
    this.walls_.delete(excavation);
  }

  /** Frees the GPU resources; the excavations are kept and drawn again by the next `update`. */
  dispose(): void {
    for (const e of [...this.walls_.keys()]) this.removeWalls_(e);
    this.setMap_(emptyMap(), 1);
    this.uniforms_.count.value = 0;
    this.textureKey_ = '';
  }
}

/** Copies a footprint into a texture layer of `size × size` nodes (nearest neighbour if it has fewer). */
function fillLayer(data: Float32Array, offset: number, size: number, f: Footprint): void {
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const k = Math.floor(((j + 0.5) * f.size) / size) * f.size + Math.floor(((i + 0.5) * f.size) / size);
      const empty = f.min[k] > f.max[k];
      data[offset++] = empty ? EMPTY_MIN : f.min[k];
      data[offset++] = empty ? EMPTY_MAX : f.max[k];
    }
  }
}
