import * as THREE from 'three';
import Source, {type Options as SourceOptions} from './Source';
import {ResponseError} from '../net';
import {ecefToEnuRotation, geodeticToEcef} from '../tiles3d/placement';

export type Refine = 'ADD' | 'REPLACE';

/** Bounding volume in tileset (ECEF/local) coordinates: sphere `center/radius`, optionally oriented box `halfAxes` (columns). */
export type TileBounds = {
  type: 'box' | 'sphere' | 'region';
  center: THREE.Vector3;
  /** Radius of the enclosing sphere. */
  radius: number;
  /** Half axes as matrix columns (boxes and regions). */
  halfAxes: THREE.Matrix3 | null;
};

export type TileContentRef = {uri: string; url: string};

export type TileState = 'unloaded' | 'loading' | 'loaded' | 'failed';

export type TileNode = {
  id: number;
  depth: number;
  parent: TileNode | null;
  children: TileNode[];
  geometricError: number;
  refine: Refine;
  /** Local `transform` of the tile and the accumulated transform from the tileset root (identity when absent). */
  transform: THREE.Matrix4;
  worldTransform: THREE.Matrix4;
  /** Bounding volume in tileset space (the tile's transform chain is applied); inherited from the parent when absent. */
  bounds: TileBounds | null;
  contents: TileContentRef[];
  /** `true` when the (only) content is another tileset (`.json`). */
  external: boolean;
  /** glTF up axis of the tileset this tile belongs to (3D Tiles 1.0 `asset.gltfUpAxis`, default Y). */
  gltfUpAxis: 'X' | 'Y' | 'Z';
  /** URL of the tileset JSON this tile was defined in. */
  baseUrl: string;
  state: TileState;
  /** Set by `Tileset`: loaded content, byte size, last frame used. */
  content: any;
  bytes: number;
  lastVisitedFrame: number;
  [key: string]: any;
};

export type ParsedTileset = {
  version: string;
  asset: Record<string, any>;
  geometricError: number;
  root: TileNode;
  /** Number of tiles in this JSON. */
  tileCount: number;
  warnings: string[];
};

export type ParseOptions = {
  /** Accumulated transform of the parent (for external tilesets). */
  parentTransform?: THREE.Matrix4;
  parentRefine?: Refine;
  parentDepth?: number;
  parent?: TileNode | null;
  parentBounds?: TileBounds | null;
  /** Extra query parameters appended to every content URI. */
  queryParameters?: Record<string, string>;
};

let nextTileId = 1;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DUMMY_ORIGIN = 'http://spv.invalid';

/** Resolves `uri` against `base` (also relative bases) and appends `queryParameters` that are not yet present. */
export function resolveUri(uri: string, base: string, queryParameters?: Record<string, string>): string {
  if (/^data:/i.test(uri)) return uri;
  const baseIsAbsolute = SCHEME.test(base);
  const pageBase = (globalThis as any).location?.href as string | undefined;
  const absBase = baseIsAbsolute ? base : new URL(base, pageBase ?? DUMMY_ORIGIN + '/').href;
  const url = new URL(uri, absBase);
  if (queryParameters) {
    for (const key of Object.keys(queryParameters)) {
      if (!url.searchParams.has(key)) url.searchParams.set(key, queryParameters[key]);
    }
  }
  let result = url.href;
  if (!baseIsAbsolute && !SCHEME.test(uri) && result.startsWith(DUMMY_ORIGIN)) {
    result = result.slice(DUMMY_ORIGIN.length);
    if (!base.startsWith('/')) result = result.slice(1);
  }
  return result;
}

function sampleRegion(region: number[]): THREE.Vector3[] {
  const [w, s, e0, n, minH, maxH] = region;
  const e = e0 < w ? e0 + 2 * Math.PI : e0;
  const pts: THREE.Vector3[] = [];
  const steps = 4;
  const deg = 180 / Math.PI;
  for (const h of [minH, (minH + maxH) / 2, maxH]) {
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        pts.push(geodeticToEcef((w + ((e - w) * i) / steps) * deg, (s + ((n - s) * j) / steps) * deg, h));
      }
    }
  }
  return pts;
}

/** Oriented bounding box (ECEF) of a geographic region `[west, south, east, north, minH, maxH]` (radians, metres). */
export function regionToBounds(region: number[]): TileBounds {
  const [w, s, e0, n] = region;
  const e = e0 < w ? e0 + 2 * Math.PI : e0;
  const deg = 180 / Math.PI;
  const lon = ((w + e) / 2) * deg;
  const lat = ((s + n) / 2) * deg;
  const rot = ecefToEnuRotation(lon, lat);
  const mid = geodeticToEcef(lon, lat, (region[4] + region[5]) / 2);
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const p = new THREE.Vector3();
  for (const q of sampleRegion(region)) {
    p.copy(q).sub(mid).applyMatrix4(rot);
    min.min(p);
    max.max(p);
  }
  const rEnu = new THREE.Matrix4().copy(rot).transpose();
  const half = max.clone().sub(min).multiplyScalar(0.5);
  const centerEnu = max.clone().add(min).multiplyScalar(0.5);
  const center = centerEnu.clone().applyMatrix4(rEnu).add(mid);
  const re = rEnu.elements;
  const axes = new THREE.Matrix3().set(
    re[0] * half.x, re[4] * half.y, re[8] * half.z,
    re[1] * half.x, re[5] * half.y, re[9] * half.z,
    re[2] * half.x, re[6] * half.y, re[10] * half.z,
  );
  return {type: 'region', center, radius: half.length(), halfAxes: axes};
}

function halfAxesRadius(axes: THREE.Matrix3): number {
  const e = axes.elements;
  let r = 0;
  for (let i = 0; i < 4; i++) {
    const sy = i & 1 ? 1 : -1;
    const sz = i & 2 ? 1 : -1;
    r = Math.max(r, Math.hypot(e[0] + sy * e[3] + sz * e[6], e[1] + sy * e[4] + sz * e[7], e[2] + sy * e[5] + sz * e[8]));
  }
  return r;
}

/** Converts a 3D Tiles `boundingVolume` to tileset-space bounds. Regions ignore `transform` (they are in WGS84). */
export function boundingVolumeToBounds(bv: any, transform?: THREE.Matrix4 | null): TileBounds | null {
  if (!bv) return null;
  if (Array.isArray(bv.region) && bv.region.length >= 6) return regionToBounds(bv.region);
  if (Array.isArray(bv.box) && bv.box.length >= 12) {
    const b = bv.box as number[];
    const center = new THREE.Vector3(b[0], b[1], b[2]);
    const axes = new THREE.Matrix3().set(b[3], b[6], b[9], b[4], b[7], b[10], b[5], b[8], b[11]);
    if (transform) {
      center.applyMatrix4(transform);
      const m3 = new THREE.Matrix3().setFromMatrix4(transform);
      axes.premultiply(m3);
    }
    return {type: 'box', center, radius: halfAxesRadius(axes), halfAxes: axes};
  }
  if (Array.isArray(bv.sphere) && bv.sphere.length >= 4) {
    const s = bv.sphere as number[];
    const center = new THREE.Vector3(s[0], s[1], s[2]);
    let radius = s[3];
    if (transform) {
      center.applyMatrix4(transform);
      const el = transform.elements;
      const sx = Math.hypot(el[0], el[1], el[2]);
      const sy = Math.hypot(el[4], el[5], el[6]);
      const sz = Math.hypot(el[8], el[9], el[10]);
      radius *= Math.max(sx, sy, sz);
    }
    return {type: 'sphere', center, radius, halfAxes: null};
  }
  return null;
}

/** The 8 corners of the oriented box (empty for spheres). */
export function getBoundsCorners(b: TileBounds): THREE.Vector3[] {
  if (!b.halfAxes) return [];
  const e = b.halfAxes.elements;
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const sx = i & 1 ? 1 : -1;
    const sy = i & 2 ? 1 : -1;
    const sz = i & 4 ? 1 : -1;
    out.push(new THREE.Vector3(b.center.x + sx * e[0] + sy * e[3] + sz * e[6], b.center.y + sx * e[1] + sy * e[4] + sz * e[7], b.center.z + sx * e[2] + sy * e[5] + sz * e[8]));
  }
  return out;
}

/** Distance (metres) from `p` to the bounds; 0 when inside. */
export function distanceToBounds(b: TileBounds, p: THREE.Vector3): number {
  const dx = p.x - b.center.x;
  const dy = p.y - b.center.y;
  const dz = p.z - b.center.z;
  if (!b.halfAxes) return Math.max(Math.hypot(dx, dy, dz) - b.radius, 0);
  const inv = tmpInv.copy(b.halfAxes).invert();
  const l = tmpV.set(dx, dy, dz).applyMatrix3(inv);
  l.set(THREE.MathUtils.clamp(l.x, -1, 1), THREE.MathUtils.clamp(l.y, -1, 1), THREE.MathUtils.clamp(l.z, -1, 1)).applyMatrix3(b.halfAxes);
  return Math.hypot(dx - l.x, dy - l.y, dz - l.z);
}
const tmpInv = new THREE.Matrix3();
const tmpV = new THREE.Vector3();

function collectContents(json: any, baseUrl: string, queryParameters: Record<string, string> | undefined): TileContentRef[] {
  const raw: any[] = [];
  if (json.content) raw.push(json.content);
  if (Array.isArray(json.contents)) raw.push(...json.contents);
  const multi = json.extensions?.['3DTILES_multiple_contents']?.content;
  if (Array.isArray(multi)) raw.push(...multi);
  const out: TileContentRef[] = [];
  for (const c of raw) {
    const uri = c?.uri ?? c?.url;
    if (typeof uri === 'string') out.push({uri, url: resolveUri(uri, baseUrl, queryParameters)});
  }
  return out;
}

const isJsonUri = (uri: string) => /\.json(?:[?#]|$)/i.test(uri);

function parseTile(json: any, baseUrl: string, parent: TileNode | null, opts: ParseOptions, upAxis: 'X' | 'Y' | 'Z', warnings: string[], counter: {n: number}): TileNode {
  const transform = Array.isArray(json.transform) && json.transform.length === 16 ? new THREE.Matrix4().fromArray(json.transform) : new THREE.Matrix4();
  const parentWorld = parent ? parent.worldTransform : (opts.parentTransform ?? new THREE.Matrix4());
  const worldTransform = new THREE.Matrix4().multiplyMatrices(parentWorld, transform);
  const parentRefine = parent ? parent.refine : opts.parentRefine;
  const refine: Refine = json.refine === 'ADD' || json.refine === 'REPLACE' ? json.refine : (parentRefine ?? 'REPLACE');
  const parentBounds = parent ? parent.bounds : (opts.parentBounds ?? null);
  const contents = collectContents(json, baseUrl, opts.queryParameters);
  const tile: TileNode = {
    id: nextTileId++,
    depth: parent ? parent.depth + 1 : (opts.parentDepth ?? 0),
    parent: parent ?? opts.parent ?? null,
    children: [],
    geometricError: typeof json.geometricError === 'number' ? json.geometricError : 0,
    refine,
    transform,
    worldTransform,
    bounds: boundingVolumeToBounds(json.boundingVolume, worldTransform) ?? parentBounds,
    contents,
    external: contents.length === 1 && isJsonUri(contents[0].uri),
    gltfUpAxis: upAxis,
    baseUrl,
    state: 'unloaded',
    content: null,
    bytes: 0,
    lastVisitedFrame: -1,
  };
  counter.n++;
  if (json.implicitTiling || json.extensions?.['3DTILES_implicit_tiling']) {
    // the subtree tiles are expanded by 3d-tiles-renderer; the source only keeps the root metadata
    tile.implicit = true;
    return tile;
  }
  if (Array.isArray(json.children)) {
    for (const c of json.children) tile.children.push(parseTile(c, baseUrl, tile, opts, upAxis, warnings, counter));
  }
  return tile;
}

/**
 * Parses a tileset JSON (3D Tiles 1.0 and 1.1). Content URIs are resolved against `baseUrl`; `refine` is inherited,
 * `transform`s are accumulated into `worldTransform`, bounding volumes are converted to tileset space.
 */
export function parseTileset(json: any, baseUrl: string, options: ParseOptions = {}): ParsedTileset {
  if (!json || typeof json !== 'object' || !json.root) throw new Error('Invalid 3D Tiles tileset: missing `root`');
  const asset = json.asset ?? {};
  const version = String(asset.version ?? '1.0');
  const warnings: string[] = [];
  const upAxis: 'X' | 'Y' | 'Z' = parseFloat(version) < 1.1 && (asset.gltfUpAxis === 'Z' || asset.gltfUpAxis === 'X') ? asset.gltfUpAxis : 'Y';
  const counter = {n: 0};
  const root = parseTile(json.root, baseUrl, options.parent ?? null, options, upAxis, warnings, counter);
  if (options.parent == null) root.parent = null;
  return {version, asset, geometricError: typeof json.geometricError === 'number' ? json.geometricError : root.geometricError, root, tileCount: counter.n, warnings};
}

export type Options = SourceOptions & {
  /** URL of `tileset.json`. */
  url: string;
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  /** Extra query parameters (e.g. `{key: 'API_KEY'}`) added to every request (tileset and content). */
  queryParameters?: Record<string, string>;
  /** Extra `fetch` options. */
  fetchOptions?: RequestInit;
};

/** `3D Tiles` (OGC 3D Tiles 1.0/1.1) source: loads and parses the tileset JSON and fetches content for `Tiles3DLayer`. */
export default class OGC3DTiles extends Source {
  private url_: string;
  private headers_: Record<string, string>;
  private credentials_?: RequestCredentials;
  private queryParameters_: Record<string, string>;
  private fetchOptions_: RequestInit;
  private tileset_: ParsedTileset | null = null;
  private ready_: Promise<void>;
  private error_: Error | null = null;

  constructor(options: Options) {
    super({attributions: options.attributions, projection: options.projection, state: 'loading'});
    this.url_ = options.url;
    this.headers_ = options.headers ?? {};
    this.credentials_ = options.credentials;
    this.fetchOptions_ = options.fetchOptions ?? {};
    const params: Record<string, string> = {};
    try {
      new URL(options.url, (globalThis as any).location?.href ?? DUMMY_ORIGIN + '/').searchParams.forEach((v, k) => (params[k] = v));
    } catch {
      // keep empty
    }
    this.queryParameters_ = {...params, ...options.queryParameters};
    this.ready_ = this.load_();
    this.ready_.catch(() => {});
  }

  getUrl(): string {
    return this.url_;
  }
  getError(): Error | null {
    return this.error_;
  }
  /** Resolves when the root tileset JSON is parsed; rejects when loading failed. */
  ready(): Promise<void> {
    return this.ready_;
  }
  getTileset(): ParsedTileset | null {
    return this.tileset_;
  }
  getRoot(): TileNode | null {
    return this.tileset_?.root ?? null;
  }
  /** Bounding volume of the root tile in tileset (ECEF) coordinates, `null` until ready. */
  getRootBounds(): TileBounds | null {
    return this.tileset_?.root.bounds ?? null;
  }
  getQueryParameters(): Record<string, string> {
    return this.queryParameters_;
  }

  /** Resolves a (relative) content URI against `base` and adds the query parameters. */
  resolve(uri: string, base: string = this.url_): string {
    return resolveUri(uri, base, this.queryParameters_);
  }

  async fetch(url: string, signal?: AbortSignal): Promise<Response> {
    const init: RequestInit = {...this.fetchOptions_, headers: {...(this.fetchOptions_.headers as Record<string, string> | undefined), ...this.headers_}};
    if (this.credentials_) init.credentials = this.credentials_;
    if (signal) init.signal = signal;
    const response = await globalThis.fetch(url, init);
    if (!response.ok) throw new ResponseError(response);
    return response;
  }
  async fetchJSON(url: string, signal?: AbortSignal): Promise<any> {
    return (await this.fetch(url, signal)).json();
  }
  async fetchArrayBuffer(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    return (await this.fetch(url, signal)).arrayBuffer();
  }

  /** Parses an external tileset (`.json` content) and attaches its root below `tile`. */
  parseExternal(json: any, tile: TileNode, url: string): ParsedTileset {
    const parsed = parseTileset(json, url, {
      parentTransform: tile.worldTransform,
      parentRefine: tile.refine,
      parentDepth: tile.depth + 1,
      parent: tile,
      parentBounds: tile.bounds,
      queryParameters: this.queryParameters_,
    });
    for (const w of parsed.warnings) console.warn(`OGC3DTiles: ${w} (${url})`);
    return parsed;
  }

  private async load_(): Promise<void> {
    try {
      const url = this.resolve(this.url_, this.url_);
      const json = await this.fetchJSON(url);
      this.tileset_ = parseTileset(json, url, {queryParameters: this.queryParameters_});
      for (const w of this.tileset_.warnings) console.warn(`OGC3DTiles: ${w} (${url})`);
      this.setState('ready');
    } catch (e) {
      this.error_ = e instanceof Error ? e : new Error(String(e));
      this.setState('error');
      throw this.error_;
    }
  }

  /** Reloads the tileset JSON. */
  override refresh(): void {
    this.tileset_ = null;
    this.error_ = null;
    this.setState('loading');
    this.ready_ = this.load_();
    this.ready_.catch(() => {});
  }
}
