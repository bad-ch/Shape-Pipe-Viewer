import * as THREE from 'three';
import type {Coordinate, Extent} from '../extent';
import {get as getProjection, getTransform, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';

/**
 * Placement of 3D Tiles content (ECEF or local metres) in the scene of a Shape-Pipe-Viewer map.
 *
 * scene = ((x - ox)·us, h·vs·us, -(y - oy)·us) with (ox, oy) the floating origin, `us` the unit scale and `vs` the
 * vertical scale. For a point p in ECEF the 'local' projection mode uses a *local linearisation* at an anchor point:
 *   d = R_enu·(p - anchor) = (e, n, u) metres,  xy = P0 + J·(e, n),  h = anchorHeight + heightOffset + u
 * where P0 is the anchor in the map projection and J the Jacobian of lon/lat → projection (projection units per metre,
 * by central differences, so Web Mercator scale 1/cos(φ), UTM grid convergence ... are handled).
 * The whole mapping is one affine 4x4 matrix computed in double precision; it is cheap to recompute when the origin or
 * the scales change. Error: the tangent plane departs from the ellipsoid by ≈ D²/(2R) (0.8 m at 3 km, 20 m at 15 km)
 * and J varies over the extent, so use the 'vertex' mode (every vertex ECEF → geodetic → projection) for large tilesets.
 */

export const WGS84_A = 6378137;
export const WGS84_F = 1 / 298.257223563;
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const DEG = Math.PI / 180;

export function geodeticToEcef(lonDeg: number, latDeg: number, h = 0, out = new THREE.Vector3()): THREE.Vector3 {
  const lon = lonDeg * DEG;
  const lat = latDeg * DEG;
  const s = Math.sin(lat);
  const c = Math.cos(lat);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
  return out.set((n + h) * c * Math.cos(lon), (n + h) * c * Math.sin(lon), (n * (1 - WGS84_E2) + h) * s);
}

/** ECEF → `[lon°, lat°, h]` (iterative, accurate to well below a millimetre away from the earth centre). */
export function ecefToGeodetic(x: number, y: number, z: number, out: number[] = [0, 0, 0]): number[] {
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - WGS84_E2));
  let n = WGS84_A;
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(lat);
    n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
    const h = Math.abs(lat) < Math.PI / 4 ? p / Math.cos(lat) - n : z / s - n * (1 - WGS84_E2);
    lat = Math.atan2(z, p * (1 - (WGS84_E2 * n) / (n + h)));
  }
  const s = Math.sin(lat);
  n = WGS84_A / Math.sqrt(1 - WGS84_E2 * s * s);
  out[0] = Math.atan2(y, x) / DEG;
  out[1] = lat / DEG;
  out[2] = Math.abs(lat) < Math.PI / 4 ? p / Math.cos(lat) - n : z / s - n * (1 - WGS84_E2);
  return out;
}

/** Rotation ECEF → ENU (rows east, north, up) at the geodetic position, as a Matrix4 without translation. */
export function ecefToEnuRotation(lonDeg: number, latDeg: number, out = new THREE.Matrix4()): THREE.Matrix4 {
  const lon = lonDeg * DEG;
  const lat = latDeg * DEG;
  const sl = Math.sin(lon);
  const cl = Math.cos(lon);
  const sp = Math.sin(lat);
  const cp = Math.cos(lat);
  return out.set(-sl, cl, 0, 0, -sp * cl, -sp * sl, cp, 0, cp * cl, cp * sl, sp, 0, 0, 0, 0, 1);
}

/** Test whether bounds look like ECEF coordinates (centre on the earth surface, or a global volume). */
export function looksLikeEcef(center: THREE.Vector3, radius: number): boolean {
  const d = center.length();
  return radius > 2e6 || (d > 6.0e6 && d < 6.6e6);
}

export type MapLike = {getView(): {getProjection(): Projection}};
export type FrameLike = {getOrigin(): Coordinate; getUnitScale(): number; getVerticalScale(): number};

export type LocalPlacement = {
  /** Map position `[x, y, h]` (view projection, h in metres) of the tileset origin. */
  coordinate: Coordinate;
  /** Counter-clockwise rotation (radians) about the vertical axis. */
  rotation?: number;
  /** Uniform scale of the tileset coordinates. */
  scale?: number;
};

export type PlacementOptions = {
  /** Projection (default: the view projection of `map`). */
  projection?: ProjectionLike;
  /** `'local'` (default): linearisation at the anchor. `'vertex'`: warp every vertex (exact, slower). */
  projectionMode?: 'local' | 'vertex';
  /** For tilesets that are not in ECEF. */
  placement?: LocalPlacement;
  /** Metres added to all heights. */
  heightOffset?: number;
  /** ECEF anchor override `[lon°, lat°, h]` (default: the centre of the bounds). */
  anchor?: number[];
};

export type VertexFrame = {
  /** Anchor in projection units and height `[X, Y, H]`. */
  anchor: Coordinate;
  /** Matrix mapping the baked vertices (X - Xc, h - Hc, -(Y - Yc)) to the scene. */
  getMatrix(frame: FrameLike, out?: THREE.Matrix4): THREE.Matrix4;
};

/** Jacobian (projection units per metre) of lon/lat → projection at `lonDeg/latDeg`, `[dx/de, dx/dn, dy/de, dy/dn]`. */
export function projectionJacobian(projection: Projection, lonDeg: number, latDeg: number): number[] {
  const t = getTransform('EPSG:4326', projection);
  const s = Math.sin(latDeg * DEG);
  const w = Math.sqrt(1 - WGS84_E2 * s * s);
  const nRad = WGS84_A / w;
  const mRad = (WGS84_A * (1 - WGS84_E2)) / (w * w * w);
  const step = 50;
  const dLon = step / (nRad * Math.max(Math.cos(latDeg * DEG), 1e-9)) / DEG;
  const dLat = step / mRad / DEG;
  const e1 = t([lonDeg + dLon, latDeg], undefined, 2);
  const e0 = t([lonDeg - dLon, latDeg], undefined, 2);
  const n1 = t([lonDeg, latDeg + dLat], undefined, 2);
  const n0 = t([lonDeg, latDeg - dLat], undefined, 2);
  const k = 1 / (2 * step);
  return [(e1[0] - e0[0]) * k, (n1[0] - n0[0]) * k, (e1[1] - e0[1]) * k, (n1[1] - n0[1]) * k];
}

function affineToScene(p0: number[], j: number[], h0: number, frame: FrameLike, out: THREE.Matrix4): THREE.Matrix4 {
  const o = frame.getOrigin();
  const us = frame.getUnitScale();
  const vs = frame.getVerticalScale();
  return out.set(
    j[0] * us, j[1] * us, 0, (p0[0] - o[0]) * us,
    0, 0, vs * us, h0 * vs * us,
    -j[2] * us, -j[3] * us, 0, -(p0[1] - o[1]) * us,
    0, 0, 0, 1,
  );
}

export class TilesetPlacement {
  readonly projection: Projection;
  readonly mode: 'ecef' | 'local';
  readonly projectionMode: 'local' | 'vertex';
  /** Anchor `[lon°, lat°]`. */
  readonly anchorLonLat: number[];
  /** Height of the anchor (ellipsoidal metres, without `heightOffset`). */
  readonly anchorHeight: number;
  /** Anchor in the map projection. */
  readonly p0: number[];
  /** Jacobian at the anchor. */
  readonly j: number[];
  /** Maps content coordinates to ENU metres at the anchor. */
  readonly contentToEnu: THREE.Matrix4;
  private heightOffset_: number;
  private toProjection_: (c: number[], o?: number[], d?: number) => number[];

  constructor(projection: Projection, mode: 'ecef' | 'local', anchorLonLat: number[], anchorHeight: number, contentToEnu: THREE.Matrix4, heightOffset = 0, projectionMode: 'local' | 'vertex' = 'local', p0?: number[]) {
    this.projection = projection;
    this.mode = mode;
    this.projectionMode = mode === 'ecef' ? projectionMode : 'local';
    this.anchorLonLat = anchorLonLat;
    this.anchorHeight = anchorHeight;
    this.contentToEnu = contentToEnu;
    this.heightOffset_ = heightOffset;
    this.toProjection_ = getTransform('EPSG:4326', projection) as any;
    this.p0 = p0 ?? this.toProjection_([anchorLonLat[0], anchorLonLat[1]], undefined, 2);
    this.j = projectionJacobian(projection, anchorLonLat[0], anchorLonLat[1]);
  }

  getHeightOffset(): number {
    return this.heightOffset_;
  }
  setHeightOffset(h: number): void {
    this.heightOffset_ = h;
  }

  /** Matrix mapping content coordinates (ECEF, or tileset-local) to scene coordinates (linearised). */
  getMatrix(frame: FrameLike, out = new THREE.Matrix4()): THREE.Matrix4 {
    affineToScene(this.p0, this.j, this.anchorHeight + this.heightOffset_, frame, out);
    return out.multiply(this.contentToEnu);
  }

  /** `[x, y, h]` (projection units, metres) of a content point, linearised. */
  toProjected(p: THREE.Vector3, out: number[] = [0, 0, 0]): number[] {
    const e = p.clone().applyMatrix4(this.contentToEnu);
    out[0] = this.p0[0] + this.j[0] * e.x + this.j[1] * e.y;
    out[1] = this.p0[1] + this.j[2] * e.x + this.j[3] * e.y;
    out[2] = this.anchorHeight + this.heightOffset_ + e.z;
    return out;
  }

  /** Exact `[x, y, h]` of an ECEF point (geodetic → projection); falls back to {@link toProjected} for local tilesets. */
  toProjectedExact(p: THREE.Vector3, out: number[] = [0, 0, 0]): number[] {
    if (this.mode !== 'ecef') return this.toProjected(p, out);
    const g = ecefToGeodetic(p.x, p.y, p.z);
    const c = this.toProjection_([g[0], g[1]], undefined, 2);
    out[0] = c[0];
    out[1] = c[1];
    out[2] = g[2] + this.heightOffset_;
    return out;
  }

  /** Inverse of {@link toProjectedExact}: ECEF of a projected position `[x, y, h]` (ECEF placements only). */
  fromProjectedExact(x: number, y: number, h: number, out = new THREE.Vector3()): THREE.Vector3 {
    const ll = getTransform(this.projection, 'EPSG:4326')([x, y], undefined, 2);
    return geodeticToEcef(ll[0], ll[1], h - this.heightOffset_, out);
  }

  /** Extent in the projection of a set of content points. */
  getExtent(points: THREE.Vector3[]): Extent {
    const ext: Extent = [Infinity, Infinity, -Infinity, -Infinity];
    const c = [0, 0, 0];
    for (const p of points) {
      (this.projectionMode === 'vertex' ? this.toProjectedExact(p, c) : this.toProjected(p, c));
      ext[0] = Math.min(ext[0], c[0]);
      ext[1] = Math.min(ext[1], c[1]);
      ext[2] = Math.max(ext[2], c[0]);
      ext[3] = Math.max(ext[3], c[1]);
    }
    return ext;
  }

  /** Great-circle-ish distance in metres between the anchor and `[lon°, lat°]`. */
  distanceTo(lonLat: number[]): number {
    const dx = (lonLat[0] - this.anchorLonLat[0]) * DEG * Math.cos(this.anchorLonLat[1] * DEG);
    const dy = (lonLat[1] - this.anchorLonLat[1]) * DEG;
    return Math.hypot(dx, dy) * WGS84_A;
  }

  /**
   * Vertex mode: rewrites the vertices of all meshes/points below `root` (whose `matrix` is set to `rootToEcef`) into a
   * frame centred at `center` (ECEF) holding exact projection coordinates. Returns `null` (nothing changed) when the
   * content cannot be warped (instanced meshes) or the placement is not ECEF.
   */
  bakeVertices(root: THREE.Object3D, rootToEcef: THREE.Matrix4, center: THREE.Vector3): VertexFrame | null {
    if (this.mode !== 'ecef') return null;
    let unsupported = false;
    root.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.SkinnedMesh).isSkinnedMesh) unsupported = true;
    });
    if (unsupported) return null;

    const cg = ecefToGeodetic(center.x, center.y, center.z);
    const c = this.toProjection_([cg[0], cg[1]], undefined, 2);
    const xc = c[0];
    const yc = c[1];
    const hc = cg[2];
    const jc = projectionJacobian(this.projection, cg[0], cg[1]);
    const rEnu = ecefToEnuRotation(cg[0], cg[1]);
    const jb = new THREE.Matrix4().set(jc[0], jc[1], 0, 0, 0, 0, 1, 0, -jc[2], -jc[3], 0, 0, 0, 0, 0, 1);
    const normalBase = new THREE.Matrix3().getNormalMatrix(jb).multiply(new THREE.Matrix3().setFromMatrix4(rEnu));

    root.matrixAutoUpdate = false;
    root.matrix.copy(rootToEcef);
    root.updateMatrixWorld(true);
    const seen = new Set<THREE.BufferGeometry>();
    const v = new THREE.Vector3();
    const nm = new THREE.Matrix3();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!(mesh.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine)) return;
      let geometry = mesh.geometry as THREE.BufferGeometry;
      const pos = geometry.getAttribute('position');
      if (!pos) return;
      if (seen.has(geometry)) geometry = mesh.geometry = geometry.clone();
      seen.add(geometry);
      const m = mesh.matrixWorld.elements;
      const count = pos.count;
      const lonLat = new Array<number>(count * 2);
      const heights = new Float64Array(count);
      const g = [0, 0, 0];
      for (let i = 0; i < count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        ecefToGeodetic(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14], g);
        lonLat[2 * i] = g[0];
        lonLat[2 * i + 1] = g[1];
        heights[i] = g[2];
      }
      const proj = this.toProjection_(lonLat, undefined, 2);
      const out = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        out[3 * i] = proj[2 * i] - xc;
        out[3 * i + 1] = heights[i] - hc;
        out[3 * i + 2] = -(proj[2 * i + 1] - yc);
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(out, 3));
      const normal = geometry.getAttribute('normal');
      if (normal) {
        nm.getNormalMatrix(mesh.matrixWorld).premultiply(normalBase);
        const nOut = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          v.fromBufferAttribute(normal, i).applyMatrix3(nm).normalize();
          nOut[3 * i] = v.x;
          nOut[3 * i + 1] = v.y;
          nOut[3 * i + 2] = v.z;
        }
        geometry.setAttribute('normal', new THREE.BufferAttribute(nOut, 3));
      }
      geometry.boundingBox = geometry.boundingSphere = null;
    });
    root.traverse((o) => {
      o.matrixAutoUpdate = false;
      o.matrix.identity();
    });

    return {
      anchor: [xc, yc, hc],
      getMatrix: (frame, out = new THREE.Matrix4()) => {
        const o = frame.getOrigin();
        const us = frame.getUnitScale();
        const vs = frame.getVerticalScale();
        return out.set(us, 0, 0, (xc - o[0]) * us, 0, vs * us, 0, (hc + this.heightOffset_) * vs * us, 0, 0, us, -(yc - o[1]) * us, 0, 0, 0, 1);
      },
    };
  }
}

function resolveProjection(map: MapLike | null, options: PlacementOptions): Projection {
  const p = getProjection(options.projection as ProjectionLike) ?? map?.getView().getProjection();
  if (!p) throw new Error('createPlacement: no projection (pass a map or options.projection)');
  return p;
}

/**
 * Creates the placement of a tileset. `bounds` is its root bounding volume (centre in tileset/ECEF coordinates).
 * - `options.placement` given → tileset in local metres anchored at `placement.coordinate`.
 * - otherwise the tileset is expected in ECEF and anchored at `options.anchor` or the centre of `bounds`.
 */
export function createPlacement(map: MapLike | null, bounds: {center: THREE.Vector3} | null, options: PlacementOptions = {}): TilesetPlacement {
  const projection = resolveProjection(map, options);
  const heightOffset = options.heightOffset ?? 0;
  const local = options.placement;
  if (local) {
    const coord = local.coordinate;
    const lonLat = getTransform(projection, 'EPSG:4326')([coord[0], coord[1]], undefined, 2);
    const rot = new THREE.Matrix4().makeRotationZ(local.rotation ?? 0);
    const s = local.scale ?? 1;
    const contentToEnu = rot.multiply(new THREE.Matrix4().makeScale(s, s, s));
    return new TilesetPlacement(projection, 'local', lonLat, coord[2] ?? 0, contentToEnu, heightOffset, 'local', [coord[0], coord[1]]);
  }
  let lon: number;
  let lat: number;
  let h: number;
  if (options.anchor) {
    [lon, lat, h] = [options.anchor[0], options.anchor[1], options.anchor[2] ?? 0];
  } else if (bounds) {
    [lon, lat, h] = ecefToGeodetic(bounds.center.x, bounds.center.y, bounds.center.z);
  } else {
    throw new Error('createPlacement: bounds or anchor required');
  }
  const anchor = geodeticToEcef(lon, lat, h);
  const contentToEnu = ecefToEnuRotation(lon, lat).multiply(new THREE.Matrix4().makeTranslation(-anchor.x, -anchor.y, -anchor.z));
  return new TilesetPlacement(projection, 'ecef', [lon, lat], h, contentToEnu, heightOffset, options.projectionMode ?? 'local');
}
