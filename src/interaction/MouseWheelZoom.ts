import type MapBrowserEvent from '../MapBrowserEvent';
import {clamp} from '../math';
import Interaction from './Interaction';

export type MouseWheelZoomOptions = {
  duration?: number;
  /** Zoom levels per 100 px of wheel delta (default 0.5). */
  levelsPer100?: number;
  constrainResolution?: boolean;
  condition?: (e: MapBrowserEvent<any>) => boolean;
};

/** `spv/interaction/MouseWheelZoom` – zooms towards the 3D point under the cursor. */
export default class MouseWheelZoom extends Interaction {
  private duration_: number;
  private levels_: number;
  private constrain_: boolean;
  private condition_: (e: MapBrowserEvent<any>) => boolean;
  private targetResolution_: number | null = null;
  private lastTime_ = 0;

  constructor(options: MouseWheelZoomOptions = {}) {
    super();
    this.duration_ = options.duration ?? 250;
    this.levels_ = options.levelsPer100 ?? 0.5;
    this.constrain_ = !!options.constrainResolution;
    this.condition_ = options.condition ?? (() => true);
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (e.type !== 'wheel' || !this.condition_(e)) {
      return true;
    }
    const view = e.map.getView();
    const ev = e.originalEvent as WheelEvent;
    ev.preventDefault();
    let delta = ev.deltaY;
    if (ev.deltaMode === 1) delta *= 40;
    else if (ev.deltaMode === 2) delta *= 400;
    if (!delta) return false;
    const levels = clamp((-delta / 100) * this.levels_, -2, 2);
    const now = Date.now();
    const base = view.getAnimating() && this.targetResolution_ !== null && now - this.lastTime_ < this.duration_ * 2 ? this.targetResolution_ : view.getResolution()!;
    let target = view.getConstrainedResolution(base * Math.pow(2, -levels), 0, true);
    if (this.constrain_) {
      target = view.getConstrainedResolution(base * Math.pow(2, -levels), levels > 0 ? -1 : 1, true);
    }
    this.targetResolution_ = target;
    this.lastTime_ = now;
    const anchor = e.coordinate3D ?? undefined;
    view.cancelAnimations();
    view.animate({resolution: target, anchor, duration: this.duration_, easing: (t) => 1 - Math.pow(1 - t, 3)});
    return false;
  }
}
