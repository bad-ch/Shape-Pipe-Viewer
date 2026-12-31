import * as THREE from 'three';
import {MeshBasicNodeMaterial} from 'three/webgpu';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import type SpvMap from '../Map';
import LineMaterial from '../render/LineMaterial';
import type CutBox from './CutBox';

/**
 * A handle of a cut box. `axis`: 0 = x (east), 1 = y (north), 2 = z (up), turned with the box. Faces resize, arrows move
 * along their axis, the centre moves horizontally.
 */
export type CutHandle = {type: 'face'; axis: number; sign: 1 | -1} | {type: 'move'; axis: number} | {type: 'center'};

const COLORS = [0xef5350, 0x66bb6a, 0x42a5f5];
const HOVER = 0xffee58;
/** Sizes on screen in pixels. */
const KNOB = 11;
const ARROW_GAP = 11;
const ARROW_LENGTH = 40;
/** An axis pointing nearly at the camera cannot be dragged: its handles are hidden. */
const MAX_ALIGNMENT = 0.975;

const UP = new THREE.Vector3(0, 1, 0);

/** The direction in the scene of an axis of the box. */
export function axisDirection(box: CutBox, axis: number): THREE.Vector3 {
  return new THREE.Vector3(axis === 0 ? 1 : 0, axis === 2 ? 1 : 0, axis === 1 ? -1 : 0).applyAxisAngle(UP, -box.getHeading());
}

type Knob = {handle: CutHandle; mesh: THREE.Object3D; color: number; material: MeshBasicNodeMaterial};
type Arrow = Knob & {tip: THREE.Vector3; shaft: THREE.Mesh; head: THREE.Mesh};

/** Drawn over everything else. */
function handleMaterial(color: number): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({color});
  material.depthTest = false;
  material.transparent = true;
  return material;
}

/** The visible part of a cut box: its edges and handles, of constant size on screen. */
export default class CutGizmo {
  readonly object = new THREE.Group();
  private edges_: LineSegments2;
  private knobs_: Knob[] = [];
  private arrows_: Arrow[] = [];
  private center_: Knob;

  constructor() {
    this.object.name = 'cut-box';
    // after everything in the scene
    this.object.renderOrder = 10;
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const edges = new THREE.EdgesGeometry(geometry);
    const lines = new LineSegmentsGeometry().setPositions(edges.getAttribute('position').array as Float32Array);
    geometry.dispose();
    edges.dispose();
    const lineMaterial = new LineMaterial({linewidth: 2, transparent: false, opacity: 1});
    lineMaterial.color.set(0xff9800);
    lineMaterial.depthTest = false;
    lineMaterial.transparent = true;
    this.edges_ = new LineSegments2(lines, lineMaterial);
    this.edges_.renderOrder = 1;
    this.edges_.frustumCulled = false;
    this.object.add(this.edges_);

    const cube = new THREE.BoxGeometry(1, 1, 1);
    const shaft = new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, 0.5, 0);
    const cone = new THREE.ConeGeometry(1, 1, 16).translate(0, 0.5, 0);
    const knob = (handle: CutHandle, geometry: THREE.BufferGeometry, color: number, order: number): Knob => {
      const material = handleMaterial(color);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      this.object.add(mesh);
      return {handle, mesh, color, material};
    };
    for (let axis = 0; axis < 3; axis++) {
      for (const sign of [1, -1] as const) this.knobs_.push(knob({type: 'face', axis, sign}, cube, COLORS[axis], 3));
      const material = handleMaterial(COLORS[axis]);
      const group = new THREE.Group();
      const parts = [new THREE.Mesh(shaft, material), new THREE.Mesh(cone, material)];
      for (const part of parts) {
        part.renderOrder = 2;
        part.frustumCulled = false;
      }
      group.add(...parts);
      this.object.add(group);
      this.arrows_.push({handle: {type: 'move', axis}, mesh: group, color: COLORS[axis], material, tip: new THREE.Vector3(), shaft: parts[0], head: parts[1]});
    }
    this.center_ = knob({type: 'center'}, new THREE.OctahedronGeometry(1), 0xffffff, 4);
  }

  /** Places edges and handles for the current view. */
  update(map: SpvMap, box: CutBox, highlight: CutHandle | null): void {
    const size = map.getSize();
    if (!size || !map.getView().isDef()) return;
    const camera = map.getCamera();
    const matrix = box.getMatrix(map);
    const half = box.getHalfExtents();
    const center = new THREE.Vector3().applyMatrix4(matrix);
    matrix.decompose(this.edges_.position, this.edges_.quaternion, this.edges_.scale);
    this.edges_.scale.multiply(half).multiplyScalar(2);

    /** Scene units per pixel at a position. */
    const pixel = (p: THREE.Vector3) => (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(camera.near, -p.clone().applyMatrix4(camera.matrixWorldInverse).z)) / size[1];
    /** Whether an axis through `p` can be seen from the side. */
    const sideways = (p: THREE.Vector3, direction: THREE.Vector3) => Math.abs(p.clone().sub(camera.position).normalize().dot(direction)) < MAX_ALIGNMENT;

    const same = (a: CutHandle, b: CutHandle | null) => !!b && a.type === b.type && (a as any).axis === (b as any).axis && (a as any).sign === (b as any).sign;
    for (const knob of [...this.knobs_, ...this.arrows_, this.center_]) knob.material.color.set(same(knob.handle, highlight) ? HOVER : knob.color);

    for (const {handle, mesh} of this.knobs_) {
      const {axis, sign} = handle as {axis: number; sign: 1 | -1};
      // x, north and up in the box frame: x, -z and y
      mesh.position.set(axis === 0 ? sign * half.x : 0, axis === 2 ? sign * half.y : 0, axis === 1 ? -sign * half.z : 0).applyMatrix4(matrix);
      mesh.quaternion.copy(this.edges_.quaternion);
      mesh.scale.setScalar(KNOB * pixel(mesh.position));
      mesh.visible = sideways(mesh.position, axisDirection(box, axis));
    }
    for (const arrow of this.arrows_) {
      const axis = (arrow.handle as {axis: number}).axis;
      const face = this.knobs_[axis * 2].mesh.position;
      const direction = axisDirection(box, axis);
      const unit = pixel(face);
      arrow.mesh.position.copy(face).addScaledVector(direction, ARROW_GAP * unit);
      arrow.mesh.quaternion.setFromUnitVectors(UP, direction);
      arrow.tip.copy(arrow.mesh.position).addScaledVector(direction, ARROW_LENGTH * unit);
      const shaftLength = (ARROW_LENGTH - 12) * unit;
      arrow.shaft.scale.set(1.8 * unit, shaftLength, 1.8 * unit);
      arrow.head.position.y = shaftLength;
      arrow.head.scale.set(6 * unit, 12 * unit, 6 * unit);
      arrow.mesh.visible = sideways(face, direction);
    }
    this.center_.mesh.position.copy(center);
    this.center_.mesh.quaternion.copy(this.edges_.quaternion);
    this.center_.mesh.scale.setScalar(0.8 * KNOB * pixel(center));
    this.object.updateMatrixWorld(true);
  }

  /** The handle at a viewport pixel (as placed by the last `update`), or `null`. */
  pick(map: SpvMap, pixel: number[], tolerance: number): CutHandle | null {
    const size = map.getSize();
    if (!size) return null;
    const camera = map.getCamera();
    const project = (p: THREE.Vector3): number[] | null => {
      const v = p.clone().applyMatrix4(camera.matrixWorldInverse);
      if (v.z > -camera.near) return null;
      v.applyMatrix4(camera.projectionMatrix);
      return [((v.x + 1) / 2) * size[0], ((1 - v.y) / 2) * size[1]];
    };
    let best: CutHandle | null = null;
    let bestDistance = tolerance;
    const offer = (handle: CutHandle, distance: number) => {
      if (distance > bestDistance) return;
      bestDistance = distance;
      best = handle;
    };
    for (const {handle, mesh} of [...this.knobs_, this.center_]) {
      const p = mesh.visible ? project(mesh.position) : null;
      if (p) offer(handle, Math.hypot(pixel[0] - p[0], pixel[1] - p[1]) - KNOB / 2);
    }
    for (const {handle, mesh, tip} of this.arrows_) {
      const a = mesh.visible ? project(mesh.position) : null;
      const b = a && project(tip);
      if (!a || !b) continue;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((pixel[0] - a[0]) * dx + (pixel[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      offer(handle, Math.hypot(pixel[0] - a[0] - t * dx, pixel[1] - a[1] - t * dy) - 4);
    }
    return best;
  }

  dispose(): void {
    this.object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
    this.object.clear();
  }
}
