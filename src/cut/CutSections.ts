import * as THREE from 'three';
import {MeshBasicNodeMaterial, type ClippingGroup} from 'three/webgpu';
import {attribute, cameraFar, cameraNear, color, dot, fract, mix, modelViewMatrix, positionView, screenCoordinate, step, varying, vec4, viewZToLogarithmicDepth} from 'three/tsl';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import type SpvMap from '../Map';
import LineMaterial from '../render/LineMaterial';
import type CutBox from './CutBox';
import {FACES, UV_AXES, chainSegments, clipSegment, clipTriangles, facePoint, fillLoops, isBottomless, joinChains, sliceTriangles, type Chains, type Face} from './section';
import {cutColor, forEachSolidMesh, solidsOf, type Solid} from './solids';
import {sectionGround, type Ground} from './terrainSection';

/** Gaps in a model up to this size (metres) do not keep a cross-section from being filled. */
const GAP = 0.02;
/**
 * Cross-sections lie this far (metres) inside the box, so that surfaces in its faces do not show through them. Like
 * the other distances between the layers on a face it grows with large boxes, which are looked at from far away.
 */
const DEPTH = 0.005;
/** Ground is hatched in these two colours. */
const SOIL = 0x8a6a4a;
const SOIL_HATCH = 0x76583c;
/** Cross-sections are not lit: each direction of faces (by axis) has its own shade, so that corners can be seen. */
const SHADE = [0.8, 1, 0.62];

/** A cross-section hit by a ray: the mesh and the solid it belongs to. */
export type CutHit = {distance: number; point: THREE.Vector3; mesh: THREE.Mesh; owner: number | string};

type Style = {color: THREE.Color; opacity: number; priority: number; soil: boolean};
/** Where the triangles of one solid start in the cap of a style. */
type Range = {from: number; mesh: THREE.Mesh; owner: number | string};
type Bucket = Style & {depth: number; positions: number[]; shades: number[]; ranges: Range[]};
type Part = {chains: Chains; style: Style; mesh: THREE.Mesh; owner: number | string};

/** Collects the triangles and outlines of the cross-sections in the frame of the box. */
class Output {
  readonly buckets = new Map<string, Bucket>();
  /** Segments (two points each) around the cross-sections of objects and of the ground. */
  readonly outlines: [number[], number[]] = [[], []];
  /** The direction into the box of the face of each of these segments. */
  readonly normals: [number[], number[]] = [[], []];
  /** Factor on the distances between layers, which the depth buffer has to tell apart. */
  private scale_: number;

  constructor(readonly half: THREE.Vector3) {
    this.scale_ = Math.max(1, half.length() / 50);
  }

  private bucket_(style: Style): Bucket {
    const key = style.soil ? `soil:${style.opacity}` : `${style.color.getHexString()}:${style.opacity}:${style.priority}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      // where cross-sections overlap, the colours must not flicker: each one at its own depth
      const depth = style.soil ? 0 : (DEPTH + style.priority * 0.01 + (this.buckets.size % 8) * 0.0006) * this.scale_;
      this.buckets.set(key, (bucket = {...style, depth, positions: [], shades: [], ranges: []}));
    }
    return bucket;
  }

  /** Triangles in the coordinates of a face, clipped to it and turned to face into the box. */
  add(face: Face, triangles: ArrayLike<number>, style: Style, mesh?: THREE.Mesh, owner: number | string = 0): void {
    const [iu, iv] = UV_AXES[face.axis];
    const t: number[] = [];
    clipTriangles(triangles, this.half.getComponent(iu), this.half.getComponent(iv), t);
    if (!t.length) return;
    const bucket = this.bucket_(style);
    if (mesh) bucket.ranges.push({from: bucket.positions.length / 9, mesh, owner});
    const counterClockwise = face.axis === 2 ? face.sign < 0 : face.sign > 0;
    for (let i = 0; i < t.length; i += 6) {
      const turn = (t[i + 2] - t[i]) * (t[i + 5] - t[i + 1]) - (t[i + 4] - t[i]) * (t[i + 3] - t[i + 1]) > 0 !== counterClockwise;
      for (const c of turn ? [0, 4, 2] : [0, 2, 4]) {
        facePoint(face, this.half, t[i + c], t[i + c + 1], bucket.depth, bucket.positions);
        const shade = SHADE[face.axis];
        bucket.shades.push(shade, shade, shade);
      }
    }
  }

  outline(face: Face, u0: number, v0: number, u1: number, v1: number, soil: boolean): void {
    const [iu, iv] = UV_AXES[face.axis];
    const s = clipSegment(u0, v0, u1, v1, this.half.getComponent(iu), this.half.getComponent(iv));
    if (!s) return;
    const points = this.outlines[soil ? 1 : 0];
    // above the cross-sections
    const depth = (soil ? 0.002 : 0.025) * this.scale_;
    facePoint(face, this.half, s[0], s[1], depth, points);
    facePoint(face, this.half, s[2], s[3], depth, points);
    this.normals[soil ? 1 : 0].push(face.axis === 0 ? -face.sign : 0, face.axis === 1 ? -face.sign : 0, face.axis === 2 ? -face.sign : 0);
  }

  fill(face: Face, loops: number[][], part: Part): void {
    this.add(face, fillLoops(loops), part.style, part.mesh, part.owner);
    for (const loop of loops) {
      for (let i = 0, n = loop.length; i < n; i += 2) this.outline(face, loop[i], loop[i + 1], loop[(i + 2) % n], loop[(i + 3) % n], false);
    }
  }
}

/** True if the box of a solid reaches the surface of the cut box. */
function crosses(bounds: THREE.Box3, half: THREE.Vector3): boolean {
  const {min, max} = bounds;
  if (min.x > half.x || min.y > half.y || min.z > half.z || max.x < -half.x || max.y < -half.y || max.z < -half.z) return false;
  return !(min.x > -half.x && min.y > -half.y && min.z > -half.z && max.x < half.x && max.y < half.y && max.z < half.z);
}

/** True if the box of a solid reaches a face. */
function reaches(bounds: THREE.Box3, half: THREE.Vector3, face: Face): boolean {
  const offset = face.sign * half.getComponent(face.axis);
  if (bounds.min.getComponent(face.axis) > offset || bounds.max.getComponent(face.axis) < offset) return false;
  return UV_AXES[face.axis].every((a) => bounds.min.getComponent(a) <= half.getComponent(a) && bounds.max.getComponent(a) >= -half.getComponent(a));
}

/** The vertices of a geometry, transformed when a solid needs them: most solids of a merged mesh are not cut. */
function transformer(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, matrix: THREE.Matrix4, index: ArrayLike<number> | null) {
  const coords = new Float64Array(position.count * 3);
  const done = new Uint8Array(position.count);
  const v = new THREE.Vector3();
  return (solid: Solid): Float64Array => {
    for (let i = solid.start; i < solid.start + solid.count; i++) {
      const k = index ? index[i] : i;
      if (done[k]) continue;
      done[k] = 1;
      v.fromBufferAttribute(position, k).applyMatrix4(matrix).toArray(coords, k * 3);
    }
    return coords;
  };
}

function boundsOf(coords: Float64Array, index: ArrayLike<number> | null, solid: Solid, out: THREE.Box3): THREE.Box3 {
  const v = new THREE.Vector3();
  out.makeEmpty();
  for (let i = solid.start; i < solid.start + solid.count; i++) out.expandByPoint(v.fromArray(coords, (index ? index[i] : i) * 3));
  return out;
}

function capMaterial(style: Style): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({vertexColors: true});
  material.transparent = style.opacity < 1;
  material.opacity = style.opacity;
  material.depthWrite = style.opacity >= 1;
  if (style.soil) material.colorNode = mix(color(SOIL), color(SOIL_HATCH), step(0.65, fract(screenCoordinate.x.add(screenCoordinate.y).div(9))));
  else material.color.copy(style.color);
  return material;
}

type Cap = THREE.Mesh<THREE.BufferGeometry, MeshBasicNodeMaterial>;

/**
 * Lines around the cross-sections. Fat lines face the screen, so their depth strays from the face they lie on (and it
 * is coarse far away): every pixel takes the depth of the face where it is looked through instead, so that the layers
 * on the face stay apart. The map draws with a logarithmic depth buffer. Like the cross-sections themselves they are
 * seen from inside the box only.
 */
function outlineMaterial(soil: boolean): LineMaterial {
  const material = new LineMaterial({linewidth: 1.5, transparent: false, opacity: 1});
  material.color.set(soil ? 0x35241a : 0x1c1c1c);
  const start = varying(modelViewMatrix.mul(vec4(attribute('instanceStart', 'vec3'), 1)).xyz);
  const normal = varying(modelViewMatrix.mul(vec4(attribute('instanceNormal', 'vec3'), 0)).xyz);
  const facing = dot(normal, positionView);
  const onFace = positionView.z.mul(dot(normal, start)).div(facing).min(cameraNear.negate());
  // a face seen edge on has no usable depth
  const viewZ = facing.abs().lessThan(positionView.length().mul(0.02)).select(start.z, onFace);
  material.depthNode = viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar);
  material.maskNode = dot(normal, start).lessThan(0);
  return material;
}

/**
 * Draws a {@link CutBox}: the clipping planes of the group with the map's content, and the cross-sections on the faces of
 * the box. The map creates and updates it, see `Map#setCutBox`.
 */
export default class CutSections {
  /** The cross-sections; part of the scene, but not clipped. */
  readonly group = new THREE.Group();
  private planes_ = FACES.map(() => new THREE.Plane());
  private caps_ = new Map<string, Cap>();
  private outlines_: LineSegments2[] = [];
  private key_: number[] = [];
  private terrainKey_ = '';
  /** Centre of the box the cross-sections were computed for. */
  private center_: number[] = [0, 0, 0];
  private duration_ = 0;
  private computed_ = 0;
  private raycaster_ = new THREE.Raycaster();

  constructor(private clipping_: ClippingGroup) {
    this.group.name = 'cut-sections';
    clipping_.clippingPlanes = this.planes_;
    clipping_.clipIntersection = true;
    clipping_.clipShadows = true;
    clipping_.enabled = false;
  }

  /** Once per frame, after the layers placed their objects. */
  update(map: SpvMap, box: CutBox | null): void {
    this.clipping_.enabled = !!box;
    if (!box) {
      if (this.key_.length) this.dispose();
      return;
    }
    const matrix = box.getMatrix(map);
    const half = box.getHalfExtents();
    // cut away what is inside all six planes
    FACES.forEach((face, i) => {
      const plane = this.planes_[i];
      plane.normal.set(0, 0, 0).setComponent(face.axis, face.sign);
      plane.constant = -half.getComponent(face.axis);
      plane.applyMatrix4(matrix);
    });
    this.clipping_.updateMatrixWorld();
    const [key, terrainKey] = this.signature_(map, box);
    if (terrainKey !== this.terrainKey_ || key.length !== this.key_.length || key.some((v, i) => v !== this.key_[i])) {
      const now = performance.now();
      // while it changes all the time (dragging, tiles streaming in), most of the time is left for drawing
      if (this.duration_ > 8 && now - this.computed_ < 2 * this.duration_) {
        map.render();
      } else {
        this.key_ = key;
        this.terrainKey_ = terrainKey;
        this.compute_(map, box, matrix, half);
        this.computed_ = performance.now();
        this.duration_ = this.computed_ - now;
      }
    }
    // they follow the floating origin also while the next ones are not computed yet
    const position = map.toScene(this.center_);
    for (const child of this.group.children) child.position.copy(position);
  }

  /** The nearest cross-section of an object hit by a ray in scene coordinates. */
  intersectRay(ray: THREE.Ray, filter?: (mesh: THREE.Mesh) => boolean): CutHit | null {
    this.raycaster_.ray.copy(ray);
    let best: CutHit | null = null;
    for (const cap of this.caps_.values()) {
      const ranges = cap.userData.ranges as Range[];
      if (!cap.visible || !ranges.length) continue;
      cap.updateMatrixWorld();
      for (const hit of this.raycaster_.intersectObject(cap, false)) {
        if (best && hit.distance >= best.distance) break;
        let range: Range | undefined;
        for (const r of ranges) {
          if (r.from > hit.faceIndex!) break;
          range = r;
        }
        if (range && (!filter || filter(range.mesh))) {
          best = {distance: hit.distance, point: hit.point, mesh: range.mesh, owner: range.owner};
          break;
        }
      }
    }
    return best;
  }

  /** Removes the cross-sections; the next update draws them again. */
  dispose(): void {
    for (const cap of this.caps_.values()) {
      cap.geometry.dispose();
      cap.material.dispose();
    }
    for (const line of this.outlines_) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.caps_.clear();
    this.outlines_ = [];
    this.group.clear();
    this.key_ = [];
    this.terrainKey_ = '';
  }

  /** Changes when the cross-sections have to be computed again. */
  private signature_(map: SpvMap, box: CutBox): [number[], string] {
    const origin = map.getOrigin();
    const key = [...box.getCenter(), ...box.getSize(), box.getHeading(), origin[0], origin[1], map.getVerticalScale(), map.getUnitScale()];
    forEachSolidMesh(this.clipping_, (mesh) => {
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute & Partial<THREE.InterleavedBufferAttribute>;
      key.push(mesh.id, mesh.geometry.id, position?.data?.version ?? position?.version ?? 0, mesh.renderOrder, ...mesh.matrixWorld.elements);
      for (const m of [mesh.material].flat() as THREE.MeshStandardMaterial[]) {
        key.push(m.visible ? 1 : 0, m.color?.getHex() ?? 0, m.transparent ? m.opacity : 1, m.map ? 1 : 0);
      }
      const instanced = mesh as THREE.InstancedMesh;
      if (instanced.isInstancedMesh) key.push(instanced.count, instanced.instanceMatrix.version);
    });
    const terrain = map.getTerrain();
    let terrainKey = '';
    if (terrain?.getVisible()) {
      key.push(terrain.getOpacity());
      terrainKey = terrain.getDrawnSignature();
      for (const e of terrain.getExcavations()) {
        if (e.isActive()) key.push(e.id, e.getVersion(), e.getMode() === 'tunnel' ? 1 : 0, ...e.getObject().matrixWorld.elements);
      }
    }
    return [key, terrainKey];
  }

  private compute_(map: SpvMap, box: CutBox, matrix: THREE.Matrix4, half: THREE.Vector3): void {
    const inverse = matrix.clone().invert();
    const faces = FACES.map(() => new Map<string, Part[]>());
    forEachSolidMesh(this.clipping_, (mesh) => this.slice_(mesh, inverse, half, faces));

    const output = new Output(half);
    FACES.forEach((face, i) => {
      for (const parts of faces[i].values()) {
        for (const part of parts) output.fill(face, part.chains.loops, part);
        // open chains of the parts of one object may close each other; walls and a roof get a floor
        const joined = joinChains(parts.flatMap((p) => p.chains.open), GAP);
        const loops = joined.loops.concat(face.axis === 1 ? [] : joined.open.filter(isBottomless));
        if (loops.length) output.fill(face, loops, parts[0]);
      }
    });
    this.sectionGround_(map, box, matrix, half, output);
    this.show_(map, box, matrix, output);
  }

  /** Cuts the solids of a mesh with the faces; the results are grouped by object. */
  private slice_(mesh: THREE.Mesh, inverse: THREE.Matrix4, half: THREE.Vector3, faces: Array<Map<string, Part[]>>): void {
    const geometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    if (!position?.count) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const instanced = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh) : null;
    const transform = new THREE.Matrix4();
    const instance = new THREE.Matrix4();
    const bounds = new THREE.Box3();
    for (let k = 0; k < (instanced?.count ?? 1); k++) {
      transform.multiplyMatrices(inverse, mesh.matrixWorld);
      if (instanced) {
        instanced.getMatrixAt(k, instance);
        transform.multiply(instance);
      }
      if (!crosses(bounds.copy(geometry.boundingBox!).applyMatrix4(transform), half)) continue;
      const {index, solids} = solidsOf(mesh);
      const vertices = transformer(position, transform, index);
      for (const solid of solids) {
        if (solid.box) bounds.copy(solid.box).applyMatrix4(transform);
        else boundsOf(vertices(solid), index, solid, bounds);
        if (!crosses(bounds, half)) continue;
        const cut = cutColor(geometry, solid, index);
        if (!cut) continue;
        const coords = vertices(solid);
        const style: Style = {...cut, priority: mesh.renderOrder, soil: false};
        const key = `${mesh.parent?.id}:${mesh.renderOrder}:${solid.owner}:${k}`;
        FACES.forEach((face, i) => {
          if (!reaches(bounds, half, face)) return;
          const segments: number[] = [];
          sliceTriangles(coords, index, solid.start, solid.count, face.axis, face.sign * half.getComponent(face.axis), segments);
          if (!segments.length) return;
          let parts = faces[i].get(key);
          if (!parts) faces[i].set(key, (parts = []));
          parts.push({chains: chainSegments(segments), style, mesh, owner: solid.owner});
        });
      }
    }
  }

  private sectionGround_(map: SpvMap, box: CutBox, matrix: THREE.Matrix4, half: THREE.Vector3, output: Output): void {
    const terrain = map.getTerrain();
    if (!terrain?.getVisible() || !(terrain.getOpacity() > 0)) return;
    const heightScale = map.getVerticalScale() * map.getUnitScale();
    const columns = terrain.getExcavations().flatMap((e) => e.createColumnSampler() ?? []);
    // the box frame is flat: view coordinates are an affine function of it
    const point = new THREE.Vector3();
    const [x0, y0] = map.fromScene(point.set(0, 0, 0).applyMatrix4(matrix));
    const [xx, yx] = map.fromScene(point.set(1, 0, 0).applyMatrix4(matrix));
    const [xz, yz] = map.fromScene(point.set(0, 0, 1).applyMatrix4(matrix));
    const toMap = (x: number, z: number) => [x0 + (xx - x0) * x + (xz - x0) * z, y0 + (yx - y0) * x + (yz - y0) * z];
    const corners = [toMap(-half.x, -half.z), toMap(half.x, -half.z), toMap(half.x, half.z), toMap(-half.x, half.z)];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const heights = terrain.createHeightSampler([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    const origin = map.getOrigin();
    const unitScale = map.getUnitScale();
    const ground: Ground = {
      height: heights.height,
      range: [heights.min, heights.max],
      profile: (ax, ay, bx, by) => terrain.getDrawnProfile(ax, ay, bx, by),
      holes: (x, y) => {
        const holes: Array<[number, number]> = [];
        for (const column of columns) {
          const hole = column((x - origin[0]) * unitScale, -(y - origin[1]) * unitScale);
          if (hole) holes.push([hole[0] / heightScale, hole[1] / heightScale]);
        }
        return holes;
      },
      hasHoles: columns.length > 0,
    };
    const sections = sectionGround(ground, {half, height: box.getCenter()[2], toMap});
    const style: Style = {color: new THREE.Color(SOIL), opacity: terrain.getOpacity(), priority: 0, soil: true};
    for (const {face, triangles, outline} of sections) {
      output.add(face, triangles, style);
      for (let i = 0; i < outline.length; i += 4) output.outline(face, outline[i], outline[i + 1], outline[i + 2], outline[i + 3], true);
    }
  }

  private show_(map: SpvMap, box: CutBox, matrix: THREE.Matrix4, output: Output): void {
    this.center_ = box.getCenter();
    // vertices relative to the centre of the box, for the precision of floats
    const turn = matrix.clone().setPosition(0, 0, 0);
    const v = new THREE.Vector3();
    const toScene = (points: number[]) => {
      const out = new Float32Array(points.length);
      for (let i = 0; i < points.length; i += 3) v.fromArray(points, i).applyMatrix4(turn).toArray(out, i);
      return out;
    };

    for (const [key, bucket] of output.buckets) {
      let cap = this.caps_.get(key);
      if (!cap) {
        cap = new THREE.Mesh(new THREE.BufferGeometry(), capMaterial(bucket));
        cap.name = bucket.soil ? 'cut-ground' : 'cut-cap';
        // like a translucent terrain: after what is below the ground
        cap.renderOrder = bucket.soil && bucket.opacity < 1 ? 1 : 0;
        this.caps_.set(key, cap);
        this.group.add(cap);
      }
      cap.geometry.dispose();
      cap.geometry = new THREE.BufferGeometry();
      cap.geometry.setAttribute('position', new THREE.BufferAttribute(toScene(bucket.positions), 3));
      cap.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bucket.shades), 3));
      cap.userData.ranges = bucket.ranges;
      cap.visible = true;
    }
    for (const [key, cap] of this.caps_) {
      if (output.buckets.has(key)) continue;
      cap.visible = false;
      cap.userData.ranges = [];
    }

    output.outlines.forEach((points, i) => {
      let line = this.outlines_[i];
      if (!line) {
        line = new LineSegments2(new LineSegmentsGeometry(), outlineMaterial(i === 1));
        line.name = 'cut-outline';
        this.outlines_[i] = line;
        this.group.add(line);
      }
      line.visible = points.length > 0;
      if (!points.length) return;
      line.geometry.dispose();
      line.geometry = new LineSegmentsGeometry();
      line.geometry.setPositions(toScene(points));
      const normals = new Float32Array(output.normals[i].length);
      for (let k = 0; k < normals.length; k += 3) v.fromArray(output.normals[i], k).transformDirection(turn).toArray(normals, k);
      line.geometry.setAttribute('instanceNormal', new THREE.InstancedBufferAttribute(normals, 3));
    });

    const position = map.toScene(this.center_);
    for (const child of this.group.children) child.position.copy(position);
  }
}
