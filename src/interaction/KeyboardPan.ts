import type MapBrowserEvent from '../MapBrowserEvent';
import {noModifierKeys, targetNotEditable, all, type Condition} from '../events/condition';
import Interaction from './Interaction';

export type KeyboardPanOptions = {condition?: Condition; duration?: number; pixelDelta?: number};

/** `spv/interaction/KeyboardPan` – arrow keys pan (relative to the map heading). */
export default class KeyboardPan extends Interaction {
  private condition_: Condition;
  private duration_: number;
  private pixelDelta_: number;

  constructor(options: KeyboardPanOptions = {}) {
    super();
    this.condition_ = options.condition ?? all(noModifierKeys, targetNotEditable);
    this.duration_ = options.duration ?? 100;
    this.pixelDelta_ = options.pixelDelta ?? 128;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (e.type !== 'keydown' || !this.condition_(e)) return true;
    const key = (e.originalEvent as KeyboardEvent).key;
    const dirs: Record<string, number[]> = {ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1]};
    const d = dirs[key];
    if (!d) return true;
    const view = e.map.getView();
    const res = view.getResolution()!;
    const rot = view.getRotation();
    const dx = d[0] * this.pixelDelta_ * res;
    const dy = d[1] * this.pixelDelta_ * res;
    const cos = Math.cos(-rot);
    const sin = Math.sin(-rot);
    const c = view.getCenter()!;
    view.animate({center: [c[0] + dx * cos - dy * sin, c[1] + dx * sin + dy * cos], duration: this.duration_});
    e.preventDefault();
    return false;
  }
}
