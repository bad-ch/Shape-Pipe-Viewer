import * as THREE from 'three';
import {TilesRenderer} from '3d-tiles-renderer';
import {ImplicitTilingPlugin} from '3d-tiles-renderer/core/plugins';
import {GLTFExtensionsPlugin} from '3d-tiles-renderer/plugins';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import type {Extent} from '../extent';
import {toLonLat} from '../proj';
import type SpvMap from '../Map';
import type {FrameState} from '../render/FrameState';
import {addPointCloudSprites, disposePointCloudSprites, syncPointCloudSprites} from '../render/pointSprites';
import type OGC3DTiles from '../source/OGC3DTiles';
import {getBoundsCorners, type TileBounds} from '../source/OGC3DTiles';
import {createPlacement, looksLikeEcef, type LocalPlacement, type TilesetPlacement} from '../tiles3d/placement';
import Layer, {type Options as LayerOptions} from './Layer';

export type Tiles3DOptions = Omit<LayerOptions<OGC3DTiles>, 'source'> & {
  source?: OGC3DTiles;
  /** Pixels of screen space error above which a tile is refined (`TilesRenderer.errorTarget`, default 16). */
  maxScreenSpaceError?: number;
  /** Point size of point clouds: pixels, or scene units with `pointAttenuation` (default 2). */
  pointSize?: number;
  pointAttenuation?: boolean;
  /** Folder with the Draco decoder (default: Google's CDN). */
  dracoDecoderPath?: string;
  /** `KTX2Loader` enabling `KHR_texture_basisu` textures; call `detectSupport` after `map.whenRendererReady()`. */
  ktx2Loader?: any;
  /** Metres added to all heights. */
  heightOffset?: number;
  /** Adds the terrain elevation at the anchor to the height (for content modelled relative to the ground). */
  clampToTerrain?: boolean;
  /** For tilesets in local metres (not ECEF): where to put the tileset origin. */
  placement?: LocalPlacement;
  /** ECEF tilesets: `'tileset'` anchors at the bounding volume, `'view'` follows the view centre, `'auto'` (default) picks by size. */
  anchor?: 'auto' | 'tileset' | 'view';
  /** `'view'` anchor: distance (m) from the anchor at which the placement is re-centred on the view (default 2000). */
  reanchorDistance?: number;
  /** Maximum number of tiles / bytes in the library's LRU cache (shared by all renderers; library default if omitted). */
  cacheSize?: number;
  cacheBytes?: number;
  /** Parallel downloads of the library's shared download queue (library default if omitted). */
  maxConcurrentLoads?: number;
  /** `'unlit'`: ignore lights (MeshBasicMaterial). */
  lightingOverride?: 'unlit';
  /** Additional `3d-tiles-renderer` plugins (e.g. `UpdateOnChangePlugin`). Plugins that patch GLSL shaders do not work. */
  plugins?: object[];
};

export type Tiles3DStatistics = {
  tilesVisible: number;
  tilesActive: number;
  tilesLoaded: number;
  tilesLoading: number;
  tilesQueued: number;
  tilesFailed: number;
  triangles: number;
  points: number;
};

type TilesStats = {queued: number; downloading: number; parsing: number; loaded: number; failed: number};

const GLOBAL_RADIUS = 5e4;
const DRACO_PATH = 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/';

/**
 * OGC 3D Tiles layer (3D specific) built on `3d-tiles-renderer` (NASA-AMMOS 3DTilesRendererJS): the library loads,
 * parses (b3dm, i3dm, pnts, cmpt, glb/gltf, implicit tiling …) and refines the tiles by screen space error.
 * This layer places the tileset (ECEF or local metres) in the map projection (see `tiles3d/placement`) by one
 * double-precision matrix on the group that holds the tiles, and feeds the map camera into the renderer.
 */
export default class Tiles3DLayer extends Layer<OGC3DTiles> {
  private maxSSE_: number;
  private pointSize_: number;
  private pointAttenuation_: boolean;
  private dracoDecoderPath_?: string;
  private ktx2Loader_?: any;
  private heightOffset_: number;
  private clampToTerrain_: boolean;
  private placementOption_?: LocalPlacement;
  private anchorOption_: 'auto' | 'tileset' | 'view';
  private reanchorDistance_: number;
  private cacheSize_?: number;
  private cacheBytes_?: number;
  private maxLoads_?: number;
  private lighting_?: 'unlit';
  private extraPlugins_: object[];

  private group_: THREE.Group | null = null;
  private linearGroup_: THREE.Group | null = null;
  private tiles_: TilesRenderer | null = null;
  /** Cameras of the eye of a line of sight which the tiles are loaded for, too. */
  private eyeCameras_: THREE.Camera[] = [];
  private dracoLoader_: DRACOLoader | null = null;
  private placement_: TilesetPlacement | null = null;
  private placementKey_ = '';
  private followsView_ = false;
  private matrix_ = new THREE.Matrix4();
  private matrixKey_ = '';
  private counts_ = new WeakMap<THREE.Object3D, {triangles: number; points: number}>();
  private warnedLocal_ = false;
  private mapListener_: (() => void) | null = null;
  private offsetApplied_ = NaN;

  constructor(options: Tiles3DOptions = {}) {
    super({...options, source: undefined} as LayerOptions<OGC3DTiles>);
    this.maxSSE_ = options.maxScreenSpaceError ?? 16;
    this.pointSize_ = options.pointSize ?? 2;
    this.pointAttenuation_ = !!options.pointAttenuation;
    this.dracoDecoderPath_ = options.dracoDecoderPath;
    this.ktx2Loader_ = options.ktx2Loader;
    this.heightOffset_ = options.heightOffset ?? 0;
    this.clampToTerrain_ = !!options.clampToTerrain;
    this.placementOption_ = options.placement;
    this.anchorOption_ = options.anchor ?? 'auto';
    this.reanchorDistance_ = options.reanchorDistance ?? 2000;
    this.cacheSize_ = options.cacheSize;
    this.cacheBytes_ = options.cacheBytes;
    this.maxLoads_ = options.maxConcurrentLoads;
    this.lighting_ = options.lightingOverride;
    this.extraPlugins_ = options.plugins ?? [];
    this.addChangeListener('opacity', () => {
      this.applyToLoaded_();
      this.map_?.render();
    });
    this.addChangeListener('visible', () => {
      if (this.group_) this.group_.visible = this.getVisible();
      this.map_?.render();
    });
    if (options.source) this.setSource(options.source);
  }

  override isSceneLayer(): boolean {
    return true;
  }
  isLoading(): boolean {
    if (this.getSource()?.getState() === 'loading') return true;
    const s = (this.tiles_ as any)?.stats as TilesStats | undefined;
    return !!s && s.queued + s.downloading + s.parsing > 0;
  }
  /** The underlying `3d-tiles-renderer` instance (`null` until the source is ready and the layer was rendered). */
  getTilesRenderer(): TilesRenderer | null {
    return this.tiles_;
  }
  getPlacement(): TilesetPlacement | null {
    return this.placement_;
  }

  getStatistics(): Tiles3DStatistics {
    const t = this.tiles_;
    let triangles = 0;
    let points = 0;
    if (t) {
      t.forEachLoadedModel((scene, tile) => {
        if (!t.visibleTiles.has(tile)) return;
        const c = this.counts_.get(scene);
        if (c) {
          triangles += c.triangles;
          points += c.points;
        }
      });
    }
    const s = (t as any)?.stats as TilesStats | undefined;
    return {
      tilesVisible: t?.visibleTiles.size ?? 0,
      tilesActive: t?.activeTiles.size ?? 0,
      tilesLoaded: s?.loaded ?? 0,
      tilesLoading: (s?.downloading ?? 0) + (s?.parsing ?? 0),
      tilesQueued: s?.queued ?? 0,
      tilesFailed: s?.failed ?? 0,
      triangles,
      points,
    };
  }

  setMaxScreenSpaceError(v: number): void {
    this.maxSSE_ = v;
    if (this.tiles_) this.tiles_.errorTarget = v;
    this.map_?.render();
  }
  setHeightOffset(h: number): void {
    this.heightOffset_ = h;
    this.matrixKey_ = '';
    this.map_?.render();
  }
  setClampToTerrain(v: boolean): void {
    this.clampToTerrain_ = v;
    this.matrixKey_ = '';
    this.map_?.render();
  }
  setPlacement(placement: LocalPlacement | undefined): void {
    this.placementOption_ = placement;
    this.placement_ = null;
    this.placementKey_ = '';
    this.matrixKey_ = '';
    this.map_?.render();
  }
  setPointSize(size: number): void {
    this.pointSize_ = size;
    this.applyToLoaded_();
    this.map_?.render();
  }

  /**
   * Extent of the tileset in the view projection (for `view.fit`), `null` until the source is ready.
   * Global tilesets return the projection extent.
   */
  getBoundingExtent(): Extent | null {
    const source = this.getSource();
    const bounds = source?.getRootBounds();
    const projection = this.map_?.getView().getProjection() ?? source?.getProjection();
    if (!bounds || !projection) return null;
    const ecef = !this.placementOption_ && looksLikeEcef(bounds.center, bounds.radius);
    if (ecef && bounds.radius > 2e6) return projection.getExtent();
    if (!ecef && !this.placementOption_) return null;
    const placement = createPlacement(this.map_, bounds, {projection, placement: this.placementOption_, heightOffset: this.heightOffset_, projectionMode: 'vertex'});
    return placement.getExtent(this.boundsPoints_(bounds));
  }

  private boundsPoints_(b: TileBounds): THREE.Vector3[] {
    if (b.halfAxes) return getBoundsCorners(b);
    const r = b.radius;
    return [[r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]].map((d) => new THREE.Vector3(b.center.x + d[0], b.center.y + d[1], b.center.z + d[2]));
  }

  protected override onSourceSet(): void {
    if (this.group_) this.resetTiles_();
  }
  protected override handleSourceChange(): void {
    super.handleSourceChange();
    this.map_?.render();
  }

  // ---- scene lifecycle -------------------------------------------------------------------------------------------
  override attachToScene(map: SpvMap): void {
    this.map_ = map;
    this.group_ = new THREE.Group();
    this.group_.name = 'tiles3d';
    this.group_.visible = this.getVisible();
    this.linearGroup_ = new THREE.Group();
    this.linearGroup_.matrixAutoUpdate = false;
    this.group_.add(this.linearGroup_);
    map.getSceneRoot().add(this.group_);
    this.mapListener_ = () => {
      this.matrixKey_ = '';
    };
    map.on('originchange', this.mapListener_);
    this.matrixKey_ = '';
  }

  override detachFromScene(map: SpvMap): void {
    if (this.mapListener_) map.un('originchange', this.mapListener_);
    this.mapListener_ = null;
    this.resetTiles_();
    this.group_?.removeFromParent();
    this.group_ = this.linearGroup_ = null;
  }

  private resetTiles_(): void {
    if (this.tiles_) {
      this.tiles_.group.removeFromParent();
      this.tiles_.dispose();
      this.tiles_ = null;
    }
    this.eyeCameras_ = [];
    this.dracoLoader_?.dispose();
    this.dracoLoader_ = null;
    this.placement_ = null;
    this.placementKey_ = '';
    this.matrixKey_ = '';
  }

  protected override disposeInternal(): void {
    this.resetTiles_();
    super.disposeInternal();
  }

  // ---- TilesRenderer -------------------------------------------------------------------------------------------------
  private ensureTiles_(fs: FrameState): TilesRenderer | null {
    if (this.tiles_) return this.tiles_;
    const source = this.getSource();
    if (!source || source.getState() !== 'ready' || !this.linearGroup_) return null;
    const tiles = new TilesRenderer(source.getUrl());
    // requests go through the source: headers, credentials, fetch options and query parameters (API keys)
    tiles.registerPlugin({
      name: 'SPV_SOURCE',
      preprocessURL: (url: string) => source.resolve(url, url),
      fetchData: (url: string, options?: RequestInit) => source.fetch(url, options?.signal ?? undefined),
    });
    tiles.registerPlugin(new ImplicitTilingPlugin());
    this.dracoLoader_ = new DRACOLoader().setDecoderPath(this.dracoDecoderPath_ ?? DRACO_PATH);
    tiles.registerPlugin(new GLTFExtensionsPlugin({dracoLoader: this.dracoLoader_, ktxLoader: this.ktx2Loader_ ?? null}));
    for (const plugin of this.extraPlugins_) tiles.registerPlugin(plugin);

    // the library shares one LRU cache and request queues between all renderers: tune them only when asked
    if (this.cacheSize_ !== undefined) {
      tiles.lruCache.maxSize = this.cacheSize_;
      tiles.lruCache.minSize = Math.floor(this.cacheSize_ * 0.75);
    }
    if (this.cacheBytes_ !== undefined) {
      tiles.lruCache.maxBytesSize = this.cacheBytes_;
      tiles.lruCache.minBytesSize = Math.floor(this.cacheBytes_ * 0.75);
    }
    if (this.maxLoads_ !== undefined) (tiles.downloadQueue as any).maxJobsPerOrigin = this.maxLoads_;
    tiles.errorTarget = this.maxSSE_;

    const render = () => this.map_?.render();
    tiles.addEventListener('needs-update', render);
    tiles.addEventListener('tiles-load-end', render);
    tiles.addEventListener('load-model', (e: {scene: THREE.Object3D}) => {
      this.processScene_(e.scene);
      render();
    });
    tiles.addEventListener('dispose-model', (e: {scene: THREE.Object3D}) => disposePointCloudSprites(e.scene));
    tiles.addEventListener('load-error', (e: {error: Error; url: string | URL}) => console.warn('Tiles3D: failed to load', String(e.url), e.error));
    tiles.setCamera(fs.camera);
    tiles.group.matrixAutoUpdate = false;
    this.linearGroup_.add(tiles.group);
    this.tiles_ = tiles;
    this.matrixKey_ = '';
    return tiles;
  }

  private processScene_(scene: THREE.Object3D): void {
    let triangles = 0;
    let points = 0;
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
      if (!geometry) return;
      if ((o as THREE.Points).isPoints) {
        points += geometry.getAttribute('position')?.count ?? 0;
      } else if (mesh.isMesh) {
        triangles += (geometry.index ? geometry.index.count : (geometry.getAttribute('position')?.count ?? 0)) / 3;
      }
    });
    this.counts_.set(scene, {triangles, points});
    // WebGPU draws points one pixel wide: point clouds are drawn as instanced squares
    addPointCloudSprites(scene);
    this.applyMaterialSettingsTo_(scene);
  }

  private applyToLoaded_(): void {
    this.tiles_?.forEachLoadedModel((scene) => this.applyMaterialSettingsTo_(scene));
  }

  private applyMaterialSettingsTo_(root: THREE.Object3D): void {
    const opacity = Math.min(Math.max(this.getOpacity(), 0), 1);
    root.traverse((o) => {
      if ((o as THREE.Points).isPoints) {
        const pm = (o as THREE.Points).material as THREE.PointsMaterial;
        pm.size = this.pointSize_;
        pm.sizeAttenuation = this.pointAttenuation_;
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.material) return;
      const apply = (mat: THREE.Material): THREE.Material => {
        const ud = mat.userData;
        if (ud.spvOpacity === undefined) {
          ud.spvOpacity = mat.opacity;
          ud.spvTransparent = mat.transparent;
        }
        let result = mat;
        const std = mat as THREE.MeshStandardMaterial;
        if (this.lighting_ === 'unlit' && std.isMeshStandardMaterial) {
          const basic = new THREE.MeshBasicMaterial({map: std.map, color: std.color, vertexColors: std.vertexColors, side: std.side, alphaMap: std.alphaMap, alphaTest: std.alphaTest, transparent: std.transparent, opacity: std.opacity});
          basic.userData = {...ud};
          mat.dispose();
          result = basic;
        }
        const wantTransparent = result.userData.spvTransparent || opacity < 1;
        if (result.transparent !== wantTransparent) result.needsUpdate = true;
        result.opacity = result.userData.spvOpacity * opacity;
        result.transparent = wantTransparent;
        return result;
      };
      // sprites of point clouds follow the material of their points, below
      if ((o as THREE.Sprite).isSprite) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(apply) : apply(mesh.material);
    });
    syncPointCloudSprites(root);
  }

  // ---- placement ---------------------------------------------------------------------------------------------------
  private ensurePlacement_(fs: FrameState, bounds: TileBounds | null): boolean {
    const code = fs.viewState.projection.getCode();
    const view = toLonLat(fs.viewState.center, fs.viewState.projection);
    if (this.placement_ && this.placementKey_ === code) {
      if (!this.followsView_ || this.placement_.distanceTo(view) < this.reanchorDistance_) return true;
    }
    const base = {projection: fs.viewState.projection, heightOffset: this.heightOffset_, projectionMode: 'local' as const};
    if (this.placementOption_) {
      this.placement_ = createPlacement(fs.map, bounds, {...base, placement: this.placementOption_});
      this.followsView_ = false;
    } else if (bounds && looksLikeEcef(bounds.center, bounds.radius)) {
      this.followsView_ = this.anchorOption_ === 'view' || (this.anchorOption_ === 'auto' && bounds.radius > GLOBAL_RADIUS);
      this.placement_ = createPlacement(fs.map, bounds, {...base, anchor: this.followsView_ ? [view[0], view[1], 0] : undefined});
    } else if (bounds) {
      if (!this.warnedLocal_) {
        this.warnedLocal_ = true;
        console.warn('Tiles3D: the tileset does not look like ECEF; no `placement` given, it is anchored at the view centre.');
      }
      this.placement_ = createPlacement(fs.map, bounds, {...base, placement: {coordinate: [fs.viewState.center[0], fs.viewState.center[1], 0]}});
      this.followsView_ = false;
    } else {
      return false;
    }
    this.placementKey_ = code;
    this.matrixKey_ = '';
    this.offsetApplied_ = NaN;
    return true;
  }

  private updateMatrix_(map: SpvMap): void {
    const placement = this.placement_!;
    let offset = this.heightOffset_;
    if (this.clampToTerrain_) offset += map.getElevation([placement.p0[0], placement.p0[1]]) ?? 0;
    const o = map.getOrigin();
    const key = `${o[0]},${o[1]},${map.getUnitScale()},${map.getVerticalScale()},${offset},${this.placementKey_}`;
    if (key === this.matrixKey_ && offset === this.offsetApplied_) return;
    this.matrixKey_ = key;
    this.offsetApplied_ = offset;
    placement.setHeightOffset(offset);
    placement.getMatrix(map, this.matrix_);
    // The library computes screen space error in the tileset frame and wants a *uniform* group scale. The map's
    // vertical scale (Mercator, exaggeration) is therefore split off into the parent group (N = diag(1, e, 1)).
    const j = placement.j;
    const kh = Math.sqrt(Math.abs(j[0] * j[3] - j[1] * j[2]));
    let e = kh > 0 ? map.getVerticalScale() / kh : 1;
    if (Math.abs(e - 1) < 1e-9) e = 1;
    const u = this.matrix_;
    for (const i of [1, 5, 9, 13]) u.elements[i] /= e;
    const lg = this.linearGroup_!;
    lg.matrix.makeScale(1, e, 1);
    lg.matrixWorldNeedsUpdate = true;
    const tg = this.tiles_?.group;
    if (tg) {
      tg.matrix.copy(u);
      tg.matrixWorldNeedsUpdate = true;
    }
  }

  /** What the eye of a line of sight sees is loaded too: it may stand in its way without being in view. */
  private syncEyeCameras_(tiles: TilesRenderer, fs: FrameState): void {
    const cameras = fs.eye?.cameras ?? [];
    for (const camera of this.eyeCameras_) if (!cameras.includes(camera as THREE.PerspectiveCamera)) tiles.deleteCamera(camera);
    for (const camera of cameras) {
      tiles.setCamera(camera);
      tiles.setResolution(camera, fs.eye!.resolution, fs.eye!.resolution);
    }
    this.eyeCameras_ = cameras;
  }

  // ---- rendering -----------------------------------------------------------------------------------------------------
  override renderScene(fs: FrameState): void {
    const source = this.getSource();
    if (!source || source.getState() !== 'ready' || !this.group_) return;
    if (!this.ensurePlacement_(fs, source.getRootBounds())) return;
    const tiles = this.ensureTiles_(fs);
    if (!tiles) return;
    this.updateMatrix_(fs.map);
    tiles.setResolution(fs.camera, fs.size[0], fs.size[1]);
    this.syncEyeCameras_(tiles, fs);
    this.group_.updateMatrixWorld(true);
    // Web Mercator on the WGS84 ellipsoid is anisotropic by ~0.3 %: the library's (harmless for SSE) warning is muted
    const warn = console.warn;
    console.warn = (...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].includes('Non uniform scale')) return;
      warn.apply(console, args);
    };
    try {
      tiles.update();
    } finally {
      console.warn = warn;
    }
    if (this.isLoading()) fs.requestRender();
  }
}
