import * as THREE from 'three';
import {MeshLambertNodeMaterial} from 'three/webgpu';
import type {Coordinate, Extent} from '../extent';
import {getHeight, getWidth} from '../extent';
import type SpvMap from '../Map';
import type {DrapeRequest, FrameState} from '../render/FrameState';
import DTMFlat from '../source/DTMFlat';
import type DTMSource from '../source/DTM';
import type {ElevationTile} from '../source/DTM';
import type Excavation from '../terrain/Excavation';
import TerrainCutter from '../terrain/TerrainCutter';
import type TileGrid from '../tilegrid/TileGrid';
import type Projection from '../proj/Projection';
import type BaseLayer from './Base';
import Layer, {type Options as LayerOptions} from './Layer';

export type TerrainOptions = Omit<LayerOptions<DTMSource>, 'source'> & {
  /** Elevation source (default: flat terrain at 0 m). */
  source?: DTMSource;
  /** Vertices per tile side (default 65). */
  gridSize?: number;
  /** Refine a tile while its mesh cells are larger than this many screen pixels (default 6). */
  maxScreenSpaceError?: number;
  /** Size in pixels of the texture draped on each tile (default 256). */
  drapeSize?: number;
  /** Quad-tree levels below this are not draped (saves world-sized requests for regional data; default 0). */
  minDrapeZoom?: number;
  /** Colour of the ground where no 2D layer paints. */
  color?: THREE.ColorRepresentation;
  wireframe?: boolean;
  /** Vertical skirts hide cracks between LODs (default true). */
  skirt?: boolean;
  /** Finest quad-tree level (default: source max zoom + 2). */
  maxZoom?: number;
  /** Levels below a tile that is still loading which are requested ahead, judged by its height bounds (default 2). */
  prefetchLevels?: number;
  /** Elevation tiles kept in memory (default 512). */
  cacheSize?: number;
  /** Elevation requests in flight (default 6); tiles served by one request (see `DTMSource#getLoadKey`) count once. */
  maxConcurrentLoads?: number;
  maxConcurrentDrapes?: number;
};

type Tile = {
  key: string;
  coord: number[];
  extent: Extent;
  parent: Tile | null;
  children: Tile[] | null;
  state: 'idle' | 'loading' | 'ready' | 'error';
  data: ElevationTile | null;
  /** Elevations taken from the parent, to draw the tile while its own are still loading. */
  standIn: ElevationTile | null;
  minH: number;
  maxH: number;
  mesh: THREE.Mesh | null;
  builtKey: string;
  texture: THREE.Texture | null;
  drapeKey: string;
  drapeKeyPending: string | null;
  uvKey: string;
  lastUsed: number;
  drawnFrame: number;
  /** Last frame in which the children were shown instead of the tile. */
  splitFrame: number;
  abort: AbortController | null;
};

const tileKey = (c: number[]) => `${c[0]}/${c[1]}/${c[2]}`;
const indexCache = new Map<string, THREE.BufferAttribute>();

function getIndex(n: number, skirt: boolean): THREE.BufferAttribute {
  const id = `${n}:${skirt}`;
  let attr = indexCache.get(id);
  if (attr) return attr;
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  if (skirt) {
    const base = n * n;
    // skirt vertices: top edge (i), bottom edge, left edge (j), right edge, each n vertices
    const edges: number[][] = [[], [], [], []];
    for (let i = 0; i < n; i++) {
      edges[0].push(i); // north (j = 0)
      edges[1].push((n - 1) * n + i); // south
      edges[2].push(i * n); // west
      edges[3].push(i * n + n - 1); // east
    }
    for (let e = 0; e < 4; e++) {
      for (let i = 0; i < n - 1; i++) {
        const t0 = edges[e][i];
        const t1 = edges[e][i + 1];
        const s0 = base + e * n + i;
        const s1 = s0 + 1;
        idx.push(t0, s0, t1, t1, s0, s1, t0, t1, s0, t1, s1, s0);
      }
    }
  }
  const count = n * n + (skirt ? 4 * n : 0);
  attr = new THREE.BufferAttribute(count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1);
  indexCache.set(id, attr);
  return attr;
}

/**
 * Terrain (3D specific): renders a {@link DTMSource} as a quad-tree of meshes with screen-space-error LOD,
 * drapes all visible 2D layers of the map (Tile, Image, Vector, VectorTile …) on it, and answers elevation queries.
 * Hiding the terrain of the map leaves a flat ground at 0 m, so that the layers on it stay visible.
 */
export default class TerrainLayer extends Layer<DTMSource> {
  private gridSize_: number;
  private maxSSE_: number;
  private drapeSize_: number;
  private minDrapeZoom_: number;
  private color_: THREE.ColorRepresentation;
  private wireframe_: boolean;
  private skirt_: boolean;
  private maxZoomOpt_?: number;
  private cacheSize_: number;
  private maxLoads_: number;
  private maxDrapes_: number;
  private prefetchLevels_: number;

  private group_: THREE.Group | null = null;
  private tiles_ = new Map<string, Tile>();
  private roots_: Tile[] = [];
  private grid_: TileGrid | null = null;
  private gridProjection_: string | null = null;
  private inflightLoads_ = 0;
  /** Requests in flight by {@link DTMSource.getLoadKey}: tiles that share a request do not take another slot. */
  private inflightKeys_ = new Map<string, number>();
  private inflightDrapes_ = 0;
  private drawn_: Tile[] = [];
  private drapeRevision_ = 0;
  /** State of the drapeable layers when the textures were last marked as outdated. */
  private drapeState_ = '';
  private disposeQueue_: Array<{dispose(): void}> = [];
  private groupListener_: (() => void) | null = null;
  private visibleListener_: (() => void) | null = null;
  private loading_ = false;
  /** Hidden, and drawn as flat ground at 0 m instead of the elevations of the source. */
  private flat_ = false;
  private warned_ = false;
  private tmpBox_ = new THREE.Box3();
  private tmpV_ = new THREE.Vector3();
  private raycaster_ = new THREE.Raycaster();
  private cutter_ = new TerrainCutter();
  private excavationListener_ = () => this.map_?.render();

  constructor(options: TerrainOptions = {}) {
    super({...options, source: options.source ?? new DTMFlat()} as LayerOptions<DTMSource>);
    this.gridSize_ = Math.max(2, options.gridSize ?? 65);
    this.maxSSE_ = options.maxScreenSpaceError ?? 6;
    this.drapeSize_ = options.drapeSize ?? 256;
    this.minDrapeZoom_ = options.minDrapeZoom ?? 0;
    this.color_ = options.color ?? 0x9aa58a;
    this.wireframe_ = !!options.wireframe;
    this.skirt_ = options.skirt !== false;
    this.maxZoomOpt_ = options.maxZoom;
    this.cacheSize_ = options.cacheSize ?? 512;
    this.maxLoads_ = options.maxConcurrentLoads ?? 6;
    this.maxDrapes_ = options.maxConcurrentDrapes ?? 3;
    this.prefetchLevels_ = Math.max(0, options.prefetchLevels ?? 2);
    this.addChangeListener('opacity', () => {
      for (const t of this.tiles_.values()) if (t.mesh) this.applyOpacity_(t.mesh);
      this.map_?.render();
    });
  }

  /** A translucent terrain shows what is below the ground. */
  private applyOpacity_(mesh: THREE.Mesh): void {
    const material = mesh.material as THREE.Material;
    const opacity = this.getOpacity();
    const transparent = opacity < 1;
    if (material.transparent !== transparent) material.needsUpdate = true;
    material.transparent = transparent;
    material.opacity = opacity;
    // dimmed ground still blocks a line of sight
    material.userData.opacity = 1;
    // after other translucent objects, so that those below the ground are not hidden by its depth
    mesh.renderOrder = transparent ? 1 : 0;
  }

  override isSceneLayer(): boolean {
    return true;
  }
  isLoading(): boolean {
    // a terrain that is not drawn does not go on loading
    return this.loading_ && (this.getVisible() || this.flat_);
  }
  /** True while the hidden terrain stands in as flat ground at 0 m. */
  isFlat(): boolean {
    return this.flat_;
  }
  /** Called by the map: `true` for its terrain while that is hidden. */
  setFlat(flat: boolean): void {
    if (flat === this.flat_) return;
    this.flat_ = flat;
    if (this.group_) this.group_.visible = this.getVisible() || flat;
    this.reset_();
  }
  setWireframe(v: boolean): void {
    this.wireframe_ = v;
    for (const t of this.tiles_.values()) {
      if (t.mesh) (t.mesh.material as THREE.MeshLambertMaterial).wireframe = v;
    }
    this.map_?.render();
  }
  setColor(color: THREE.ColorRepresentation): void {
    this.color_ = color;
    for (const t of this.tiles_.values()) {
      if (t.mesh) (t.mesh.material as THREE.MeshLambertMaterial).color.set(this.texturedOrColor_(t));
    }
    this.map_?.render();
  }

  /** Forces all tile textures to be re-composed (call after changing something a layer cannot signal). */
  redrape(): void {
    this.drapeRevision_++;
    this.map_?.render();
  }

  protected override onSourceSet(): void {
    if (this.tiles_) this.reset_(); // not yet initialised when called from the base constructor
  }

  // ---- excavations -------------------------------------------------------------------------------------------------
  /** Pushes the terrain away where the excavation's object is (see {@link Excavation}). */
  addExcavation(excavation: Excavation): void {
    if (!this.cutter_.add(excavation)) return;
    excavation.on('change', this.excavationListener_);
    this.map_?.render();
  }

  removeExcavation(excavation: Excavation): void {
    if (!this.cutter_.remove(excavation)) return;
    excavation.un('change', this.excavationListener_);
    this.map_?.render();
  }

  getExcavations(): Excavation[] {
    return this.cutter_.getExcavations();
  }

  /** Called by the map once per frame, after the layers placed their objects. */
  updateExcavations(map: SpvMap): void {
    const group = this.group_;
    if (!group) return;
    if (!this.cutter_.isEmpty()) {
      for (const t of this.tiles_.values()) if (t.mesh) this.cutter_.patchMesh(t.mesh);
    }
    let signature: string | null = null;
    this.cutter_.update(map, group, {
      sample: (x, y) => this.sampleDrawn_(x, y),
      signature: () => (signature ??= this.getDrawnSignature()),
    });
    for (const child of group.children) if (child.name === 'excavation-walls') this.applyOpacity_(child as THREE.Mesh);
  }

  /** Height of the surface as it is drawn (triangles of the current level of detail) and its mesh cell size. */
  private sampleDrawn_(x: number, y: number): {height: number; cell: number} {
    const t = this.drawnAt_(x, y);
    if (t) return {height: this.tileHeight_(t, x, y), cell: (t.extent[2] - t.extent[0]) / (this.gridSize_ - 1)};
    return {height: this.getElevationAt([x, y]) ?? 0, cell: (this.map_?.getView().getResolution() ?? 1) * 8};
  }

  private drawnAt_(x: number, y: number): Tile | undefined {
    return this.drawn_.find(({extent: [x0, y0, x1, y1]}) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  }

  /** Height of the mesh of a tile at a point inside of it. */
  private tileHeight_(t: Tile, x: number, y: number): number {
    const d = this.surface_(t);
    if (!d) return 0;
    const [x0, y0, x1, y1] = t.extent;
    const u = ((x - x0) / (x1 - x0)) * (d.width - 1);
    const v = ((y1 - y) / (y1 - y0)) * (d.height - 1);
    const i = Math.max(0, Math.min(Math.floor(u), d.width - 2));
    const j = Math.max(0, Math.min(Math.floor(v), d.height - 2));
    const fu = u - i;
    const fv = v - j;
    const k = j * d.width + i;
    const a = d.data[k];
    const b = d.data[k + 1];
    const c = d.data[k + d.width];
    const e = d.data[k + d.width + 1];
    // the same diagonal as the mesh (see getIndex)
    return fu + fv <= 1 ? a + (b - a) * fu + (c - a) * fv : e + (c - e) * (1 - fu) + (b - e) * (1 - fv);
  }

  // ---- the drawn surface -------------------------------------------------------------------------------------------
  /** Height (m) of the surface as it is drawn at `[x, y]`; `undefined` where no tile is drawn. */
  getDrawnHeight(x: number, y: number): number | undefined {
    const t = this.drawnAt_(x, y);
    return t && this.tileHeight_(t, x, y);
  }

  /** For many heights within `extent`: as {@link getDrawnHeight}, and the range of heights there. */
  createHeightSampler(extent: Extent): {height(x: number, y: number): number | undefined; min: number; max: number} {
    const tiles = this.drawn_.filter(({extent: e}) => e[0] <= extent[2] && e[2] >= extent[0] && e[1] <= extent[3] && e[3] >= extent[1]);
    let last: Tile | undefined;
    const inside = (t: Tile, x: number, y: number) => x >= t.extent[0] && x <= t.extent[2] && y >= t.extent[1] && y <= t.extent[3];
    return {
      height: (x, y) => {
        if (!last || !inside(last, x, y)) last = tiles.find((t) => inside(t, x, y));
        return last && this.tileHeight_(last, x, y);
      },
      min: Math.min(...tiles.map((t) => (this.surface_(t) ? t.minH : 0))),
      max: Math.max(...tiles.map((t) => (this.surface_(t) ? t.maxH : 0))),
    };
  }

  /**
   * The drawn surface along the line from `[x0, y0]` to `[x1, y1]`: pieces `t0, t1, h0, h1` (`t` from 0 to 1) on which
   * the height (m) changes evenly.
   */
  getDrawnProfile(x0: number, y0: number, x1: number, y1: number): number[] {
    const out: number[] = [];
    const dx = x1 - x0;
    const dy = y1 - y0;
    for (const t of this.drawn_) {
      const [left, bottom, right, top] = t.extent;
      // the part of the line over the tile; a line along the border of two tiles counts for one of them
      let from = 0;
      let to = 1;
      for (const [start, delta, min, max] of [
        [x0, dx, left, right],
        [y0, dy, bottom, top],
      ]) {
        if (delta === 0) {
          if (start < min || start >= max) to = 0;
          continue;
        }
        const a = (min - start) / delta;
        const b = (max - start) / delta;
        from = Math.max(from, Math.min(a, b));
        to = Math.min(to, Math.max(a, b));
      }
      if (to - from <= 1e-9) continue;
      // the surface bends where the line crosses a grid line or a diagonal of the mesh
      const cells = (this.surface_(t)?.width ?? 2) - 1;
      const u = (s: number) => ((x0 + dx * s - left) / (right - left)) * cells;
      const v = (s: number) => ((top - y0 - dy * s) / (top - bottom)) * cells;
      const stops = [from, to];
      for (const value of [u, v, (s: number) => u(s) + v(s)]) {
        const a = value(from);
        const b = value(to);
        for (let k = Math.ceil(Math.min(a, b)); k < Math.max(a, b); k++) stops.push(from + ((k - a) / (b - a)) * (to - from));
      }
      stops.sort((a, b) => a - b);
      let previous = stops[0];
      let height = this.tileHeight_(t, x0 + dx * previous, y0 + dy * previous);
      for (const s of stops) {
        if (s - previous <= 1e-9) continue;
        const next = this.tileHeight_(t, x0 + dx * s, y0 + dy * s);
        out.push(previous, s, height, next);
        previous = s;
        height = next;
      }
    }
    return out;
  }

  /** Changes when the drawn surface does. */
  getDrawnSignature(): string {
    return this.drawn_.map((t) => `${t.key}:${t.builtKey}`).join(',');
  }

  // ---- scene lifecycle ---------------------------------------------------------------------------------------------
  override attachToScene(map: SpvMap): void {
    this.map_ = map;
    this.group_ = new THREE.Group();
    this.group_.name = 'terrain';
    // a cut box draws the cross-sections of the ground itself, see `CutSections`
    this.group_.userData.cut = false;
    // picked by `intersectRay`, see `pickSurface`
    this.group_.userData.spvTerrain = true;
    map.getSceneRoot().add(this.group_);
    // the group also reports changes of layers that are never painted (3D vectors, models …): those are ignored, so that
    // they do not redraw every texture
    const drapeState = () =>
      map
        .getAllLayers()
        .filter((l): l is Layer => l instanceof Layer && l.isDrapeable())
        .map((l) => `${layerId(l)}:${l.getRevision()}:${l.getVisible()}:${l.getOpacity()}:${l.getZIndex()}:${l.getExtent()}`)
        .join('|');
    this.drapeState_ = drapeState();
    this.groupListener_ = () => {
      const state = drapeState();
      if (state === this.drapeState_) return;
      this.drapeState_ = state;
      this.drapeRevision_++;
    };
    map.getLayerGroup().on('change', this.groupListener_);
    this.visibleListener_ = () => {
      if (this.group_) this.group_.visible = this.getVisible() || this.flat_;
      map.render();
    };
    this.on('change:visible', this.visibleListener_);
    this.group_.visible = this.getVisible() || this.flat_;
    for (const t of this.tiles_.values()) if (t.mesh) this.group_.add(t.mesh);
  }

  override detachFromScene(map: SpvMap): void {
    if (this.groupListener_) map.getLayerGroup().un('change', this.groupListener_);
    if (this.visibleListener_) this.un('change:visible', this.visibleListener_);
    this.groupListener_ = this.visibleListener_ = null;
    if (this.group_) {
      this.group_.removeFromParent();
      this.group_ = null;
    }
    this.cutter_.dispose();
    this.flat_ = false;
    this.reset_();
  }

  private reset_(): void {
    for (const t of this.tiles_.values()) this.disposeTile_(t);
    this.tiles_.clear();
    this.roots_ = [];
    this.grid_ = null;
    this.gridProjection_ = null;
    this.drawn_ = [];
    this.drapeRevision_++;
  }

  private disposeTile_(t: Tile): void {
    t.abort?.abort();
    if (t.mesh) {
      t.mesh.removeFromParent();
      t.mesh.geometry.dispose();
      (t.mesh.material as THREE.Material).dispose();
      t.mesh = null;
    }
    if (t.texture) {
      this.disposeQueue_.push(t.texture);
      t.texture = null;
    }
    t.state = 'idle';
  }

  // ---- quad-tree --------------------------------------------------------------------------------------------------
  private ensureGrid_(projection: Projection): void {
    const source = this.getSource()!;
    if (this.grid_ && this.gridProjection_ === projection.getCode()) return;
    this.reset_();
    this.grid_ = source.getTileGrid(projection);
    this.gridProjection_ = projection.getCode();
    const z = this.grid_.getMinZoom();
    const range = this.grid_.getFullTileRange(z);
    if (range) {
      for (let x = range.minX; x <= range.maxX; x++) {
        for (let y = range.minY; y <= range.maxY; y++) {
          this.roots_.push(this.getTile_([z, x, y], null));
        }
      }
    }
  }

  private getTile_(coord: number[], parent: Tile | null): Tile {
    const key = tileKey(coord);
    let t = this.tiles_.get(key);
    if (!t) {
      t = {
        key,
        coord,
        extent: this.grid_!.getTileCoordExtent(coord),
        parent,
        children: null,
        state: 'idle',
        data: null,
        standIn: null,
        minH: parent ? parent.minH : -500,
        maxH: parent ? parent.maxH : 9000,
        mesh: null,
        builtKey: '',
        texture: null,
        drapeKey: '',
        drapeKeyPending: null,
        uvKey: '',
        lastUsed: 0,
        drawnFrame: -1,
        splitFrame: -1,
        abort: null,
      };
      this.tiles_.set(key, t);
    }
    return t;
  }

  private getChildren_(t: Tile): Tile[] {
    if (!t.children) {
      const z = t.coord[0] + 1;
      const range = this.grid_!.getTileCoordChildTileRange(t.coord);
      t.children = [];
      if (range) {
        for (let x = range.minX; x <= range.maxX; x++) {
          for (let y = range.minY; y <= range.maxY; y++) {
            t.children.push(this.getTile_([z, x, y], t));
          }
        }
      }
    }
    return t.children;
  }

  private maxLevel_(projection: Projection): number {
    return this.maxZoomOpt_ ?? this.getSource()!.getMaxZoom(projection) + 2;
  }

  // ---- loading -----------------------------------------------------------------------------------------------------
  private load_(t: Tile, projection: Projection, key: string, requestRender: () => void): void {
    const source = this.getSource()!;
    t.state = 'loading';
    t.abort = new AbortController();
    this.inflightLoads_++;
    this.inflightKeys_.set(key, (this.inflightKeys_.get(key) ?? 0) + 1);
    const done = (data: ElevationTile | null, ok: boolean) => {
      this.inflightLoads_--;
      const n = this.inflightKeys_.get(key)! - 1;
      if (n > 0) this.inflightKeys_.set(key, n);
      else this.inflightKeys_.delete(key);
      if (t.state !== 'loading') return; // evicted meanwhile
      t.data = data;
      t.standIn = null;
      t.state = ok ? 'ready' : 'error';
      if (data) {
        t.minH = data.minElevation;
        t.maxH = data.maxElevation;
      } else {
        t.minH = t.maxH = 0;
      }
      this.inheritBounds_(t);
      if (!ok) {
        // treat as flat so that imagery stays visible
        t.state = 'ready';
        t.data = null;
      }
      requestRender();
    };
    if (this.flat_ || !source.intersectsExtent(t.extent, projection)) {
      queueMicrotask(() => done(null, true));
      return;
    }
    source
      .loadElevationTile(t.coord, projection, this.gridSize_, t.abort.signal)
      .then((d) => done(d, true))
      .catch((err) => {
        if (!t.abort?.signal.aborted && !this.warned_) {
          this.warned_ = true;
          console.warn('[spv] DTM tile failed', t.key, err);
        }
        done(null, false);
      });
  }

  /** Passes the height bounds of a loaded tile down to its descendants that are not loaded yet (prefetch). */
  private inheritBounds_(t: Tile): void {
    for (const c of t.children ?? []) {
      if (c.state === 'ready') continue;
      c.minH = t.minH;
      c.maxH = t.maxH;
      this.inheritBounds_(c);
    }
  }

  // ---- meshes ------------------------------------------------------------------------------------------------------
  /** The elevations the mesh of a tile is made of. */
  private surface_(t: Tile): ElevationTile | null {
    return t.state === 'ready' ? t.data : t.standIn;
  }

  /** The part of the parent's elevations under `t`, on a grid of the same size. */
  private standInFor_(t: Tile, parent: Tile): ElevationTile | null {
    const from = parent.data;
    if (!from) return null;
    const n = from.width;
    const data = new Float32Array(n * n);
    const [x0, y0, x1, y1] = t.extent;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) data[j * n + i] = sampleTile(from, x0 + (i / (n - 1)) * (x1 - x0), y1 - (j / (n - 1)) * (y1 - y0));
    }
    return {tileCoord: t.coord, extent: t.extent, width: n, height: n, data, minElevation: from.minElevation, maxElevation: from.maxElevation};
  }

  private buildMesh_(t: Tile, fs: FrameState): void {
    const key = `${fs.verticalScale}|${fs.unitScale}|${t.state === 'ready'}`;
    if (t.mesh && t.builtKey === key) return;
    const data = this.surface_(t);
    const n = data ? data.width : 2;
    const us = fs.unitScale;
    const vs = fs.verticalScale * us;
    const cx = (t.extent[0] + t.extent[2]) / 2;
    const cy = (t.extent[1] + t.extent[3]) / 2;
    const w = getWidth(t.extent);
    const h = getHeight(t.extent);
    const skirt = this.skirt_;
    const total = n * n + (skirt ? 4 * n : 0);
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const dx = (w / (n - 1)) * us;
    const dz = (h / (n - 1)) * us;
    const H = (i: number, j: number) => (data ? data.data[j * n + i] : 0);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        pos[k * 3] = ((i / (n - 1)) * w - w / 2) * us;
        pos[k * 3 + 1] = H(i, j) * vs;
        pos[k * 3 + 2] = ((j / (n - 1)) * h - h / 2) * us;
        // normal from central differences (scene units)
        const i0 = Math.max(i - 1, 0);
        const i1 = Math.min(i + 1, n - 1);
        const j0 = Math.max(j - 1, 0);
        const j1 = Math.min(j + 1, n - 1);
        const sx = ((H(i1, j) - H(i0, j)) * vs) / ((i1 - i0) * dx || 1);
        const sz = ((H(i, j1) - H(i, j0)) * vs) / ((j1 - j0) * dz || 1);
        const l = Math.hypot(sx, 1, sz);
        nor[k * 3] = -sx / l;
        nor[k * 3 + 1] = 1 / l;
        nor[k * 3 + 2] = -sz / l;
        uv[k * 2] = i / (n - 1);
        uv[k * 2 + 1] = 1 - j / (n - 1);
      }
    }
    if (skirt) {
      const depth = Math.max(dx * 2, (t.maxH - t.minH) * vs * 0.25);
      const edges: number[][] = [[], [], [], []];
      for (let i = 0; i < n; i++) {
        edges[0].push(i);
        edges[1].push((n - 1) * n + i);
        edges[2].push(i * n);
        edges[3].push(i * n + n - 1);
      }
      for (let e = 0; e < 4; e++) {
        for (let i = 0; i < n; i++) {
          const src = edges[e][i];
          const k = n * n + e * n + i;
          pos[k * 3] = pos[src * 3];
          pos[k * 3 + 1] = pos[src * 3 + 1] - depth;
          pos[k * 3 + 2] = pos[src * 3 + 2];
          nor[k * 3] = nor[src * 3];
          nor[k * 3 + 1] = nor[src * 3 + 1];
          nor[k * 3 + 2] = nor[src * 3 + 2];
          uv[k * 2] = uv[src * 2];
          uv[k * 2 + 1] = uv[src * 2 + 1];
        }
      }
    }
    let mesh = t.mesh;
    if (!mesh) {
      const geometry = new THREE.BufferGeometry();
      const material = new MeshLambertNodeMaterial({color: this.color_, wireframe: this.wireframe_, side: THREE.DoubleSide});
      mesh = new THREE.Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.userData.anchor = [cx, cy, 0];
      mesh.userData.tile = t.key;
      this.applyOpacity_(mesh);
      t.mesh = mesh;
      this.group_?.add(mesh);
    } else {
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BufferGeometry();
    }
    const g = mesh.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    // an attribute of its own per geometry (on the shared array): disposing one must not free the buffer of the others
    g.setIndex(new THREE.BufferAttribute(getIndex(n, skirt).array, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    fs.map.toScene([cx, cy, 0], mesh.position);
    mesh.updateMatrix();
    mesh.matrixWorldNeedsUpdate = true;
    t.builtKey = key;
    t.uvKey = '';
  }

  // ---- draping -----------------------------------------------------------------------------------------------------
  private getDrapeLayers_(map: SpvMap): Layer[] {
    const res = map.getView().getResolution() ?? 1;
    const zoom = map.getView().getZoom() ?? 0;
    const layers = map
      .getAllLayers()
      .filter((l): l is Layer => l instanceof Layer && l.isDrapeable() && l.getVisible() && l.getOpacity() > 0)
      .filter((l) => res < l.getMaxResolution() && res >= l.getMinResolution() && zoom > l.getMinZoom() && zoom <= l.getMaxZoom());
    return layers.map((l, i) => ({l, i})).sort((a, b) => (a.l.getZIndex() ?? 0) - (b.l.getZIndex() ?? 0) || a.i - b.i).map((x) => x.l);
  }

  private drapeKeyOf_(layers: BaseLayer[]): string {
    return `${this.drapeRevision_}|${layers.map(layerId).join(',')}`;
  }

  private startDrape_(t: Tile, layers: Layer[], key: string, fs: FrameState): void {
    const map = fs.map;
    const size = this.drapeSize_;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const projection = fs.viewState.projection;
    const request: DrapeRequest = {
      ctx,
      extent: t.extent,
      projection,
      width: size,
      height: size,
      resolution: getWidth(t.extent) / size,
      pixelRatio: 1,
      signal: t.abort?.signal,
    };
    t.drapeKeyPending = key;
    this.inflightDrapes_++;
    (async () => {
      for (const layer of layers) {
        ctx.save();
        ctx.globalAlpha = layer.getOpacity();
        const ext = layer.getExtent();
        if (ext) {
          const [x0, y0, x1, y1] = ext;
          const px = (x: number) => ((x - t.extent[0]) / getWidth(t.extent)) * size;
          const py = (y: number) => ((t.extent[3] - y) / getHeight(t.extent)) * size;
          ctx.beginPath();
          ctx.rect(px(x0), py(y1), px(x1) - px(x0), py(y0) - py(y1));
          ctx.clip();
        }
        try {
          await layer.drawTo(request);
        } catch (err) {
          if (!this.warned_) {
            this.warned_ = true;
            console.warn('[spv] drape failed', err);
          }
        }
        ctx.restore();
      }
    })().then(
      () => {
        this.inflightDrapes_--;
        fs.requestRender();
        if (t.state !== 'ready' || t.drapeKeyPending !== key) return;
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = Math.min(8, map.getRenderer()?.getMaxAnisotropy() ?? 1);
        if (t.texture) this.disposeQueue_.push(t.texture);
        t.texture = tex;
        t.drapeKey = key;
        t.drapeKeyPending = null;
        fs.requestRender();
      },
      () => {
        this.inflightDrapes_--;
        t.drapeKeyPending = null;
        fs.requestRender();
      },
    );
  }

  private texturedOrColor_(t: Tile): THREE.ColorRepresentation {
    return t.mesh && (t.mesh.material as THREE.MeshLambertMaterial).map ? 0xffffff : this.color_;
  }

  /** Binds the own or an inherited (ancestor) texture to the mesh. */
  private bindTexture_(t: Tile): void {
    if (!t.mesh) return;
    let src: Tile | null = t;
    while (src && !src.texture) src = src.parent;
    const mat = t.mesh.material as THREE.MeshLambertMaterial;
    const tex = src?.texture ?? null;
    const key = `${src?.key ?? ''}|${t.builtKey}`;
    if (mat.map !== tex) {
      mat.map = tex;
      mat.color.set(tex ? 0xffffff : this.color_);
      mat.needsUpdate = true;
    }
    if (t.uvKey === key) return;
    t.uvKey = key;
    if (!src) return;
    const S = this.drapeSize_;
    const uvAttr = t.mesh.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const n = this.gridSize_;
    const a = src.extent;
    const e = t.extent;
    const u0 = (e[0] - a[0]) / getWidth(a);
    const su = getWidth(e) / getWidth(a);
    const v0 = (e[1] - a[1]) / getHeight(a);
    const sv = getHeight(e) / getHeight(a);
    const nn = this.surface_(t)?.width ?? 2;
    const total = uvAttr.count;
    for (let k = 0; k < total; k++) {
      let ij: number;
      if (k < nn * nn) ij = k;
      else ij = edgeSource(k - nn * nn, nn);
      const i = ij % nn;
      const j = Math.floor(ij / nn);
      const u = i / (nn - 1);
      const v = 1 - j / (nn - 1);
      const uu = u0 + u * su;
      const vv = v0 + v * sv;
      uvAttr.setXY(k, (0.5 + uu * (S - 1)) / S, (0.5 + vv * (S - 1)) / S);
    }
    uvAttr.needsUpdate = true;
    void n;
  }

  // ---- frame -------------------------------------------------------------------------------------------------------
  override renderScene(fs: FrameState): void {
    const source = this.getSource();
    if (!source || !this.group_) return;
    for (const d of this.disposeQueue_) d.dispose();
    this.disposeQueue_.length = 0;
    const projection = fs.viewState.projection;
    this.ensureGrid_(projection);
    const map = fs.map;
    const layers = this.getDrapeLayers_(map);
    const drapeKey = layers.length ? this.drapeKeyOf_(layers) : '';
    const requests: Array<{tile: Tile; priority: number; depth: number}> = [];
    const drapeRequests: Array<{tile: Tile; priority: number}> = [];
    // textures of tiles that are not drawn right now, but may be next: started after those of the drawn tiles
    const spareDrapes: Array<{tile: Tile; priority: number}> = [];
    const drawn: Tile[] = [];
    const maxLevel = this.maxLevel_(projection);
    const cam = fs.camera.position;
    const near = fs.camera.near;
    const spacingFactor = fs.size[1] / fs.sseFactor;
    // seen from the top, a flat map has one scale everywhere: one level of detail, also in the corners of the screen
    const height = map.getMode() === '2d' ? cam.y : undefined;

    const tileBox = (t: Tile): THREE.Box3 => {
      const b = this.tmpBox_;
      const lo = fs.map.toScene([t.extent[0], t.extent[1], t.minH], this.tmpV_);
      const x0 = lo.x;
      const z1 = lo.z;
      const y0 = lo.y;
      const hi = fs.map.toScene([t.extent[2], t.extent[3], t.maxH], this.tmpV_);
      b.min.set(Math.min(x0, hi.x), Math.min(y0, hi.y), Math.min(z1, hi.z));
      b.max.set(Math.max(x0, hi.x), Math.max(y0, hi.y), Math.max(z1, hi.z));
      return b;
    };
    // an eye analysing the line of sight needs the ground around it, also where the camera does not look: a hill there
    // stands in its way. Its views are 90° wide, so `tan(fov/2)` is 1
    const eye = fs.eye;
    const eyeDist = (t: Tile): number => (eye ? tileBox(t).distanceToPoint(eye.position) : Infinity);
    const inCamera = (t: Tile): boolean => fs.frustum.intersectsBox(tileBox(t));
    const dist = (t: Tile): number => Math.max(Math.min(tileBox(t).distanceToPoint(cam), eyeDist(t)), near);
    const inView = (t: Tile): boolean => inCamera(t) || (!!eye && eyeDist(t) <= eye.range);

    const wantsRefine = (t: Tile, d: number): boolean => {
      if (t.coord[0] >= maxLevel) return false;
      const cell = (getWidth(t.extent) * fs.unitScale) / (this.gridSize_ - 1);
      if (!eye) return (cell * spacingFactor) / (height ?? d) > this.maxSSE_;
      const fromCamera = Math.max(tileBox(t).distanceToPoint(cam), near);
      const fromEye = eyeDist(t);
      if (fromEye <= eye.range && (cell * eye.resolution) / 2 / Math.max(fromEye, near) > this.maxSSE_) return true;
      return inCamera(t) && (cell * spacingFactor) / fromCamera > this.maxSSE_;
    };

    // Requests descendants of a tile that cannot be drawn yet, as far as they will be needed judging from the
    // (inherited) height bounds, so that the levels load in parallel instead of one round trip after the other.
    const prefetch = (t: Tile, depth: number): void => {
      if (depth > this.prefetchLevels_ || !wantsRefine(t, dist(t))) return;
      for (const c of this.getChildren_(t)) {
        if (!inView(c)) continue;
        c.lastUsed = fs.index;
        if (c.state === 'idle') requests.push({tile: c, priority: dist(c), depth});
        prefetch(c, depth + 1);
      }
    };

    const isDraped = (t: Tile): boolean => layers.length > 0 && t.coord[0] >= this.minDrapeZoom_;
    const needsDrape = (t: Tile): boolean => isDraped(t) && t.drapeKey !== drapeKey && t.drapeKeyPending !== drapeKey;

    const split = (t: Tile, kids: Tile[]): void => {
      t.splitFrame = fs.index;
      // textures only for what the camera sees
      if (needsDrape(t) && inCamera(t)) spareDrapes.push({tile: t, priority: dist(t)});
      for (const c of kids) {
        if (!inView(c)) continue;
        c.lastUsed = fs.index;
        if (c.state === 'ready') {
          visit(c);
        } else {
          c.standIn ??= this.standInFor_(c, t);
          drawn.push(c);
        }
      }
    };

    const visit = (t: Tile): void => {
      t.lastUsed = fs.index;
      if (t.state === 'idle') {
        requests.push({tile: t, priority: dist(t), depth: 0});
        prefetch(t, 1);
        return;
      }
      if (t.state !== 'ready') {
        prefetch(t, 1);
        return;
      }
      if (wantsRefine(t, dist(t)) && this.getChildren_(t).length > 0) {
        const kids = this.getChildren_(t);
        let all = true;
        for (const c of kids.filter(inView)) {
          c.lastUsed = fs.index;
          if (c.state === 'idle') {
            requests.push({tile: c, priority: dist(c), depth: 0});
            all = false;
          } else if (c.state !== 'ready') {
            all = false;
          }
        }
        for (const c of kids) if (c.state !== 'ready' && inView(c)) prefetch(c, 1);
        // Once split, it stays so: when turning the camera brings another child into view, its siblings keep their
        // detail and only the new one is drawn from the elevations of this tile until it is loaded.
        if (all || t.splitFrame === fs.index - 1) {
          split(t, kids);
          return;
        }
      } else if (t.splitFrame === fs.index - 1 && isDraped(t) && !t.texture && inCamera(t)) {
        // coarser from now on, but not before the texture is there: a borrowed one of an ancestor would be blurry
        const kids = this.getChildren_(t);
        if (kids.length) {
          if (needsDrape(t)) drapeRequests.push({tile: t, priority: dist(t)});
          split(t, kids);
          return;
        }
      }
      drawn.push(t);
    };

    for (const r of this.roots_) {
      if (inView(r)) visit(r);
    }

    if (!layers.length) this.dropTextures_();

    // hide previously drawn tiles that are no longer drawn
    for (const t of this.drawn_) {
      t.drawnFrame === fs.index || (t.mesh && (t.mesh.visible = false));
    }
    for (const t of drawn) {
      t.drawnFrame = fs.index;
      this.buildMesh_(t, fs);
      const mesh = t.mesh!;
      mesh.visible = true;
      this.bindTexture_(t);
      if (t.state === 'ready' && needsDrape(t) && inCamera(t)) {
        drapeRequests.push({tile: t, priority: dist(t)});
      }
    }
    this.drawn_ = drawn;

    // tiles needed for the next refinement first, then the prefetch (which leaves one slot free for them);
    // tiles that share a request already in flight (e.g. one coarser data tile) join it without taking a slot
    requests.sort((a, b) => a.depth - b.depth || a.priority - b.priority);
    for (const r of requests) {
      if (r.tile.state !== 'idle') continue;
      const key = source.getLoadKey(r.tile.coord, projection, this.gridSize_) ?? r.tile.key;
      const limit = this.maxLoads_ - (r.depth > 0 && this.maxLoads_ > 1 ? 1 : 0);
      if (this.inflightKeys_.has(key) || this.inflightKeys_.size < limit) this.load_(r.tile, projection, key, fs.requestRender);
    }
    drapeRequests.sort((a, b) => a.priority - b.priority);
    spareDrapes.sort((a, b) => a.priority - b.priority);
    for (const r of [...drapeRequests, ...spareDrapes]) {
      if (this.inflightDrapes_ >= this.maxDrapes_) break;
      this.startDrape_(r.tile, layers, drapeKey, fs);
    }

    this.evict_(fs.index);
    const pendingDrape = drawn.some((t) => t.state === 'ready' && t.drapeKey !== drapeKey && layers.length > 0 && t.coord[0] >= this.minDrapeZoom_ && inCamera(t));
    const loading = requests.length > 0 || this.inflightLoads_ > 0 || this.inflightDrapes_ > 0 || pendingDrape;
    this.loading_ = loading;
    if (loading) fs.requestRender();
  }

  /**
   * All draped layers are hidden or removed. Also the tiles that are not drawn lose their texture: their descendants
   * would inherit it. Drapes still in flight are discarded.
   */
  private dropTextures_(): void {
    for (const t of this.tiles_.values()) {
      t.drapeKey = '';
      t.drapeKeyPending = null;
      if (!t.texture) continue;
      this.disposeQueue_.push(t.texture);
      t.texture = null;
    }
  }

  private evict_(frame: number): void {
    if (this.tiles_.size <= this.cacheSize_) return;
    const candidates = [...this.tiles_.values()].filter((t) => t.lastUsed < frame - 120 && t.drawnFrame < frame - 120).sort((a, b) => a.lastUsed - b.lastUsed);
    let excess = this.tiles_.size - this.cacheSize_;
    for (const t of candidates) {
      if (excess <= 0) break;
      if (this.roots_.includes(t)) continue;
      this.disposeTile_(t);
      this.tiles_.delete(t.key);
      if (t.parent) t.parent.children = null;
      excess--;
    }
  }

  // ---- queries ----------------------------------------------------------------------------------------------------
  /**
   * Elevation (m) at `[x, y]` in the map projection from the finest loaded tile; `undefined` when nothing is loaded.
   * Excavations do not change it: it is the original ground.
   */
  getElevationAt(coordinate: Coordinate): number | undefined {
    if (this.flat_) return 0;
    const grid = this.grid_;
    if (!grid) return undefined;
    for (let z = grid.getMaxZoom(); z >= grid.getMinZoom(); z--) {
      const tc = grid.getTileCoordForCoordAndZ(coordinate, z);
      const t = this.tiles_.get(tileKey(tc));
      if (t && t.state === 'ready') {
        if (!t.data) return 0;
        return sampleTile(t.data, coordinate[0], coordinate[1]);
      }
    }
    return undefined;
  }

  /**
   * Intersects a ray (`origin`/`direction` in east/north/up projection units, see `View.getRayForPixel`)
   * with the rendered terrain (and its cross-sections in a cut box); returns `[x, y, height]` or `null`.
   */
  intersectRay(origin: number[], direction: number[], map: SpvMap): number[] | null {
    if (!this.drawn_.length) return null;
    const o = map.getOrigin();
    const us = map.getUnitScale();
    const ray = this.raycaster_;
    ray.ray.origin.set((origin[0] - o[0]) * us, origin[2] * us, -(origin[1] - o[1]) * us);
    ray.ray.direction.set(direction[0], direction[2], -direction[1]).normalize();
    ray.near = 0;
    ray.far = Infinity;
    const cut = map.getCutBox();
    let best: THREE.Vector3 | null = null;
    let bestD = Infinity;
    for (const t of this.drawn_) {
      const m = t.mesh;
      if (!m) continue;
      m.updateMatrixWorld();
      // the first hit that is not on ground removed by an excavation or a cut box
      const hit = ray.intersectObject(m, false).find((h) => !this.cutter_.isCut(h.point) && !cut?.contains(map, h.point));
      if (hit && hit.distance < bestD) {
        bestD = hit.distance;
        best = hit.point;
      }
    }
    // where the ray leaves a cut box into the ground it hits the cross-section
    const range = cut && this.getVisible() ? cut.intersectRay(map, ray.ray) : null;
    if (range && range[1] < bestD) {
      const point = ray.ray.at(range[1], new THREE.Vector3());
      const [x, y, height] = map.fromScene(point);
      const ground = this.getDrawnHeight(x, y);
      if (ground !== undefined && height < ground - 1e-3 && !this.cutter_.isCut(point)) best = point;
    }
    if (!best) return null;
    const c = map.fromScene(best);
    return c;
  }
}

function layerId(layer: BaseLayer): string {
  return ((layer as any).spv_id ??= Math.random().toString(36).slice(2));
}

function edgeSource(k: number, n: number): number {
  const e = Math.floor(k / n);
  const i = k % n;
  switch (e) {
    case 0:
      return i;
    case 1:
      return (n - 1) * n + i;
    case 2:
      return i * n;
    default:
      return i * n + n - 1;
  }
}

function sampleTile(d: ElevationTile, x: number, y: number): number {
  const u = ((x - d.extent[0]) / (d.extent[2] - d.extent[0])) * (d.width - 1);
  const v = ((d.extent[3] - y) / (d.extent[3] - d.extent[1])) * (d.height - 1);
  const uc = Math.min(Math.max(u, 0), d.width - 1);
  const vc = Math.min(Math.max(v, 0), d.height - 1);
  const i0 = Math.floor(uc);
  const j0 = Math.floor(vc);
  const i1 = Math.min(i0 + 1, d.width - 1);
  const j1 = Math.min(j0 + 1, d.height - 1);
  const fu = uc - i0;
  const fv = vc - j0;
  const a = d.data[j0 * d.width + i0];
  const b = d.data[j0 * d.width + i1];
  const c = d.data[j1 * d.width + i0];
  const e = d.data[j1 * d.width + i1];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + e * fu) * fv;
}
