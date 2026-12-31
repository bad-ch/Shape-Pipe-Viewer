import * as THREE from 'three';
import Feature from '../Feature';
import type Geometry from '../geom/Geometry';
import type SpvMap from '../Map';
import {isPointSprites} from '../render/pointSprites';
import VectorSource from '../source/Vector';
import CircleStyle from '../style/Circle';
import Fill from '../style/Fill';
import Stroke from '../style/Stroke';
import Style, {type StyleLike} from '../style/Style';
import Vector3DLayer, {type AltitudeMode, type Options} from './Vector3D';

const RENDER_ORDER = 1000;

/** How much of the style is left of what lies behind the terrain. */
const HIDDEN_OPACITY = 0.4;

/**
 * What a sketch layer draws: everything on top (`'top'`), or — to tell them apart — only what can be seen
 * (`'visible'`) or only what the terrain or other objects hide (`'hidden'`, faded).
 */
export type SketchPass = 'top' | 'visible' | 'hidden';

/**
 * The three.js layer behind the editing interactions. Like the overlay layers of OpenLayers it is not part of
 * `map.getLayers()`: it is shown with `setMap`. It is drawn on top of everything (not hidden by the terrain, not cut by
 * a cut box) and changes without repainting the textures of the draped layers.
 */
export default class SketchLayer extends Vector3DLayer {
  private precompose_ = (e: any) => this.renderScene(e.frameState);
  private originChange_ = () => this.invalidate_();
  private order_ = 0;
  private pass_: SketchPass;

  constructor(options: Options & {pass?: SketchPass} = {}) {
    super(options);
    this.pass_ = options.pass ?? 'top';
  }

  override setMap(map: SpvMap | null): void {
    const previous = this.map_;
    if (previous === map) return;
    if (previous) {
      previous.un('precompose', this.precompose_);
      previous.un('originchange', this.originChange_);
      this.detachFromScene(previous);
      previous.render();
    }
    super.setMap(map);
    if (map) {
      this.attachToScene(map);
      map.on('precompose', this.precompose_);
      map.on('originchange', this.originChange_);
      map.render();
    }
  }

  protected override getSceneParent_(map: SpvMap): THREE.Object3D {
    // not below the scene root: that is what a cut box clips and a line of sight tints
    return map.getScene();
  }

  protected override getFaceEdgeLength_(): number {
    return 40;
  }

  protected override decorate_(object: THREE.Object3D): void {
    const material = (object as THREE.Mesh).material as THREE.Material;
    const symbol = isPointSprites(object);
    // vertices are handles: they are never hidden, so one pass draws them
    if (symbol && this.pass_ === 'hidden') object.visible = false;
    material.depthTest = this.pass_ !== 'top' && !symbol;
    material.depthFunc = this.pass_ === 'hidden' ? THREE.GreaterDepth : THREE.LessEqualDepth;
    material.depthWrite = false;
    material.transparent = true;
    if (this.pass_ === 'hidden') material.opacity *= HIDDEN_OPACITY;
    // in the order they are built: surfaces, lines (in style order), points; handles above the hidden parts
    object.renderOrder = RENDER_ORDER + (symbol ? 500 : 0) + (this.order_++ % 500);
  }
}

/** White-edged blue lines and points, a light fill. */
export function createEditingStyle(): Style[] {
  const white = 'rgba(255,255,255,1)';
  const blue = 'rgba(0,153,255,1)';
  return [
    new Style({
      fill: new Fill({color: 'rgba(255,255,255,0.35)'}),
      stroke: new Stroke({color: white, width: 6}),
      image: new CircleStyle({radius: 6, fill: new Fill({color: blue}), stroke: new Stroke({color: white, width: 2})}),
    }),
    new Style({stroke: new Stroke({color: blue, width: 3})}),
  ];
}

export type SketchItem = {
  geometry: Geometry;
  /** How the heights of the geometry are read, see `Vector3DLayer` (default `'clampToGround'`). */
  altitudeMode?: AltitudeMode;
  heightOffset?: number;
  /** Properties for style functions. */
  properties?: Record<string, any>;
};

/**
 * What an interaction shows on the map. Features on the ground are drawn on top of everything; features at their own
 * height in two passes, so that the parts which are underground (or behind a mountain) show faded.
 */
export class SketchOverlay {
  /** One or two layers for each way of reading heights. */
  private layers_ = new Map<string, SketchLayer[]>();
  private map_: SpvMap | null = null;
  private style_: StyleLike | null;

  constructor(style?: StyleLike | null) {
    this.style_ = style === undefined ? createEditingStyle() : style;
  }

  setMap(map: SpvMap | null): void {
    this.map_ = map;
    for (const layers of this.layers_.values()) for (const layer of layers) layer.setMap(map);
  }

  /** Replaces what is shown. */
  show(items: SketchItem[]): void {
    const grouped = new Map<string, Feature[]>();
    for (const {geometry, altitudeMode = 'clampToGround', heightOffset = 0, properties} of items) {
      const key = `${altitudeMode}|${heightOffset}`;
      if (!this.layers_.has(key)) {
        const source = new VectorSource();
        const passes: SketchPass[] = altitudeMode === 'clampToGround' ? ['top'] : ['hidden', 'visible'];
        const layers = passes.map((pass) => new SketchLayer({source, altitudeMode, heightOffset, pass, style: this.style_, maxSegmentLength: 10}));
        this.layers_.set(key, layers);
        for (const layer of layers) layer.setMap(this.map_);
      }
      let features = grouped.get(key);
      if (!features) grouped.set(key, (features = []));
      features.push(new Feature({...properties, geometry}));
    }
    for (const [key, layers] of this.layers_) {
      // shared by the passes
      const source = layers[0].getSource()!;
      const features = grouped.get(key);
      if (!source.isEmpty()) source.clear();
      if (features) source.addFeatures(features);
    }
  }

  clear(): void {
    this.show([]);
  }

  /** The geometries shown at the moment. */
  getGeometries(): Geometry[] {
    return [...this.layers_.values()].flatMap(([layer]) => layer.getSource()!.getFeatures().map((f) => f.getGeometry()!));
  }
}
