import BaseEvent from '../events/Event';
import {click, singleClick} from '../events/condition';
import type {Condition} from '../events/condition';
import IFCLayer from '../layer/IFC';
import type SpvMap from '../Map';
import type MapBrowserEvent from '../MapBrowserEvent';
import type {IFCElement} from '../source/IFC';
import Interaction from './Interaction';

export type SelectElementOptions = {
  /** IFC layers with selectable elements (default: all of the map). */
  layers?: IFCLayer[] | ((layer: IFCLayer) => boolean);
  /** Which event selects (default: single click; with `multiple` every click). */
  condition?: Condition;
  /** Select several elements: a click adds or removes one (default false). See `setMultiple`. */
  multiple?: boolean;
  /** Also select elements that are hidden below the ground (default false). A see-through or hidden terrain never hides. */
  throughTerrain?: boolean;
};

export type SelectedElement = {
  layer: IFCLayer;
  element: IFCElement;
};

/** `select`: `selection` are all selected elements, `selected` the last of them or `null`. */
export class SelectElementEvent extends BaseEvent {
  constructor(
    public selected: SelectedElement | null,
    public selection: SelectedElement[] = selected ? [selected] : [],
  ) {
    super('select');
  }
}

/**
 * Selects elements of IFC layers with a click (3D specific), one or several, and highlights them. The metadata of the selected
 * element comes from `layer.getSource().getElementProperties(element.id)`.
 */
export default class SelectElement extends Interaction {
  private layers_: SelectElementOptions['layers'];
  private condition_: Condition | undefined;
  private multiple_: boolean;
  private throughTerrain_: boolean;
  private picked_: SelectedElement[] = [];

  constructor(options: SelectElementOptions = {}) {
    super();
    this.layers_ = options.layers;
    this.condition_ = options.condition;
    this.multiple_ = !!options.multiple;
    this.throughTerrain_ = !!options.throughTerrain;
  }

  /** The element selected last, or `null`. */
  getSelected(): SelectedElement | null {
    return this.getSelection().at(-1) ?? null;
  }

  /** All selected elements. Those which got hidden meanwhile are no longer part of it. */
  getSelection(): SelectedElement[] {
    return this.picked_.filter(({layer, element}) => layer.getSelection().includes(element.id));
  }

  isMultiple(): boolean {
    return this.multiple_;
  }

  /**
   * With several elements a click adds or removes one, a click beside all elements keeps the selection, and a double click
   * does not zoom. Turning it off keeps the element selected last.
   */
  setMultiple(multiple: boolean): void {
    this.multiple_ = multiple;
    const selection = this.getSelection();
    if (!multiple && selection.length > 1) this.select_(selection.slice(-1));
  }

  clear(): void {
    this.select_([]);
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (this.multiple_ && e.type === 'dblclick') return false;
    const condition = this.condition_ ?? (this.multiple_ ? click : singleClick);
    if (!condition(e)) return true;
    const hit = this.pick_(e.map, e.pixel);
    if (!this.multiple_) this.select_(hit ? [hit] : []);
    else if (hit) {
      const selection = this.getSelection();
      const others = selection.filter((s) => s.layer !== hit.layer || s.element.id !== hit.element.id);
      this.select_(others.length < selection.length ? others : [...selection, hit]);
    }
    return true;
  }

  private pick_(map: SpvMap, pixel: number[]): SelectedElement | null {
    const filter = this.layers_;
    let best: (SelectedElement & {distance: number; point: number[]}) | null = null;
    for (const layer of map.getAllLayers()) {
      if (!(layer instanceof IFCLayer)) continue;
      if (Array.isArray(filter) ? !filter.includes(layer) : filter && !filter(layer)) continue;
      const hit = layer.getElementAtPixel(pixel);
      if (hit && (!best || hit.distance < best.distance)) best = {layer, element: hit.element, distance: hit.distance, point: map.fromScene(hit.point)};
    }
    const terrain = map.getTerrain();
    if (best && !this.throughTerrain_ && terrain?.getVisible() && terrain.getOpacity() >= 1) {
      const {origin, direction} = map.getView().getRayForPixel(pixel);
      const ground = terrain.intersectRay(origin, direction, map);
      const camera = map.toScene([origin[0], origin[1], origin[2] / map.getVerticalScale()]);
      if (ground && map.toScene(ground).distanceTo(camera) < best.distance * 0.999) return null;
    }
    return best && {layer: best.layer, element: best.element};
  }

  private select_(next: SelectedElement[]): void {
    const layers = new Set([...this.picked_, ...next].map((s) => s.layer));
    this.picked_ = next;
    for (const layer of layers) layer.setSelection(next.filter((s) => s.layer === layer).map((s) => s.element.id));
    this.dispatchEvent(new SelectElementEvent(this.getSelected(), this.getSelection()));
  }
}
