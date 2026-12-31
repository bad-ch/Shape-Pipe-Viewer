import * as THREE from 'three';
import {RenderTarget, type ClippingGroup, type WebGPURenderer} from 'three/webgpu';
import * as TSL from 'three/tsl';
import {uniform} from 'three/tsl';
import {parseColor} from '../layer/Vector3D';
import type SpvMap from '../Map';
import {getUnitsPerMeter} from '../proj';
import type {PostOverlay} from '../render/PostPass';
import type {ColorLike} from '../style/Style';
import type LineOfSight from './LineOfSight';
import {isSeeThrough, isSymbol} from './occluders';

/** The eye of a frame, as far as layers need it to load what is around it (`FrameState.eye`). */
export type EyeView = {
  /** Scene coordinates of the eye. */
  position: THREE.Vector3;
  /** Analysed distance in scene units (the larger one of horizontally and up). */
  range: number;
  /** Pixels per side of the views which levels of detail are chosen for. */
  resolution: number;
  /** The six views around the eye, for layers which load by camera (3D tiles). */
  cameras: THREE.PerspectiveCamera[];
};

/** The views around the eye along the scene axes: +x, -x, +y, -y, +z, -z. */
export const FACES = [
  {forward: [1, 0, 0], up: [0, 1, 0]},
  {forward: [-1, 0, 0], up: [0, 1, 0]},
  {forward: [0, 1, 0], up: [0, 0, 1]},
  {forward: [0, -1, 0], up: [0, 0, -1]},
  {forward: [0, 0, 1], up: [0, 1, 0]},
  {forward: [0, 0, -1], up: [0, 1, 0]},
].map((face) => {
  const forward = new THREE.Vector3().fromArray(face.forward);
  const up = new THREE.Vector3().fromArray(face.up);
  return {forward, up, right: forward.clone().cross(up)};
});

const LOD_RESOLUTION = 512;
/** Metres in front of the eye which are not analysed (near plane of the views). */
const NEAR = 0.05;
/** Depth tolerance: metres, and share of the distance. Larger for point clouds, which have no surfaces. */
const BIAS = 0.05;
const SLOPE = 0.0015;
const POINT_BIAS = 0.25;
const POINT_SLOPE = 0.01;
/**
 * Single pixels looking into the seams of terrain tiles lie a little off the surface around them: by this share of their
 * distance they are put back onto it. More than that is something of its own (a thin pole in front of a wall).
 */
const SEAM = [3e-5, 3e-3];

/**
 * Computes what the eye of a {@link LineOfSight} sees and tints it, on the GPU: the scene is rendered into depth maps
 * around the eye (like the shadow maps of a point light), then every pixel of the picture is looked up in them. It
 * works with everything the map draws, whichever layer it comes from. The map creates and drives it.
 */
export default class Viewshed implements PostOverlay {
  private eye_: EyeView;
  /** The six depth maps, three by two. */
  private atlas_: RenderTarget | null = null;
  /** Depths of the lines and point squares of the picture: there is no surface to read off them. */
  private mask_: RenderTarget | null = null;
  /** What the depth maps were rendered from, see `signature_`. */
  private key_: number[] = [];
  private faceSize_: number;
  /** Scene units per metre: horizontally, up. */
  private unit_ = new THREE.Vector2(1, 1);
  private uniforms_ = {
    screen: uniform(new THREE.Vector2(1, 1)),
    tanHalfFov: uniform(new THREE.Vector2()),
    near: uniform(1),
    far: uniform(2),
    /** Camera to scene. */
    rotation: uniform(new THREE.Matrix3()),
    /** Camera relative to the eye. */
    offset: uniform(new THREE.Vector3()),
    /** Metres per scene unit. */
    metric: uniform(new THREE.Vector3(1, 1, 1)),
    range: uniform(1),
    eyeNear: uniform(1),
    eyeFar: uniform(2),
    unit: uniform(1),
    visible: uniform(new THREE.Vector4()),
    hidden: uniform(new THREE.Vector4()),
    billboards: uniform(0),
  };

  constructor(
    private map_: SpvMap,
    private lineOfSight_: LineOfSight,
  ) {
    this.faceSize_ = THREE.MathUtils.clamp(Math.round(lineOfSight_.getResolution()), 64, 2048);
    const cameras = FACES.map(({forward, up, right}) => {
      const camera = new THREE.PerspectiveCamera(90, 1, 1, 2);
      camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward.clone().negate()));
      return camera;
    });
    this.eye_ = {position: new THREE.Vector3(), range: 1, resolution: LOD_RESOLUTION, cameras};
  }

  /** Puts the eye where it is in this frame; before the layers choose what they draw. */
  place(): EyeView {
    const map = this.map_;
    const position = this.lineOfSight_.getEyePosition(map);
    const unitScale = map.getUnitScale();
    const horizontal = getUnitsPerMeter(map.getView().getProjection(), position) * unitScale;
    const vertical = map.getVerticalScale() * unitScale;
    this.unit_.set(horizontal, vertical);
    const eye = this.eye_;
    map.toScene(position, eye.position);
    eye.range = this.lineOfSight_.getRange() * Math.max(horizontal, vertical);
    for (const camera of eye.cameras) {
      camera.near = NEAR * Math.min(horizontal, vertical);
      camera.far = eye.range * 1.02;
      camera.updateProjectionMatrix();
      camera.position.copy(eye.position);
      camera.updateMatrixWorld(true);
    }
    return eye;
  }

  /** Renders the depth maps again if anything in them changed; after the layers placed their objects. */
  update(renderer: WebGPURenderer): void {
    this.place();
    const roots = this.roots_();
    for (const root of roots) root.updateMatrixWorld();
    const key = this.signature_(roots);
    if (this.atlas_ && key.length === this.key_.length && key.every((value, i) => Object.is(value, this.key_[i]))) return;
    this.key_ = key;

    const n = this.faceSize_;
    const atlas = (this.atlas_ ??= createTarget(3 * n, 2 * n, 0));
    const restore = hideWhatDoesNotBlock(roots);
    draw(renderer, atlas, () => {
      this.eye_.cameras.forEach((camera, i) => {
        atlas.viewport.set((i % 3) * n, Math.floor(i / 3) * n, n, n);
        renderer.setRenderTarget(atlas);
        for (const root of roots) renderer.render(root, camera);
      });
    });
    restore();
  }

  prepare(renderer: WebGPURenderer, camera: THREE.PerspectiveCamera, size: THREE.Vector2): void {
    const los = this.lineOfSight_;
    const eye = this.eye_;
    const u = this.uniforms_;
    u.screen.value.copy(size);
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    u.tanHalfFov.value.set(tan * camera.aspect, tan);
    u.near.value = camera.near;
    u.far.value = camera.far;
    u.rotation.value.setFromMatrix4(camera.matrixWorld);
    u.offset.value.subVectors(camera.position, eye.position);
    u.metric.value.set(1 / this.unit_.x, 1 / this.unit_.y, 1 / this.unit_.x);
    u.range.value = los.getRange();
    u.eyeNear.value = eye.cameras[0].near;
    u.eyeFar.value = eye.cameras[0].far;
    u.unit.value = this.unit_.x;
    setTint(u.visible.value, los.getColor());
    setTint(u.hidden.value, los.getHiddenColor());
    u.billboards.value = this.renderMask_(renderer, camera, size) ? 1 : 0;
  }

  apply(color: any, depthTexture: THREE.DepthTexture, renderer: WebGPURenderer): any {
    // TSL's types cannot follow a shader like this (matrix products, integer textures, array elements)
    const {If, abs, clamp, cross, dot, float, floor, int, ivec2, length, logarithmicDepthToViewZ, max, mix, perspectiveDepthToViewZ, screenCoordinate, select, smoothstep, step, texture, uniformArray, vec2, vec3, vec4} = TSL as any;
    const u = this.uniforms_ as any;
    const n = float(this.faceSize_);
    const depthMap = texture(depthTexture);
    const maskMap = texture(this.mask_!.depthTexture!);
    const atlasMap = texture(this.atlas_!.depthTexture!);
    const toViewZ = renderer.logarithmicDepthBuffer ? logarithmicDepthToViewZ : perspectiveDepthToViewZ;
    const axes = (pick: (face: (typeof FACES)[number]) => THREE.Vector3) => uniformArray(FACES.map(pick), 'vec3');
    const forwards = axes((face) => face.forward);
    const rights = axes((face) => face.right);
    const ups = axes((face) => face.up);

    const result = vec4(color).toVar();
    const pixel = ivec2(screenCoordinate.xy).toVar();
    const last = ivec2(u.screen).sub(1);
    const depthAt = (p: any): any => depthMap.load(clamp(p, ivec2(0), last)).x;
    /** View space position of the surface at a pixel. */
    const positionAt = (p: any): any => {
      const viewZ = toViewZ(depthAt(p), u.near, u.far).toVar();
      const ndc = vec2(p).add(0.5).div(u.screen).mul(vec2(2, -2)).add(vec2(-1, 1));
      return vec3(ndc.mul(u.tanHalfFov).mul(viewZ.negate()), viewZ);
    };

    const depth = depthAt(pixel).toVar();
    // where nothing is drawn there is nothing to see
    If(depth.lessThan(1), () => {
      // 1 / view z of the pixels around: it changes evenly across the screen on a flat surface
      const inverse = (x: number, y: number): any => float(1).div(toViewZ(depthAt(pixel.add(ivec2(x, y))), u.near, u.far)).toVar();
      const seenAt = positionAt(pixel).toVar();
      const w = float(1).div(seenAt.z).toVar();
      // each side of the two directions: one and two pixels away
      const sides = [
        [ivec2(1, 0), inverse(1, 0), inverse(2, 0)],
        [ivec2(-1, 0), inverse(-1, 0), inverse(-2, 0)],
        [ivec2(0, -1), inverse(0, -1), inverse(0, -2)],
        [ivec2(0, 1), inverse(0, 1), inverse(0, 2)],
      ];
      const [east, west, north, south] = sides.map((side) => side[1]);
      // a pixel off the surface both across and up and down, the same way, but only a little: a seam
      const offAcross = w.sub(east.add(west).mul(0.5)).div(w).toVar();
      const offUp = w.sub(north.add(south).mul(0.5)).div(w).toVar();
      const little = (off: any): any => abs(off).greaterThan(SEAM[0]).and(abs(off).lessThan(SEAM[1]));
      const seam = offAcross.mul(offUp).greaterThan(0).and(little(offAcross)).and(little(offUp));
      const wOn = select(seam, east.add(west).add(north).add(south).mul(0.25), w).toVar();
      // the position scales with the depth along the ray through the pixel
      const p = seenAt.mul(w.div(wOn)).toVar();
      // from the eye to the surface, along the scene axes
      const toSurface = u.rotation.mul(p).add(u.offset).toVar();
      const metres = length(toSurface.mul(u.metric)).toVar();
      If(metres.lessThan(u.range), () => {
        const billboard = u.billboards.greaterThan(0.5).and(abs(maskMap.load(pixel).x.sub(depth)).lessThan(1e-6)).toVar();
        // The normal from the neighbouring pixels on the same surface: in each direction the side whose two pixels continue
        // best into this one. Behind an edge or a seam they do not.
        const neighbour = ([step, one, two]: any[], [, otherOne, otherTwo]: any[]): any => {
          const forth = positionAt(pixel.add(step)).sub(p).toVar();
          const back = p.sub(positionAt(pixel.sub(step))).toVar();
          const missed = (a: any, b: any): any => abs(a.mul(2).sub(b).sub(wOn));
          const useForth = missed(one, two).lessThan(missed(otherOne, otherTwo)).and(length(forth).greaterThan(0)).or(length(back).equal(0));
          return select(useForth, forth, back);
        };
        const across = neighbour(sides[0], sides[1]).toVar();
        const upwards = neighbour(sides[2], sides[3]).toVar();
        const raw = cross(across, upwards).toVar();
        // turned towards the camera
        const viewNormal = select(dot(raw, p).greaterThan(0), raw.negate(), raw).toVar();
        const toEye = toSurface.negate().normalize().toVar();
        // lines, points and what is thinner than a pixel have no surface to read: they count as facing the eye
        const unclear = billboard.or(max(length(across), length(upwards)).greaterThan(length(p).mul(0.1))).or(length(raw).equal(0));
        const normal = select(unclear, toEye, u.rotation.mul(viewNormal).normalize()).toVar();

        const seen = float(0).toVar();
        // what faces away from the eye is not seen by it, however thin it is
        If(dot(normal, toEye).greaterThan(-0.01), () => {
          const a = abs(toSurface);
          const face = select(
            a.x.greaterThanEqual(a.y).and(a.x.greaterThanEqual(a.z)),
            select(toSurface.x.greaterThan(0), int(0), int(1)),
            select(a.y.greaterThanEqual(a.z), select(toSurface.y.greaterThan(0), int(2), int(3)), select(toSurface.z.greaterThan(0), int(4), int(5))),
          ).toVar();
          const forward = forwards.element(face).toVar();
          const right = rights.element(face).toVar();
          const up = ups.element(face).toVar();
          // pixel of the face, with the centres of the texels at whole numbers
          const at = vec2(dot(toSurface, right), dot(toSurface, up).negate()).div(dot(toSurface, forward)).add(1).mul(0.5).mul(n).sub(0.5).toVar();
          const nearest = floor(at.add(0.5)).toVar();
          const part = at.sub(nearest).toVar();
          const corner = vec2(face.mod(3), face.div(3)).mul(n).toVar();
          const reach = length(toSurface).toVar();
          const slant = dot(normal, toSurface).toVar();
          const bias = select(billboard, float(POINT_BIAS), float(BIAS)).mul(u.unit).toVar();
          const slope = select(billboard, float(POINT_SLOPE), float(SLOPE)).toVar();
          // 1 if the eye sees at least as far as the surface, through the centre of one texel
          const tap = (dx: number, dy: number): any => {
            const texel = clamp(nearest.add(vec2(dx, dy)), vec2(0), vec2(n.sub(1))).toVar();
            const stored = atlasMap.load(ivec2(texel.add(corner))).x.toVar();
            const farthest = select(stored.greaterThanEqual(1), u.eyeFar, toViewZ(stored, u.eyeNear, u.eyeFar).negate());
            // where the ray through the centre of the texel meets the plane of the surface
            const sc = texel.add(0.5).mul(2).div(n).sub(1);
            const ray = forward.add(right.mul(sc.x)).sub(up.mul(sc.y)).normalize().toVar();
            const denom = dot(normal, ray).toVar();
            const meets = select(denom.lessThan(-1e-5).and(slant.lessThan(0)), clamp(slant.div(denom), reach.mul(0.25), reach), reach);
            const expected = meets.mul(dot(ray, forward)).toVar();
            return step(expected.sub(bias).sub(expected.mul(slope)), farthest);
          };
          // 3 × 3 texels with weights changing smoothly (quadratic B-spline): soft edges, little noise where the ground
          // is seen at a grazing angle
          const weights = (d: any) => [float(0.5).sub(d).pow(2).mul(0.5), float(0.75).sub(d.mul(d)), float(0.5).add(d).pow(2).mul(0.5)];
          const across3 = weights(part.x);
          const up3 = weights(part.y);
          for (let j = 0; j < 3; j++) {
            for (let i = 0; i < 3; i++) seen.addAssign(tap(i - 1, j - 1).mul(across3[i]).mul(up3[j]));
          }
        });
        // one blend of both tints: a pixel on the border is partly one and partly the other
        const edge = float(1).sub(smoothstep(u.range.mul(0.98), u.range, metres));
        const shown = seen.mul(u.visible.w).mul(edge).toVar();
        const unseen = float(1).sub(seen).mul(u.hidden.w).mul(edge).toVar();
        result.rgb.assign(result.rgb.mul(float(1).sub(shown).sub(unseen)).add(u.visible.xyz.mul(shown)).add(u.hidden.xyz.mul(unseen)));
      });
    });
    return result;
  }

  /** Frees the GPU resources; they are created again when needed. */
  dispose(): void {
    for (const target of [this.atlas_, this.mask_]) {
      target?.depthTexture?.dispose();
      target?.dispose();
    }
    this.atlas_ = this.mask_ = null;
    this.key_ = [];
  }

  private roots_(): THREE.Object3D[] {
    // the cross-sections of a cut box are as solid as what they are cut from
    return [this.map_.getSceneRoot(), this.map_.getCutSections().group];
  }

  /** Everything which decides what is in the depth maps, as numbers. */
  private signature_(roots: THREE.Object3D[]): number[] {
    const {position, cameras} = this.eye_;
    const key = [position.x, position.y, position.z, cameras[0].near, cameras[0].far];
    const clipping = this.map_.getSceneRoot() as unknown as ClippingGroup;
    key.push(+clipping.enabled, +clipping.clipIntersection);
    for (const {normal, constant} of clipping.clippingPlanes) key.push(normal.x, normal.y, normal.z, constant);
    for (const excavation of this.map_.getTerrain()?.getExcavations() ?? []) {
      key.push(excavation.id, excavation.getVersion(), +excavation.isActive(), +(excavation.getMode() === 'pit'), ...excavation.getObject().matrixWorld.elements);
    }
    for (const root of roots) traverse(root, (object) => describe(object, key));
    return key;
  }

  /** Draws the lines and squares facing the camera alone, to know which pixels of the picture are theirs. */
  private renderMask_(renderer: WebGPURenderer, camera: THREE.Camera, size: THREE.Vector2): boolean {
    const mask = (this.mask_ ??= createTarget(size.x, size.y, renderer.samples));
    if (mask.width !== size.x || mask.height !== size.y) mask.setSize(size.x, size.y);
    const roots = this.roots_();
    const {found, restore} = showBillboardsOnly(roots);
    draw(renderer, mask, () => {
      if (found) for (const root of roots) renderer.render(root, camera);
    });
    restore();
    return found;
  }
}

function setTint(target: THREE.Vector4, color: ColorLike | null): void {
  const parsed = color === null ? null : parseColor(color);
  if (parsed) target.set(parsed.color.r, parsed.color.g, parsed.color.b, parsed.alpha);
  else target.set(0, 0, 0, 0);
}

function createTarget(width: number, height: number, samples: number): RenderTarget {
  return new RenderTarget(width, height, {depthTexture: new THREE.DepthTexture(width, height, THREE.FloatType), format: THREE.RedFormat, samples});
}

/** Clears a render target and draws into it, leaving the state of the renderer as it was. */
function draw(renderer: WebGPURenderer, target: RenderTarget, paint: () => void): void {
  const previous = renderer.getRenderTarget();
  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  target.viewport.set(0, 0, target.width, target.height);
  renderer.setRenderTarget(target);
  renderer.clear();
  paint();
  renderer.setRenderTarget(previous);
  renderer.autoClear = autoClear;
}

/** The visible objects below `object` which take part in the analysis. */
function traverse(object: THREE.Object3D, visit: (object: THREE.Object3D) => void): void {
  if (!object.visible || object.userData.lineOfSight === false) return;
  visit(object);
  for (const child of object.children) traverse(child, visit);
}

function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const material = (object as THREE.Mesh).material;
  return material ? [material].flat() : [];
}

/** What an object looks like from the eye, as numbers. */
function describe(object: THREE.Object3D, key: number[]): void {
  const mesh = object as THREE.Mesh & {count?: number; instanceMatrix?: THREE.InstancedBufferAttribute};
  if (!mesh.material || isSymbol(object)) return;
  const {geometry} = mesh;
  const position = geometry.getAttribute('position') as {version?: number; data?: {version: number}} | undefined;
  const {drawRange, index} = geometry;
  key.push(object.id, geometry.id, position?.data?.version ?? position?.version ?? 0, index?.version ?? 0, drawRange.start, drawRange.count);
  key.push(mesh.count ?? 1, mesh.instanceMatrix?.version ?? 0, ...object.matrixWorld.elements);
  for (const material of materialsOf(object)) {
    const {alphaTest, map, size} = material as THREE.PointsMaterial;
    key.push(material.id, +(material.visible && !isSeeThrough(material)), material.side, alphaTest, (alphaTest > 0 && map?.version) || 0, size || 0);
  }
}

/** Collects changes of properties, to undo them all. */
function changes() {
  const undo: Array<() => void> = [];
  return {
    set<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void {
      const old = target[key];
      target[key] = value;
      undo.push(() => (target[key] = old));
    },
    restore(): void {
      for (let i = undo.length - 1; i >= 0; i--) undo[i]();
    },
  };
}

/** Hides what does not block a view and lets what is merely dimmed write its depth; returns the undo. */
function hideWhatDoesNotBlock(roots: THREE.Object3D[]): () => void {
  const {set, restore} = changes();
  const done = new Set<THREE.Material>();
  const walk = (object: THREE.Object3D): void => {
    if (!object.visible) return;
    if (object.userData.lineOfSight === false || isSymbol(object)) return set(object, 'visible', false);
    for (const material of materialsOf(object)) {
      if (done.has(material) || !material.visible) continue;
      done.add(material);
      if (isSeeThrough(material)) set(material, 'visible', false);
      else if (!material.depthWrite) set(material, 'depthWrite', true);
    }
    object.children.forEach(walk);
  };
  roots.forEach(walk);
  return restore;
}

/** Hides everything but lines and squares facing the camera (sprites, points); returns whether there are any. */
function showBillboardsOnly(roots: THREE.Object3D[]): {found: boolean; restore: () => void} {
  const {set, restore} = changes();
  let found = false;
  const walk = (object: THREE.Object3D): void => {
    if (!object.visible) return;
    const o = object as THREE.Object3D & {isLine?: boolean; isLine2?: boolean; isLineSegments2?: boolean; isSprite?: boolean; isPoints?: boolean};
    const billboard = o.isLine || o.isLine2 || o.isLineSegments2 || o.isSprite || o.isPoints;
    for (const material of materialsOf(object)) {
      if (!material.visible) continue;
      if (billboard) found = true;
      else set(material, 'visible', false);
    }
    object.children.forEach(walk);
  };
  roots.forEach(walk);
  return {found, restore};
}
