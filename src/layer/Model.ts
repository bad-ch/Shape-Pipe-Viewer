import * as THREE from 'three';
import Layer, {type Options as LayerOptions} from './Layer';
import type TerrainLayer from './Terrain';
import type SpvMap from '../Map';
import type {FrameState} from '../render/FrameState';
import Excavation, {type ExcavationMode} from '../terrain/Excavation';
import {getUnitsPerMeter} from '../proj';

export type Options = LayerOptions & {
  /** Any three.js object, modelled in metres with Y up and -Z pointing north (the glTF convention). */
  model?: THREE.Object3D;
  /** `[x, y, height]` of the model origin: view projection, height above sea level in metres. */
  position: number[];
  /** Radians clockwise from north (default 0). */
  heading?: number;
  /** Uniform scale of the model (default 1). */
  scale?: number;
  /**
   * How the model pushes the terrain away: `'pit'` (default, everything above the model is removed, e.g. a swimming
   * pool), `'tunnel'` (only the ground inside the model, e.g. tunnels and pipes) or `false` (the terrain is not changed).
   */
  excavate?: ExcavationMode | false;
  /** Pit mode: earth walls from the model up to the ground (default true). */
  walls?: boolean;
  wallColor?: THREE.ColorRepresentation;
  /** Precision of the hole: nodes per side of its grid (default 512). */
  excavationResolution?: number;
};

/**
 * A single 3D model in the map (3D specific), which can push the terrain away where it reaches into the ground.
 * Move it with {@link setPosition} or the `TranslateModel` interaction.
 */
export default class ModelLayer extends Layer {
  private root_ = new THREE.Group();
  private turn_ = new THREE.Group();
  private model_: THREE.Object3D | null = null;
  private excavation_: Excavation;
  private terrain_: TerrainLayer | null = null;

  constructor(options: Options) {
    super(options);
    this.root_.name = 'model';
    this.root_.add(this.turn_);
    this.excavation_ = new Excavation({
      object: this.turn_,
      mode: options.excavate || 'pit',
      walls: options.walls,
      wallColor: options.wallColor,
      resolution: options.excavationResolution,
    });
    this.set('excavate', options.excavate ?? 'pit', true);
    this.set('position', options.position.slice(), true);
    this.set('heading', options.heading ?? 0, true);
    this.set('scale', options.scale ?? 1, true);
    this.addChangeListener('visible', () => {
      this.root_.visible = this.getVisible();
      this.map_?.render();
    });
    if (options.model) this.setModel(options.model);
  }

  override isSceneLayer(): boolean {
    return true;
  }

  getModel(): THREE.Object3D | null {
    return this.model_;
  }

  setModel(model: THREE.Object3D | null): void {
    this.model_?.removeFromParent();
    this.model_ = model;
    if (model) this.turn_.add(model);
    this.update();
  }

  /** The object in the scene that carries the model. */
  getObject(): THREE.Object3D {
    return this.root_;
  }

  getPosition(): number[] {
    return (this.get('position') as number[]).slice();
  }

  setPosition(position: number[]): void {
    this.set('position', position.slice());
    this.place_();
    this.map_?.render();
  }

  getHeading(): number {
    return this.get('heading');
  }

  setHeading(heading: number): void {
    this.set('heading', heading);
    this.place_();
    this.map_?.render();
  }

  getScale(): number {
    return this.get('scale');
  }

  setScale(scale: number): void {
    this.set('scale', scale);
    this.place_();
    this.map_?.render();
  }

  getExcavate(): ExcavationMode | false {
    return this.get('excavate');
  }

  /** Switches how (or if) the terrain is pushed away. */
  setExcavate(mode: ExcavationMode | false): void {
    this.set('excavate', mode);
    if (mode) this.excavation_.setMode(mode);
    this.register_();
    this.map_?.render();
  }

  getExcavation(): Excavation {
    return this.excavation_;
  }

  /** Call after the geometry of the model or the transformation of one of its parts changed. */
  update(): void {
    this.excavation_.update();
    this.map_?.render();
  }

  override attachToScene(map: SpvMap): void {
    this.map_ = map;
    this.root_.visible = this.getVisible();
    map.getSceneRoot().add(this.root_);
    this.place_();
    this.register_();
  }

  override detachFromScene(_map: SpvMap): void {
    this.terrain_?.removeExcavation(this.excavation_);
    this.terrain_ = null;
    this.root_.removeFromParent();
  }

  override renderScene(_frameState: FrameState): void {
    this.place_();
    this.register_();
  }

  /** Scene transformation from position, heading and scale (depends on the floating origin and vertical scale). */
  private place_(): void {
    const map = this.map_;
    if (!map) return;
    const view = map.getView();
    if (!view.isDef()) return;
    const position = this.getPosition();
    const unitScale = map.getUnitScale();
    const horizontal = getUnitsPerMeter(view.getProjection(), position) * unitScale * this.getScale();
    map.toScene(position, this.root_.position);
    this.root_.scale.set(horizontal, map.getVerticalScale() * unitScale * this.getScale(), horizontal);
    this.turn_.rotation.y = -this.getHeading();
    this.root_.updateMatrixWorld(true);
  }

  /** Keeps the excavation on the active terrain of the map. */
  private register_(): void {
    const terrain = this.map_ && this.getExcavate() ? this.map_.getTerrain() : null;
    if (terrain === this.terrain_) return;
    this.terrain_?.removeExcavation(this.excavation_);
    terrain?.addExcavation(this.excavation_);
    this.terrain_ = terrain;
  }
}
