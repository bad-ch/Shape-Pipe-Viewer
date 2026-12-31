import * as THREE from 'three';
import type SpvMap from '../Map';
import {getUnitsPerMeter} from '../proj';
import {isShown, isSymbol} from './occluders';

/** A place on the map an eye can stand on, see {@link pickSurface}. */
export type SurfacePoint = {
  /** `[x, y]` view projection. */
  position: number[];
  /** Elevation (m) of the surface if it is not the terrain, else `null`, see `LineOfSight#setPosition`. */
  base: number | null;
  /** Elevation (m) of the surface. */
  elevation: number;
};

/** Metres an eye put on a wall stands away from it, so that it does not end up inside of it. */
const WALL_CLEARANCE = 0.3;
/** Pixels around the pointer which count as a hit of a point of a point cloud. */
const POINT_PIXELS = 4;

/**
 * The surface seen at a pixel: the terrain or anything on or above it (3D tiles, models, BIM, vectors, point clouds,
 * cross-sections of a cut box). `null` above the horizon, where there is nothing.
 */
export function pickSurface(map: SpvMap, pixel: number[]): SurfacePoint | null {
  const view = map.getView();
  const {origin, direction} = view.getRayForPixel(pixel);
  const o = map.getOrigin();
  const us = map.getUnitScale();
  const raycaster = new THREE.Raycaster();
  raycaster.ray.origin.set((origin[0] - o[0]) * us, origin[2] * us, -(origin[1] - o[1]) * us);
  raycaster.ray.direction.set(direction[0], direction[2], -direction[1]).normalize();
  // sprites ask for it
  raycaster.camera = map.getCamera();

  const terrain = map.getTerrain();
  const ground = terrain?.getVisible() ? terrain.intersectRay(origin, direction, map) : null;
  let distance = ground ? map.toScene(ground).distanceTo(raycaster.ray.origin) : Infinity;

  const {fov, distance: viewDistance} = view.getCameraState();
  const reach = ground ? distance : viewDistance * us;
  raycaster.params.Points = {threshold: (POINT_PIXELS * 2 * Math.tan(fov / 2) * reach) / (map.getSize()?.[1] ?? 1)};

  const cut = map.getCutBox();
  const toward = raycaster.ray.direction.clone().negate();
  let hit = null as {point: THREE.Vector3; normal: THREE.Vector3 | null} | null;
  const test = (object: THREE.Object3D, recursive: boolean) => {
    for (const found of raycaster.intersectObject(object, recursive)) {
      if (found.distance >= distance) break;
      const point = pointOf(found);
      if (!isShown(found.object) || isSymbol(found.object) || cut?.contains(map, point)) continue;
      distance = found.distance;
      hit = {point, normal: normalOf(found, toward)};
      break;
    }
  };
  const visit = (object: THREE.Object3D) => {
    if (!object.visible || object.userData.lineOfSight === false) return;
    if (object.userData.spvTerrain) {
      // the ground is picked above, the walls of excavations are not part of it
      object.children.filter((child) => child.name === 'excavation-walls').forEach(visit);
      return;
    }
    // 3D tiles search their loaded tiles themselves
    if ((object as {isTilesGroup?: boolean}).isTilesGroup) return test(object, true);
    if (((object as THREE.Mesh).isMesh || (object as THREE.Points).isPoints) && !isSymbol(object)) test(object, false);
    object.children.forEach(visit);
  };
  map.getSceneRoot().children.forEach(visit);

  const section = cut && map.getCutSections().intersectRay(raycaster.ray);
  if (section && section.distance < distance) hit = {point: section.point, normal: null};

  if (hit) {
    const [x, y, elevation] = map.fromScene(hit.point);
    const place = hit.point.clone();
    const n = hit.normal;
    if (n && Math.hypot(n.x, n.z) > 0.7) {
      const clearance = WALL_CLEARANCE * getUnitsPerMeter(view.getProjection(), [x, y]) * us;
      place.addScaledVector(new THREE.Vector3(n.x, 0, n.z).normalize(), clearance);
    }
    const [px, py] = map.fromScene(place);
    return {position: [px, py], base: elevation, elevation};
  }
  if (ground) return {position: [ground[0], ground[1]], base: null, elevation: ground[2]};
  const plane = view.getGroundPointForPixel(pixel);
  if (!plane) return null;
  return {position: [plane[0], plane[1]], base: null, elevation: terrain?.getDrawnHeight(plane[0], plane[1]) ?? view.getCenterElevation()};
}

/** The point of a hit: for point clouds the point itself, not the place on the ray next to it. */
function pointOf(found: THREE.Intersection): THREE.Vector3 {
  const points = found.object as THREE.Points;
  if (!points.isPoints) return found.point;
  return new THREE.Vector3().fromBufferAttribute(points.geometry.getAttribute('position'), found.index!).applyMatrix4(points.matrixWorld);
}

/** World normal of the face which was hit, turned towards the viewer. */
function normalOf(found: THREE.Intersection, toward: THREE.Vector3): THREE.Vector3 | null {
  if (!found.face) return null;
  const object = found.object as THREE.InstancedMesh & THREE.BatchedMesh;
  const matrix = new THREE.Matrix4();
  if (object.isInstancedMesh) object.getMatrixAt(found.instanceId!, matrix);
  else if (object.isBatchedMesh) object.getMatrixAt(found.batchId!, matrix);
  matrix.premultiply(object.matrixWorld);
  const normal = found.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix));
  return normal.dot(toward) < 0 ? normal.negate() : normal;
}
