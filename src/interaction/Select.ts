import Collection, {CollectionEvent} from '../Collection';
import BaseEvent from '../events/Event';
import {never, shiftKeyOnly, singleClick, type Condition} from '../events/condition';
import type Feature from '../Feature';
import {SketchOverlay, type SketchItem} from '../layer/Sketch';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import type VectorSource from '../source/Vector';
import {getFeatureStyles} from '../render/canvasVector';
import FontIcon from '../style/FontIcon';
import type Style from '../style/Style';
import type {StyleLike} from '../style/Style';
import {inRings, isEdited, layerOf, nearestOnSegment, partsOf, pixelDistance, surfaceOf, toPixelOn, vectorLayers, type VectorLayerLike} from './editing';
import Interaction from './Interaction';

export type SelectOptions = {
  /** Which events select (default: single click; `pointerMove` for hover effects). */
  condition?: Condition;
  addCondition?: Condition;
  removeCondition?: Condition;
  /** Adds or removes a feature from the selection (default: Shift). */
  toggleCondition?: Condition;
  /** Layers to select from (default: all vector layers, draped and 3D). */
  layers?: VectorLayerLike[] | ((layer: VectorLayerLike) => boolean);
  filter?: (feature: Feature, layer: VectorLayerLike) => boolean;
  /** Select everything under the pointer instead of the topmost feature. */
  multi?: boolean;
  /** Collection which holds the selection. */
  features?: Collection<Feature>;
  /** Highlight of the selected features; `null` draws none. */
  style?: StyleLike | null;
  /** Additional tolerance in px (default 0). */
  hitTolerance?: number;
};

export class SelectEvent extends BaseEvent {
  constructor(readonly selected: Feature[], readonly deselected: Feature[], readonly mapBrowserEvent: MapBrowserEvent<any>) {
    super('select');
  }
}

/**
 * `spv/interaction/Select` for draped and 3D vector layers. The highlight is three.js geometry on top of the features,
 * which keep their own style.
 */
export default class Select extends Interaction {
  private condition_: Condition;
  private add_: Condition;
  private remove_: Condition;
  private toggle_: Condition;
  private layers_: SelectOptions['layers'];
  private filter_: NonNullable<SelectOptions['filter']>;
  private multi_: boolean;
  private features_: Collection<Feature>;
  private tolerance_: number;
  private overlay_: SketchOverlay;
  private watched_ = new Map<Feature, () => void>();
  private update_ = () => this.show_();
  private collectionListener_ = (e: CollectionEvent<Feature>) => {
    if (e.type === 'add') this.watch_(e.element);
    else this.unwatch_(e.element);
    this.show_();
  };
  private sources_ = new Map<VectorSource, (e: any) => void>();

  constructor(options: SelectOptions = {}) {
    super();
    this.condition_ = options.condition ?? singleClick;
    this.add_ = options.addCondition ?? never;
    this.remove_ = options.removeCondition ?? never;
    this.toggle_ = options.toggleCondition ?? shiftKeyOnly;
    this.layers_ = options.layers;
    this.filter_ = options.filter ?? (() => true);
    this.multi_ = !!options.multi;
    this.features_ = options.features ?? new Collection<Feature>();
    this.tolerance_ = options.hitTolerance ?? 0;
    this.overlay_ = new SketchOverlay(options.style);
    this.addChangeListener('active', () => this.show_());
  }

  override setMap(map: SpvMap | null): void {
    if (this.getMap()) {
      this.features_.un('add', this.collectionListener_);
      this.features_.un('remove', this.collectionListener_);
      for (const feature of [...this.watched_.keys()]) this.unwatch_(feature);
      for (const [source, listener] of this.sources_) source.un(['removefeature', 'clear'], listener);
      this.sources_.clear();
      this.getMap()!.un('editchange', this.update_);
    }
    super.setMap(map);
    this.overlay_.setMap(map);
    if (map) {
      this.features_.on('add', this.collectionListener_);
      this.features_.on('remove', this.collectionListener_);
      this.features_.forEach((f) => this.watch_(f));
      map.on('editchange', this.update_);
      this.show_();
    }
  }

  getFeatures(): Collection<Feature> {
    return this.features_;
  }

  /** The layer of a selected feature. */
  getLayer(feature: Feature): VectorLayerLike | null {
    const map = this.getMap();
    return (map && layerOf(vectorLayers(map), feature)) ?? null;
  }

  getOverlay(): SketchOverlay {
    return this.overlay_;
  }

  getHitTolerance(): number {
    return this.tolerance_;
  }

  setHitTolerance(tolerance: number): void {
    this.tolerance_ = tolerance;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (!this.condition_(e) || e.dragging) return true;
    const add = this.add_(e);
    const remove = this.remove_(e);
    const toggle = this.toggle_(e);
    const hits = this.featuresAt_(e);
    const current = this.features_.getArray();
    let selected: Feature[] = [];
    let deselected: Feature[] = [];
    if (!add && !remove && !toggle) {
      selected = hits.filter((f) => !current.includes(f));
      deselected = current.filter((f) => !hits.includes(f));
    } else {
      if (add || toggle) selected = hits.filter((f) => !current.includes(f));
      if (remove || toggle) deselected = hits.filter((f) => current.includes(f));
    }
    for (const f of deselected) this.features_.remove(f);
    for (const f of selected) this.features_.push(f);
    if (selected.length || deselected.length) this.dispatchEvent(new SelectEvent(selected, deselected, e));
    return true;
  }

  /** The features under the pointer, the one drawn on top first (all of them only with `multi`). */
  private featuresAt_(e: MapBrowserEvent<any>): Feature[] {
    const map = e.map;
    const view = map.getView();
    const resolution = view.getResolution()!;
    const zoom = view.getZoom() ?? 0;
    const accepts = (layer: VectorLayerLike) => (Array.isArray(this.layers_) ? this.layers_.includes(layer) : (this.layers_?.(layer) ?? true));
    const layers = vectorLayers(map)
      .filter((l) => l.getVisible() && l.getOpacity() > 0 && accepts(l))
      .filter((l) => resolution < l.getMaxResolution() && resolution >= l.getMinResolution() && zoom > l.getMinZoom() && zoom <= l.getMaxZoom())
      .map((layer, order) => ({layer, order}))
      .sort((a, b) => (b.layer.getZIndex() ?? 0) - (a.layer.getZIndex() ?? 0) || b.order - a.order);
    const found: Feature[] = [];
    for (const {layer} of layers) {
      const features: Feature[] = layer.getSource()?.getFeatures() ?? [];
      const toPixel = toPixelOn(map, surfaceOf(layer));
      const hits: Array<{feature: Feature; z: number; order: number}> = [];
      features.forEach((feature, order) => {
        const styles = getFeatureStyles(feature, resolution, layer.getStyleFunction());
        if (!styles.length || !this.filter_(feature, layer) || !this.isHit_(feature, styles, e, toPixel, surfaceOf(layer).altitudeMode === 'clampToGround')) return;
        hits.push({feature, z: Math.max(...styles.map((s) => s.getZIndex() ?? 0)), order});
      });
      hits.sort((a, b) => b.z - a.z || b.order - a.order);
      for (const {feature} of hits) if (!found.includes(feature)) found.push(feature);
      if (found.length && !this.multi_) break;
    }
    return this.multi_ ? found : found.slice(0, 1);
  }

  private isHit_(feature: Feature, styles: Style[], e: MapBrowserEvent<any>, toPixel: ReturnType<typeof toPixelOn>, onGround: boolean): boolean {
    const {pixel} = e;
    let radius = 6;
    for (const style of styles) {
      const image = style.getImage();
      if (image) radius = Math.max(radius, image instanceof FontIcon ? image.getSize() / 2 : image.getRadius());
    }
    const reach = this.tolerance_ + 3 + Math.max(0, ...styles.map((s) => (s.getStroke()?.getWidth() ?? 1) / 2));
    const filled = styles.some((s) => s.getFill());
    const geometry = feature.getGeometry();
    const rings: number[][][] = [];
    for (const part of partsOf(geometry)) {
      if (part.kind === 'point') {
        for (const c of part.coords) {
          const at = toPixel(c);
          if (at && pixelDistance(at, pixel) <= radius + this.tolerance_ + 2) return true;
        }
        continue;
      }
      for (let i = 0; i + 1 < part.coords.length; i++) {
        const hit = nearestOnSegment(pixel, part.coords[i], part.coords[i + 1], toPixel);
        if (hit && hit.distance <= reach) return true;
      }
      // on the ground the interior is tested on the map, above it on the screen
      if (part.kind === 'ring') rings.push(onGround ? part.coords : part.coords.map(toPixel).filter((p): p is number[] => !!p));
    }
    const at = onGround ? e.coordinate : pixel;
    return filled && rings.length > 0 && !!at && inRings(rings, at);
  }

  /** Redraws the highlight when a selected feature changes, and drops it from the selection when it is removed. */
  private watch_(feature: Feature): void {
    if (this.watched_.has(feature)) return;
    let geometry = feature.getGeometry();
    const listener = () => {
      if (feature.getGeometry() !== geometry) {
        geometry?.un('change', listener);
        geometry = feature.getGeometry();
        geometry?.on('change', listener);
      }
      this.show_();
    };
    feature.on(['change', 'propertychange'], listener);
    geometry?.on('change', listener);
    this.watched_.set(feature, () => {
      feature.un(['change', 'propertychange'], listener);
      geometry?.un('change', listener);
    });
    const layer = this.getLayer(feature);
    const source = layer?.getSource() as VectorSource | null | undefined;
    if (!layer || !source || this.sources_.has(source)) return;
    const removed = (e: any) => {
      for (const f of [...this.features_.getArray()]) {
        if (e.type === 'clear' ? !source.hasFeature(f) && this.watched_.has(f) : f === e.feature) this.features_.remove(f);
      }
    };
    source.on(['removefeature', 'clear'], removed);
    this.sources_.set(source, removed);
    layer.on('change:visible', this.update_);
  }

  private unwatch_(feature: Feature): void {
    this.watched_.get(feature)?.();
    this.watched_.delete(feature);
  }

  private show_(): void {
    const map = this.getMap();
    if (!map || !this.getActive()) {
      this.overlay_.clear();
      return;
    }
    const layers = vectorLayers(map);
    const items: SketchItem[] = [];
    this.features_.forEach((feature) => {
      const layer = layerOf(layers, feature);
      const geometry = feature.getGeometry();
      if (!geometry || isEdited(feature) || (layer && !layer.getVisible())) return;
      const properties = feature.getProperties();
      delete properties[feature.getGeometryName()];
      items.push({geometry, properties, ...surfaceOf(layer)});
    });
    this.overlay_.show(items);
  }
}
