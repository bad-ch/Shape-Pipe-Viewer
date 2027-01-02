import * as THREE from 'three';
import {ClippingGroup, WebGPURenderer, type WebGPURendererParameters} from 'three/webgpu';
import Collection from './Collection';
import type Control from './control/Control';
import {defaults as defaultControls} from './control/defaults';
import {injectStyles} from './css';
import type CutBox from './cut/CutBox';
import CutSections from './cut/CutSections';
import type {EventsKey} from './events/Target';
import type {Coordinate, Extent, Size} from './extent';
import type Interaction from './interaction/Interaction';
import {defaults as defaultInteractions} from './interaction/defaults';
import BaseLayer from './layer/Base';
import Layer from './layer/Layer';
import LayerGroup from './layer/Group';
import TerrainLayer from './layer/Terrain';
import type Light from './light/Light';
import AmbientLight from './light/AmbientLight';
import DirectionalLight from './light/DirectionalLight';
import type LineOfSight from './los/LineOfSight';
import Viewshed from './los/Viewshed';
import MapBrowserEvent, {MapEvent} from './MapBrowserEvent';
import BaseObject from './Object';
import {unByKey} from './Observable';
import {METERS_PER_UNIT} from './proj/Units';
import type {FrameState} from './render/FrameState';
import Haze, {type HazeOptions} from './render/Haze';
import PostPass from './render/PostPass';
import DTMFlat from './source/DTMFlat';
import View, {type ViewOptions} from './View';

export type MapOptions = {
  controls?: Collection<Control> | Control[];
  interactions?: Collection<Interaction> | Interaction[];
  layers?: BaseLayer[] | Collection<BaseLayer> | LayerGroup;
  pixelRatio?: number;
  keyboardEventTarget?: HTMLElement | Document | string;
  maxTilesLoading?: number;
  moveTolerance?: number;
  target?: HTMLElement | string;
  view?: View | ViewOptions;
  /**
   * `'2d'`: a flat map seen only from the top. The view cannot be tilted, terrain layers are ignored and there is no
   * haze; rotating stays possible (see `ViewOptions#enableRotation`). Default `'3d'`.
   */
  mode?: MapMode;
  /** 3D: projection units per metre of height; `'auto'` (default) compensates the Mercator point scale at the first view centre. */
  verticalScale?: number | 'auto';
  /** 3D: vertical exaggeration factor applied on top of the vertical scale (default 1). */
  exaggeration?: number;
  /** 3D: lights; default is an ambient light plus a directional "sun". `false` for none. */
  lights?: Light[] | Collection<Light> | false;
  /** 3D: terrain; default is a flat terrain at 0 m (created on demand). */
  terrain?: TerrainLayer | null;
  /** 3D: sky/clear colour (default 0xcfe3f5). */
  background?: THREE.ColorRepresentation;
  antialias?: boolean;
  /** 3D: blur and fog growing with the distance from the camera (default: none, everything is sharp). */
  haze?: HazeOptions | null;
  /** 3D: enables shadow mapping of the renderer. */
  shadows?: boolean;
  /** Passed to `THREE.WebGPURenderer`; `{forceWebGL: true}` uses WebGL 2 even where WebGPU is available. */
  rendererOptions?: WebGPURendererParameters;
};

/** How a map shows its content, see `MapOptions#mode`. */
export type MapMode = '2d' | '3d';

/** Graphics API the map draws with. */
export type RendererBackend = 'webgpu' | 'webgl';

const REBASE_FACTOR = 2e5;

/**
 * Ground of a 2D map: flat, one quad per tile. Tiles are refined while they are larger than 256·√2 screen pixels, so
 * their 256 px textures are shown at 0.7 to 1.4 times their size.
 */
function flatGround(): TerrainLayer {
  return new TerrainLayer({source: new DTMFlat(), gridSize: 2, maxScreenSpaceError: 256 * Math.SQRT2, maxZoom: 22, skirt: false, color: 0xf2f0eb});
}

/**
 * `spv/Map` rendering with three.js. The map owns the renderer, scene, camera and lights; layers add
 * three.js objects to `getSceneRoot()` (terrain, 3D tiles) or are draped on the terrain (2D layers).
 */
export default class SpvMap extends BaseObject {
  private options_: MapOptions;
  private mode_: MapMode;
  private controls_: Collection<Control>;
  private interactions_: Collection<Interaction>;
  private lights_: Collection<Light>;
  private viewport_: HTMLElement | null = null;
  private overlayContainer_: HTMLElement | null = null;
  private overlayContainerStopEvent_: HTMLElement | null = null;
  private canvas_: HTMLCanvasElement | null = null;
  private resizeObserver_: ResizeObserver | null = null;
  private keyboardTarget_: any = null;
  private renderer_: WebGPURenderer | null = null;
  private rendererReady_: Promise<WebGPURenderer | null> = Promise.resolve(null);
  private haze_: Haze | null = null;
  private viewshed_: Viewshed | null = null;
  private lineOfSightListener_ = () => this.render();
  private postPass_ = new PostPass();
  private scene_ = new THREE.Scene();
  /** Holds all layer objects, so that a cut box clips them all. */
  private sceneRoot_ = new ClippingGroup();
  private cutSections_ = new CutSections(this.sceneRoot_);
  private cutListener_ = () => this.render();
  private lightRoot_ = new THREE.Group();
  private camera_ = new THREE.PerspectiveCamera(45, 1, 1, 1000);
  private frustum_ = new THREE.Frustum();
  private projScreen_ = new THREE.Matrix4();
  private pixelRatio_: number;
  private origin_: Coordinate | null = null;
  private unitScale_ = 1;
  private verticalScaleOption_: number | 'auto';
  private verticalScaleResolved_ = false;
  private terrain_: TerrainLayer | null = null;
  private userTerrain_: TerrainLayer | null;
  private defaultTerrain_: TerrainLayer | null = null;
  private terrainKey_: EventsKey | null = null;
  private frameIndex_ = 0;
  private animationFrame_: number | null = null;
  private renderNeeded_ = false;
  private moving_ = false;
  private layerKeys_: EventsKey[] = [];
  private viewKeys_: EventsKey[] = [];
  private pointerDown_: {x: number; y: number; time: number} | null = null;
  private dragging_ = false;
  private clickTimeout_: any = null;
  private moveTolerance_: number;
  private domListeners_: Array<[EventTarget, string, EventListener, any?]> = [];
  private moveEndTimer_: any = null;
  private mountedLayers_ = new Set<BaseLayer>();
  private loadingFlag_ = false;
  private lastFrameState_: FrameState | null = null;

  constructor(options: MapOptions = {}) {
    super();
    this.options_ = options;
    this.mode_ = options.mode ?? '3d';
    this.pixelRatio_ = options.pixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    this.moveTolerance_ = options.moveTolerance ?? 1;
    this.verticalScaleOption_ = options.verticalScale ?? 'auto';
    this.exaggeration_ = options.exaggeration ?? 1;
    this.userTerrain_ = options.terrain ?? null;
    this.haze_ = options.haze ? new Haze(options.haze) : null;
    this.scene_.background = new THREE.Color(options.background ?? 0xcfe3f5);
    this.scene_.add(this.sceneRoot_, this.lightRoot_, this.cutSections_.group);

    let layerGroup: LayerGroup;
    if (options.layers instanceof LayerGroup) {
      layerGroup = options.layers;
    } else {
      layerGroup = new LayerGroup({layers: options.layers as any});
    }
    this.set('layergroup', layerGroup, true);
    this.controls_ = options.controls instanceof Collection ? options.controls : new Collection(options.controls ?? (typeof document !== 'undefined' ? defaultControls().getArray() : []));
    this.interactions_ = options.interactions instanceof Collection ? options.interactions : new Collection(options.interactions ?? defaultInteractions().getArray());
    if (options.lights instanceof Collection) {
      this.lights_ = options.lights;
    } else if (Array.isArray(options.lights)) {
      this.lights_ = new Collection(options.lights);
    } else if (options.lights === false) {
      this.lights_ = new Collection();
    } else {
      this.lights_ = new Collection([new AmbientLight(), new DirectionalLight({azimuth: 225, elevation: 45})]);
    }

    this.addChangeListener('layergroup', () => this.handleLayerGroupChanged_());
    this.addChangeListener('view', () => this.handleViewChanged_());
    this.addChangeListener('size', () => this.handleSizeChanged_());
    this.addChangeListener('target', () => this.handleTargetChanged_());

    this.controls_.on('add', (e: any) => e.element.setMap(this));
    this.controls_.on('remove', (e: any) => e.element.setMap(null));
    this.interactions_.on('add', (e: any) => e.element.setMap(this));
    this.interactions_.on('remove', (e: any) => e.element.setMap(null));
    this.lights_.on('add', (e: any) => this.mountLight_(e.element));
    this.lights_.on('remove', (e: any) => this.unmountLight_(e.element));
    this.lights_.forEach((l) => this.mountLight_(l));
    this.interactions_.forEach((i) => i.setMap(this));

    if (options.view instanceof View) {
      this.setView(options.view);
    } else {
      this.setView(new View(options.view ?? {}));
    }
    this.handleLayerGroupChanged_();
    if (options.target) {
      this.setTarget(options.target);
    }
    this.controls_.forEach((c) => c.setMap(this));
  }

  // ---- Public API -----------------------------------------------------------------------------------------------------
  getLayerGroup(): LayerGroup {
    return this.get('layergroup');
  }
  setLayerGroup(group: LayerGroup): void {
    this.set('layergroup', group);
  }
  getLayers(): Collection<BaseLayer> {
    return this.getLayerGroup().getLayers();
  }
  addLayer(layer: BaseLayer): void {
    this.getLayerGroup().getLayers().push(layer);
  }
  removeLayer(layer: BaseLayer): BaseLayer | undefined {
    return this.getLayerGroup().getLayers().remove(layer);
  }
  getAllLayers(): BaseLayer[] {
    return this.getLayerGroup().getLayersArray();
  }
  getControls(): Collection<Control> {
    return this.controls_;
  }
  addControl(control: Control): void {
    this.controls_.push(control);
  }
  removeControl(control: Control): Control | undefined {
    return this.controls_.remove(control);
  }
  getInteractions(): Collection<Interaction> {
    return this.interactions_;
  }
  addInteraction(i: Interaction): void {
    this.interactions_.push(i);
  }
  removeInteraction(i: Interaction): Interaction | undefined {
    return this.interactions_.remove(i);
  }
  getView(): View {
    return this.get('view');
  }
  setView(view: View | ViewOptions): void {
    this.set('view', view instanceof View ? view : new View(view));
  }
  /** `'2d'` or `'3d'`, see `MapOptions#mode`. */
  getMode(): MapMode {
    return this.mode_;
  }
  getTarget(): HTMLElement | string | undefined {
    return this.get('target');
  }
  getTargetElement(): HTMLElement | null {
    const t = this.getTarget();
    if (t === undefined) return null;
    return typeof t === 'string' ? document.getElementById(t) : t;
  }
  setTarget(target: HTMLElement | string | undefined | null): void {
    this.set('target', target ?? undefined);
  }
  getViewport(): HTMLElement | null {
    return this.viewport_;
  }
  getOverlayContainer(): HTMLElement {
    return this.overlayContainer_!;
  }
  getOverlayContainerStopEvent(): HTMLElement {
    return this.overlayContainerStopEvent_!;
  }
  getSize(): Size | undefined {
    return this.get('size');
  }
  setSize(size: Size | undefined): void {
    this.set('size', size);
  }
  getPixelRatio(): number {
    return this.pixelRatio_;
  }

  /** Reads the target size from the DOM. */
  updateSize(): void {
    const target = this.getTargetElement();
    let size: Size | undefined;
    if (target) {
      const w = target.clientWidth;
      const h = target.clientHeight;
      if (w > 0 && h > 0) size = [w, h];
    }
    this.setSize(size);
  }

  /** Requests a new frame (coalesced). */
  render(): void {
    this.renderNeeded_ = true;
    if (this.animationFrame_ === null && this.renderer_) {
      this.animationFrame_ = requestAnimationFrame((t) => {
        this.animationFrame_ = null;
        this.renderFrame_(t);
      });
    }
  }

  /** Renders synchronously. */
  renderSync(): void {
    if (this.animationFrame_ !== null) {
      cancelAnimationFrame(this.animationFrame_);
      this.animationFrame_ = null;
    }
    this.renderFrame_(typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  getEventPixel(event: {clientX: number; clientY: number}): number[] {
    const rect = this.viewport_?.getBoundingClientRect() ?? {left: 0, top: 0};
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  getEventCoordinate(event: {clientX: number; clientY: number}): Coordinate {
    return this.getCoordinateFromPixel(this.getEventPixel(event))!;
  }

  /** Ground coordinate `[x, y]` below a pixel (on the terrain surface when loaded). */
  getCoordinateFromPixel(pixel: number[]): Coordinate | null {
    const p = this.getCoordinateFromPixel3D(pixel);
    return p ? [p[0], p[1]] : null;
  }

  /** `[x, y, height]` below a pixel: terrain intersection, else the plane at the view's centre elevation. */
  getCoordinateFromPixel3D(pixel: number[]): number[] | null {
    const view = this.getView();
    if (!view?.isDef()) return null;
    const terrain = this.getTerrain();
    if (terrain) {
      const {origin, direction} = view.getRayForPixel(pixel);
      const hit = terrain.intersectRay(origin, direction, this);
      if (hit) return hit;
    }
    const g = view.getGroundPointForPixel(pixel, view.getCenterElevation());
    return g ? [g[0], g[1], view.getCenterElevation()] : null;
  }

  /** Pixel of `[x, y]` (+ optional height; default: terrain elevation). `null` if behind the camera. */
  getPixelFromCoordinate(coordinate: Coordinate): number[] | null {
    const h = coordinate[2] ?? this.getElevation(coordinate) ?? this.getView().getCenterElevation();
    return this.getView().getPixelForPosition([coordinate[0], coordinate[1], h]);
  }

  // ---- 3D API ---------------------------------------------------------------------------------------------------------
  /** The renderer of the current target. It draws once it is initialized, see {@link whenRendererReady}. */
  getRenderer(): WebGPURenderer | null {
    return this.renderer_;
  }
  /** Resolves when the renderer is initialized; `null` without a target or if neither WebGPU nor WebGL 2 works. */
  whenRendererReady(): Promise<WebGPURenderer | null> {
    return this.rendererReady_;
  }
  /** `'webgpu'`, or `'webgl'` for the WebGL 2 fallback; `null` until the renderer is initialized. */
  getRendererBackend(): RendererBackend | null {
    const renderer = this.renderer_;
    if (!renderer?.initialized) return null;
    return (renderer.backend as {isWebGLBackend?: boolean}).isWebGLBackend ? 'webgl' : 'webgpu';
  }
  getScene(): THREE.Scene {
    return this.scene_;
  }
  /** Parent of all layer objects (use for custom 3D content, positioned via {@link toScene}). */
  getSceneRoot(): THREE.Group {
    return this.sceneRoot_;
  }
  getCamera(): THREE.PerspectiveCamera {
    return this.camera_;
  }

  // ---- cut box -------------------------------------------------------------------------------------------------------------
  /** The box cut out of the map's content, or `null`. */
  getCutBox(): CutBox | null {
    return this.get('cutbox') ?? null;
  }

  /**
   * Cuts a box out of everything below `getSceneRoot()` (terrain, 3D tiles, models, BIM, vectors) and draws the
   * cross-sections on its faces; `null` ends it. Emits `change:cutbox`.
   */
  setCutBox(box: CutBox | null): void {
    this.getCutBox()?.un('propertychange', this.cutListener_);
    box?.on('propertychange', this.cutListener_);
    this.set('cutbox', box);
    this.render();
  }

  /** The cross-sections of the cut box, for picking. */
  getCutSections(): CutSections {
    return this.cutSections_;
  }

  // ---- line of sight --------------------------------------------------------------------------------------------------
  /** The eye on the map and what it sees, or `null`. */
  getLineOfSight(): LineOfSight | null {
    return this.get('lineofsight') ?? null;
  }

  /**
   * Tints what the eye of a {@link LineOfSight} sees: of everything below `getSceneRoot()` (terrain with its 2D layers,
   * 3D tiles, models, BIM, vectors); `null` ends it. Emits `change:lineofsight`.
   */
  setLineOfSight(lineOfSight: LineOfSight | null): void {
    const previous = this.getLineOfSight();
    if (previous === lineOfSight) return;
    previous?.un('propertychange', this.lineOfSightListener_);
    lineOfSight?.on('propertychange', this.lineOfSightListener_);
    this.viewshed_?.dispose();
    this.viewshed_ = lineOfSight ? new Viewshed(this, lineOfSight) : null;
    this.set('lineofsight', lineOfSight);
    this.releasePostPass_();
    this.render();
  }

  getLights(): Collection<Light> {
    return this.lights_;
  }
  addLight(light: Light): void {
    this.lights_.push(light);
  }
  removeLight(light: Light): Light | undefined {
    return this.lights_.remove(light);
  }
  getHaze(): HazeOptions | null {
    return this.haze_?.getOptions() ?? null;
  }
  /** Distance dependent blur and fog; `null` renders everything sharp. */
  setHaze(haze: HazeOptions | null): void {
    if (!haze) {
      this.haze_ = null;
      this.releasePostPass_();
    } else if (this.haze_) {
      this.haze_.setOptions(haze);
    } else {
      this.haze_ = new Haze(haze);
    }
    this.render();
  }
  /** Without haze and line of sight the scene is drawn to the canvas directly. */
  private releasePostPass_(): void {
    if (!this.haze_ && !this.viewshed_) this.postPass_.dispose();
  }
  getOrigin(): Coordinate {
    return this.origin_ ?? this.getView()?.getCenter() ?? [0, 0];
  }
  getUnitScale(): number {
    return this.unitScale_;
  }
  getVerticalScale(): number {
    return this.getView().getVerticalScale();
  }
  setVerticalScale(scale: number | 'auto'): void {
    this.verticalScaleOption_ = scale;
    this.verticalScaleResolved_ = false;
    this.render();
  }

  /** The active terrain (the first `TerrainLayer` in the layer tree, else a flat default). */
  getTerrain(): TerrainLayer | null {
    return this.terrain_;
  }
  setTerrain(terrain: TerrainLayer | null): void {
    this.userTerrain_ = terrain;
    this.updateTerrain_();
    this.render();
  }

  /** Terrain elevation (m) at `[x, y]` in the view projection; `undefined` when not loaded. */
  getElevation(coordinate: Coordinate): number | undefined {
    return this.terrain_?.getElevationAt(coordinate);
  }

  /** Converts `[x, y, height]` (view projection, metres) to scene coordinates. */
  toScene(coordinate: number[], out = new THREE.Vector3()): THREE.Vector3 {
    const o = this.getOrigin();
    const us = this.unitScale_;
    const vs = this.getVerticalScale();
    return out.set((coordinate[0] - o[0]) * us, (coordinate[2] ?? 0) * vs * us, -(coordinate[1] - o[1]) * us);
  }

  /** Inverse of {@link toScene}. */
  fromScene(v: THREE.Vector3): number[] {
    const o = this.getOrigin();
    const us = this.unitScale_;
    return [v.x / us + o[0], -v.z / us + o[1], v.y / (this.getVerticalScale() * us)];
  }

  getLastFrameState(): FrameState | null {
    return this.lastFrameState_;
  }

  // ---- layers / lights --------------------------------------------------------------------------------------------------
  private handleLayerGroupChanged_(): void {
    this.layerKeys_.forEach(unByKey as any);
    this.layerKeys_ = [];
    const group = this.getLayerGroup();
    group.setMap(this);
    this.layerKeys_.push(group.on('change', () => this.syncLayers_()) as EventsKey);
    this.syncLayers_();
  }

  private syncLayers_(): void {
    const layers = new Set(this.getAllLayers());
    for (const l of [...this.mountedLayers_]) {
      if (!layers.has(l)) {
        this.mountedLayers_.delete(l);
        if (this.isInScene_(l)) l.detachFromScene(this);
        l.setMap(null);
      }
    }
    for (const l of layers) {
      if (!this.mountedLayers_.has(l)) {
        this.mountedLayers_.add(l);
        l.setMap(this);
        if (this.isInScene_(l)) l.attachToScene(this);
      }
    }
    this.updateTerrain_();
    this.render();
  }

  /** Whether a layer puts objects of its own into the scene; a 2D map has no use for terrain layers. */
  private isInScene_(layer: BaseLayer): layer is Layer {
    return layer instanceof Layer && layer.isSceneLayer() && !(this.mode_ === '2d' && layer instanceof TerrainLayer);
  }

  private updateTerrain_(): void {
    const flat = this.mode_ === '2d';
    let terrain: TerrainLayer | null = flat ? null : this.userTerrain_;
    if (!terrain && !flat) {
      const terrains = this.getAllLayers().filter((l): l is TerrainLayer => l instanceof TerrainLayer);
      terrain = terrains.find((l) => l.getVisible()) ?? terrains[0] ?? null;
    }
    if (!terrain) {
      this.defaultTerrain_ ??= flat ? flatGround() : new TerrainLayer({source: new DTMFlat()});
      terrain = this.defaultTerrain_;
    }
    if (terrain !== this.terrain_) {
      const old = this.terrain_;
      if (old && !this.mountedLayers_.has(old)) old.detachFromScene(this);
      this.terrain_ = terrain;
      if (!this.mountedLayers_.has(terrain)) {
        terrain.setMap(this);
        terrain.attachToScene(this);
      }
      if (this.terrainKey_) unByKey(this.terrainKey_);
      this.terrainKey_ = terrain.on('change', () => this.render()) as EventsKey;
    }
  }

  private mountLight_(light: Light): void {
    light.getSceneObjects().forEach((o) => this.lightRoot_.add(o));
    light.on('change', () => this.render());
    this.render();
  }
  private unmountLight_(light: Light): void {
    light.getSceneObjects().forEach((o) => this.lightRoot_.remove(o));
    this.render();
  }

  // ---- view / size / target -----------------------------------------------------------------------------------------------
  private handleViewChanged_(): void {
    this.viewKeys_.forEach(unByKey as any);
    this.viewKeys_ = [];
    const view = this.getView();
    if (view) {
      if (this.mode_ === '2d') view.setTopDown(true);
      this.verticalScaleResolved_ = false;
      const size = this.getSize();
      if (size) view.setViewportSize(size);
      this.viewKeys_.push(view.on('change', () => this.render()) as EventsKey);
      // setters such as setCenter() or setTilt() only emit property changes
      this.viewKeys_.push(view.on('propertychange', () => this.render()) as EventsKey);
      this.updateUnitScale_();
    }
    this.render();
  }

  private updateUnitScale_(): void {
    const proj = this.getView()?.getProjection();
    const units = proj?.getUnits();
    this.unitScale_ = units === 'degrees' || units === 'radians' ? (proj!.getMetersPerUnit() ?? METERS_PER_UNIT.degrees) : (proj?.getMetersPerUnit() ?? 1);
  }

  private handleSizeChanged_(): void {
    const size = this.getSize();
    if (size) {
      this.getView()?.setViewportSize(size);
      this.renderer_?.setPixelRatio(this.pixelRatio_);
      this.renderer_?.setSize(size[0], size[1], false);
      this.camera_.aspect = size[0] / size[1];
      this.camera_.updateProjectionMatrix();
    }
    this.render();
  }

  private handleTargetChanged_(): void {
    this.disposeDom_();
    const target = this.getTargetElement();
    if (!target) {
      return;
    }
    injectStyles();
    const viewport = document.createElement('div');
    viewport.className = 'spv-viewport spv-unselectable';
    viewport.style.position = 'relative';
    viewport.style.width = '100%';
    viewport.style.height = '100%';
    const canvas = document.createElement('canvas');
    canvas.className = 'spv-canvas';
    viewport.appendChild(canvas);
    this.overlayContainer_ = document.createElement('div');
    this.overlayContainer_.className = 'spv-overlaycontainer';
    this.overlayContainerStopEvent_ = document.createElement('div');
    this.overlayContainerStopEvent_.className = 'spv-overlaycontainer-stopevent';
    viewport.append(this.overlayContainer_, this.overlayContainerStopEvent_);
    target.appendChild(viewport);
    this.viewport_ = viewport;
    this.canvas_ = canvas;

    // WebGPU where the browser supports it, else the WebGL 2 backend of the same renderer
    this.renderer_ = new WebGPURenderer({
      canvas,
      antialias: this.options_.antialias ?? true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
      ...this.options_.rendererOptions,
    });
    this.renderer_.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer_.shadowMap.enabled = !!this.options_.shadows;
    this.renderer_.setPixelRatio(this.pixelRatio_);
    this.rendererReady_ = this.initRenderer_(this.renderer_);

    this.resizeObserver_ = new ResizeObserver(() => this.updateSize());
    this.resizeObserver_.observe(target);
    this.updateSize();

    this.attachDom_();
    this.controls_.forEach((c) => {
      c.setMap(null);
      c.setMap(this);
    });
    for (const l of this.mountedLayers_) {
      if (this.isInScene_(l)) {
        l.detachFromScene(this);
        l.attachToScene(this);
      }
    }
    this.terrain_?.detachFromScene(this);
    this.terrain_?.attachToScene(this);
    this.render();
  }

  /** WebGPU needs an asynchronous start: frames requested before are drawn when it is done. */
  private async initRenderer_(renderer: WebGPURenderer): Promise<WebGPURenderer | null> {
    try {
      await renderer.init();
    } catch (err) {
      console.error('[spv] the renderer could not be initialized: neither WebGPU nor WebGL 2 is available', err);
      return null;
    }
    // the target may have changed meanwhile
    if (this.renderer_ !== renderer) return null;
    this.render();
    return renderer;
  }

  private disposeDom_(): void {
    for (const [t, type, fn, opt] of this.domListeners_) t.removeEventListener(type, fn, opt);
    this.domListeners_ = [];
    this.resizeObserver_?.disconnect();
    this.resizeObserver_ = null;
    if (this.animationFrame_ !== null) {
      cancelAnimationFrame(this.animationFrame_);
      this.animationFrame_ = null;
    }
    this.postPass_.dispose();
    this.viewshed_?.dispose();
    this.cutSections_.dispose();
    if (this.renderer_) {
      void this.renderer_.dispose();
      this.renderer_ = null;
      this.rendererReady_ = Promise.resolve(null);
    }
    this.viewport_?.remove();
    this.viewport_ = null;
  }

  // ---- DOM events ---------------------------------------------------------------------------------------------------------
  private listen_(target: EventTarget, type: string, fn: (e: any) => void, opt?: any): void {
    target.addEventListener(type, fn, opt);
    this.domListeners_.push([target, type, fn, opt]);
  }

  private attachDom_(): void {
    const vp = this.viewport_!;
    // as in OpenLayers: what happens on controls and panels in this container does not reach the map. The map would
    // capture the pointer, so that no click arrives at them, and take the wheel away from scrollable panels
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'dblclick']) {
      this.listen_(this.overlayContainerStopEvent_!, type, (e: Event) => e.stopPropagation());
    }
    this.listen_(vp, 'pointerdown',(e: PointerEvent) => this.handlePointerDown_(e));
    this.listen_(vp, 'pointermove', (e: PointerEvent) => this.handlePointerMove_(e));
    this.listen_(vp, 'pointerup', (e: PointerEvent) => this.handlePointerUp_(e));
    this.listen_(vp, 'pointercancel', (e: PointerEvent) => this.handlePointerUp_(e, true));
    this.listen_(vp, 'wheel', (e: WheelEvent) => this.handleEvent_(new MapBrowserEvent('wheel', this, e)), {passive: false});
    this.listen_(vp, 'dblclick', (e: MouseEvent) => {
      clearTimeout(this.clickTimeout_);
      this.clickTimeout_ = null;
      this.handleEvent_(new MapBrowserEvent('dblclick', this, e));
    });
    this.listen_(vp, 'contextmenu', (e: MouseEvent) => e.preventDefault());
    const kt = this.options_.keyboardEventTarget;
    this.keyboardTarget_ = typeof kt === 'string' ? document.getElementById(kt) : (kt ?? this.getTargetElement());
    if (this.keyboardTarget_ === this.getTargetElement()) {
      vp.tabIndex = 0;
      this.canvas_!.style.outline = 'none';
      vp.style.outline = 'none';
    }
    this.listen_(this.keyboardTarget_, 'keydown', (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
      this.handleEvent_(new MapBrowserEvent('keydown', this, e));
    });
    this.listen_(this.keyboardTarget_, 'keypress', (e: KeyboardEvent) => this.handleEvent_(new MapBrowserEvent('keypress', this, e)));
  }

  private handlePointerDown_(e: PointerEvent): void {
    this.viewport_?.focus?.({preventScroll: true});
    try {
      this.viewport_?.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this.pointerDown_ = {x: e.clientX, y: e.clientY, time: Date.now()};
    this.dragging_ = false;
    this.handleEvent_(new MapBrowserEvent('pointerdown', this, e));
  }

  private handlePointerMove_(e: PointerEvent): void {
    if (this.pointerDown_ && !this.dragging_) {
      const dx = e.clientX - this.pointerDown_.x;
      const dy = e.clientY - this.pointerDown_.y;
      if (dx * dx + dy * dy > this.moveTolerance_ * this.moveTolerance_ + 2) {
        this.dragging_ = true;
      }
    }
    const type = this.pointerDown_ && this.dragging_ ? 'pointerdrag' : 'pointermove';
    this.handleEvent_(new MapBrowserEvent(type, this, e, this.dragging_));
  }

  private handlePointerUp_(e: PointerEvent, cancelled = false): void {
    const wasDragging = this.dragging_;
    const down = this.pointerDown_;
    try {
      this.viewport_?.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this.handleEvent_(new MapBrowserEvent(cancelled ? 'pointercancel' : 'pointerup', this, e, wasDragging));
    if (!cancelled && down && !wasDragging && e.button === 0) {
      this.handleEvent_(new MapBrowserEvent('click', this, e));
      clearTimeout(this.clickTimeout_);
      const ev = e;
      this.clickTimeout_ = setTimeout(() => {
        this.clickTimeout_ = null;
        this.handleEvent_(new MapBrowserEvent('singleclick', this, ev));
      }, 250);
    }
    this.pointerDown_ = null;
    this.dragging_ = false;
  }

  private handleEvent_(e: MapBrowserEvent<any>): void {
    if (!this.getView()?.isDef()) return;
    if (this.dispatchEvent(e) === false) return;
    const arr = this.interactions_.getArray().slice();
    for (let i = arr.length - 1; i >= 0; i--) {
      const interaction = arr[i];
      if (interaction.getMap() !== this || !interaction.getActive()) continue;
      if (interaction.handleEvent(e) === false || e.propagationStopped) break;
    }
  }

  // ---- render loop ---------------------------------------------------------------------------------------------------------
  private resolveVerticalScale_(view: View): void {
    if (this.verticalScaleResolved_) return;
    const opt = this.verticalScaleOption_;
    view.setVerticalScale((opt === 'auto' ? view.getUnitsPerMeterAtCenter() : opt) * this.exaggeration_);
    this.verticalScaleResolved_ = true;
  }

  private exaggeration_ = 1;
  getExaggeration(): number {
    return this.exaggeration_;
  }
  setExaggeration(factor: number): void {
    this.exaggeration_ = factor;
    this.verticalScaleResolved_ = false;
    this.render();
  }

  private renderFrame_(time: number): void {
    this.renderNeeded_ = false;
    const view = this.getView();
    const renderer = this.renderer_;
    const size = this.getSize();
    if (!view || !renderer?.initialized || !size || !view.isDef()) {
      return;
    }
    const animating = view.updateAnimations(time);
    this.resolveVerticalScale_(view);
    this.updateTerrain_();
    this.followTerrainElevation_(view);

    // floating origin
    const center = view.getCenter()!;
    const res = view.getResolution()!;
    if (!this.origin_) {
      this.origin_ = center.slice();
    } else {
      const d = Math.hypot(center[0] - this.origin_[0], center[1] - this.origin_[1]);
      if (d > REBASE_FACTOR * res && d > 1000 / this.unitScale_) {
        this.origin_ = center.slice();
        this.dispatchEvent('originchange');
        this.updateAnchors_();
      }
    }

    const cam = view.getCameraState();
    const us = this.unitScale_;
    const o = this.origin_;
    const camera = this.camera_;
    const px = (cam.position[0] - o[0]) * us;
    const py = cam.position[2] * us;
    const pz = -(cam.position[1] - o[1]) * us;
    camera.position.set(px, py, pz);
    const r = new THREE.Vector3(cam.right[0], cam.right[2], -cam.right[1]);
    const u = new THREE.Vector3(cam.up[0], cam.up[2], -cam.up[1]);
    const back = new THREE.Vector3(-cam.forward[0], -cam.forward[2], cam.forward[1]);
    camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, u, back));
    camera.fov = (cam.fov * 180) / Math.PI;
    camera.aspect = size[0] / size[1];
    const dist = cam.distance * us;
    camera.near = Math.max(dist * 0.002, 0.05);
    camera.far = dist * 400 + 1000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    this.projScreen_.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum_.setFromProjectionMatrix(this.projScreen_);

    const frameState: FrameState = {
      time,
      index: ++this.frameIndex_,
      map: this,
      viewState: view.getState(),
      size,
      pixelRatio: this.pixelRatio_,
      camera,
      scene: this.scene_,
      frustum: this.frustum_,
      origin: o,
      verticalScale: view.getVerticalScale(),
      unitScale: us,
      extent: view.calculateExtent(size),
      sseFactor: 2 * Math.tan(cam.fov / 2),
      requestRender: () => this.render(),
      eye: this.viewshed_?.place(),
    };
    this.lastFrameState_ = frameState;

    this.lights_.forEach((l) => l.update(frameState));
    this.dispatchEvent(new MapEvent('precompose', this, frameState));
    // before anything is loaded or drawn: what depends on the zoom of the view (clusters, heat maps) is updated
    for (const layer of this.mountedLayers_) {
      if (layer instanceof Layer && layer.getVisible()) layer.prepareFrame(frameState.viewState);
    }
    let loading = false;
    for (const layer of this.mountedLayers_) {
      if (!this.isInScene_(layer)) continue;
      if (layer instanceof TerrainLayer) this.renderTerrain_(layer, frameState);
      else if (layer.getVisible()) layer.renderScene(frameState);
    }
    if (this.terrain_ && !this.mountedLayers_.has(this.terrain_)) {
      this.renderTerrain_(this.terrain_, frameState);
    }
    this.terrain_?.updateExcavations(this);
    // after all objects are placed
    this.cutSections_.update(this, this.getCutBox());
    this.viewshed_?.update(renderer);
    // seen from the top, everything is about equally far away: nothing for haze to tell apart
    const haze = this.mode_ === '2d' ? null : this.haze_;
    if (haze || this.viewshed_) {
      this.postPass_.render(renderer, this.scene_, camera, haze, this.viewshed_, {
        sceneUnitsPerMeter: view.getUnitsPerMeterAtCenter() * us,
        viewDistance: dist,
        pixelRatio: this.pixelRatio_,
        background: this.scene_.background as THREE.Color,
      });
    } else {
      renderer.render(this.scene_, camera);
    }
    this.dispatchEvent(new MapEvent('postrender', this, frameState));

    if (this.terrain_?.isLoading()) loading = true;
    for (const layer of this.mountedLayers_) {
      if ((layer as any).isLoading?.() && layer !== this.terrain_) loading = true;
    }
    if (loading !== this.loadingFlag_) {
      this.loadingFlag_ = loading;
      this.dispatchEvent(new MapEvent(loading ? 'loadstart' : 'loadend', this, frameState));
      if (!loading) this.dispatchEvent(new MapEvent('rendercomplete', this, frameState));
    }

    const moving = animating || view.getInteracting() || view.getAnimating();
    const viewKey = `${center[0]},${center[1]},${res},${view.getRotation()},${view.getTilt()}`;
    if (viewKey !== this.lastViewKey_ || moving) {
      this.lastViewKey_ = viewKey;
      if (!this.moving_) {
        this.moving_ = true;
        this.dispatchEvent(new MapEvent('movestart', this, frameState));
      }
      clearTimeout(this.moveEndTimer_);
      const endMove = () => {
        if (view.getInteracting() || view.getAnimating()) {
          this.moveEndTimer_ = setTimeout(endMove, 100);
          return;
        }
        this.moving_ = false;
        this.dispatchEvent(new MapEvent('moveend', this, this.lastFrameState_));
      };
      this.moveEndTimer_ = setTimeout(endMove, 100);
    }
    if (animating || this.renderNeeded_ || loading || this.elevationFollowing_) {
      this.render();
    }
  }

  /** The map's terrain is drawn also while hidden, as flat ground at 0 m: the 2D layers need something to lie on. */
  private renderTerrain_(terrain: TerrainLayer, frameState: FrameState): void {
    terrain.setFlat(terrain === this.terrain_ && !terrain.getVisible());
    if (terrain.getVisible() || terrain.isFlat()) terrain.renderScene(frameState);
  }

  private lastViewKey_ = '';

  private elevationFollowing_ = false;

  /** Keeps the orbit target on the terrain surface (smoothed). */
  private followTerrainElevation_(view: View): void {
    this.elevationFollowing_ = false;
    if (this.mode_ === '2d') {
      // the ground is at 0 m, also for a view which was on a mountain before
      if (view.getCenterElevation() !== 0) view.set('centerElevation', 0, true);
      return;
    }
    if (!view.getAutoElevation() || view.getAnimating() || !this.terrain_) return;
    // Down to the flat ground of a hidden terrain only if everything lies on the ground: data with heights of its own
    // (3D tiles, models, absolute vectors) stays where it is, and would drop out of the view.
    if (this.terrain_.isFlat() && this.hasOwnHeights_()) return;
    const target = this.terrain_.getElevationAt(view.getCenter()!);
    if (target === undefined) return;
    const cur = view.getCenterElevation();
    const diff = target - cur;
    if (Math.abs(diff) < 0.01) {
      if (diff !== 0) view.set('centerElevation', target, true);
      return;
    }
    view.set('centerElevation', Math.abs(diff) < 0.5 ? target : cur + diff * 0.25, true);
    this.elevationFollowing_ = true;
  }

  /** Whether a visible 3D layer is placed by heights of its own rather than on the terrain. */
  private hasOwnHeights_(): boolean {
    return [...this.mountedLayers_].some((l) => this.isInScene_(l) && !(l instanceof TerrainLayer) && l.getVisible() && !l.followsTerrain());
  }

  /** Re-positions objects tagged with `userData.anchor = [x, y, height]` after a rebase of the floating origin. */
  private updateAnchors_(): void {
    const v = new THREE.Vector3();
    this.sceneRoot_.traverse((obj) => {
      const a = obj.userData.anchor as number[] | undefined;
      if (a) {
        obj.position.copy(this.toScene(a, v));
        obj.updateMatrix();
      }
    });
  }

  override dispose(): void {
    this.disposeDom_();
    this.setTarget(undefined);
    this.controls_.forEach((c) => c.setMap(null));
    super.dispose();
  }

  protected override disposeInternal(): void {
    this.disposeDom_();
    for (const l of this.mountedLayers_) {
      if (this.isInScene_(l)) l.detachFromScene(this);
    }
    this.mountedLayers_.clear();
    super.disposeInternal();
  }
}

export type {Extent};
