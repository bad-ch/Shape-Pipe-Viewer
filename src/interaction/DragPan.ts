import type MapBrowserEvent from '../MapBrowserEvent';
import {always, mouseActionButton, noModifierKeys, primaryAction, all, type Condition} from '../events/condition';
import PointerInteraction from './Pointer';

export type DragPanOptions = {
  condition?: Condition;
  onFocusOnly?: boolean;
  /** Inertia after releasing the pointer (default true). */
  kinetic?: boolean;
};

/**
 * `spv/interaction/DragPan` – "grab" navigation: the ground point under the pointer stays under the pointer.
 */
export default class DragPan extends PointerInteraction {
  private condition_: Condition;
  private kinetic_: boolean;
  private grab_: number[] | null = null;
  private samples_: Array<{t: number; x: number; y: number}> = [];

  constructor(options: DragPanOptions = {}) {
    super({stopDown: (handled) => handled});
    this.condition_ = options.condition ?? all(noModifierKeys, primaryAction);
    this.kinetic_ = options.kinetic !== false;
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length > 0 && this.condition_(e)) {
      if (this.targetPointers.length === 1) {
        this.grab_ = e.coordinate3D;
        if (!this.grab_) return false;
        e.map.getView().beginInteraction();
        this.samples_ = [];
      } else {
        this.grab_ = null;
      }
      return true;
    }
    return false;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    const view = e.map.getView();
    if (this.targetPointers.length !== 1) {
      this.grab_ = null;
      return;
    }
    if (!this.grab_) {
      this.grab_ = e.coordinate3D;
      return;
    }
    const g = view.getGroundPointForPixel(e.originalPixel, this.grab_[2]);
    if (g) {
      view.adjustCenter([this.grab_[0] - g[0], this.grab_[1] - g[1]]);
      const c = view.getCenter()!;
      this.samples_.push({t: performance.now(), x: c[0], y: c[1]});
      if (this.samples_.length > 8) this.samples_.shift();
    }
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    const view = e.map.getView();
    if (this.targetPointers.length === 0) {
      const started = this.grab_ !== null || this.samples_.length > 0;
      view.endInteraction();
      if (this.kinetic_ && started && this.samples_.length > 2) {
        const now = performance.now();
        const last = this.samples_[this.samples_.length - 1];
        const first = this.samples_.find((s) => now - s.t < 120) ?? this.samples_[0];
        const dt = last.t - first.t;
        if (dt > 5 && now - last.t < 80) {
          const vx = (last.x - first.x) / dt;
          const vy = (last.y - first.y) / dt;
          const c = view.getCenter()!;
          const tau = 250;
          view.animate({center: [c[0] + vx * tau, c[1] + vy * tau], duration: 600, easing: (t) => 1 - Math.pow(1 - t, 3)});
        }
      }
      this.grab_ = null;
      this.samples_ = [];
      return false;
    }
    this.grab_ = null;
    return true;
  }
}

export {always, mouseActionButton};
