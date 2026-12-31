import type MapBrowserEvent from '../MapBrowserEvent';
import PointerInteraction from './Pointer';

export type PinchZoomOptions = {
  /** Two-finger twist rotates the map (default true). */
  rotate?: boolean;
};

/** `spv/interaction/PinchZoom` (+ two-finger pan and twist). */
export default class PinchZoom extends PointerInteraction {
  private rotate_: boolean;
  private lastDistance_ = 0;
  private lastAngle_ = 0;
  private lastCentroid_: number[] | null = null;
  private active_ = false;

  constructor(options: PinchZoomOptions = {}) {
    super({stopDown: (h) => h});
    this.rotate_ = options.rotate !== false;
  }

  private measure_(e: MapBrowserEvent<any>): {distance: number; angle: number; centroid: number[]} {
    const [a, b] = this.targetPointers;
    const rect = e.map.getViewport()!.getBoundingClientRect();
    const dx = b.clientX - a.clientX;
    const dy = b.clientY - a.clientY;
    return {distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx), centroid: [(a.clientX + b.clientX) / 2 - rect.left, (a.clientY + b.clientY) / 2 - rect.top]};
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length < 2) return false;
    const m = this.measure_(e);
    this.lastDistance_ = m.distance;
    this.lastAngle_ = m.angle;
    this.lastCentroid_ = m.centroid;
    if (!this.active_) {
      e.map.getView().beginInteraction();
      this.active_ = true;
    }
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    if (this.targetPointers.length < 2 || !this.lastCentroid_) return;
    const view = e.map.getView();
    const m = this.measure_(e);
    const anchor = e.map.getCoordinateFromPixel3D(this.lastCentroid_);
    if (m.distance > 0 && this.lastDistance_ > 0) {
      view.adjustResolution(this.lastDistance_ / m.distance, anchor ?? undefined);
    }
    if (this.rotate_) {
      let d = m.angle - this.lastAngle_;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      view.set('rotation', view.getRotation() + d);
    }
    if (anchor) {
      const g = view.getGroundPointForPixel(m.centroid, anchor[2]);
      if (g) view.adjustCenter([anchor[0] - g[0], anchor[1] - g[1]]);
    }
    this.lastDistance_ = m.distance;
    this.lastAngle_ = m.angle;
    this.lastCentroid_ = m.centroid;
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    if (this.targetPointers.length < 2) {
      if (this.active_) {
        e.map.getView().endInteraction();
        this.active_ = false;
      }
      this.lastCentroid_ = null;
      return false;
    }
    return true;
  }
}
