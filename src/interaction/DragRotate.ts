import type MapBrowserEvent from '../MapBrowserEvent';
import {altShiftKeysOnly, any, rightButton, middleButton, primaryAction, all, type Condition} from '../events/condition';
import PointerInteraction from './Pointer';

export type DragRotateOptions = {
  condition?: Condition;
  /** Radians per pixel (default 0.006). */
  speed?: number;
  /** Also change the tilt with vertical movement (default true). */
  tilt?: boolean;
  /** Also change the heading with horizontal movement (default true). */
  rotate?: boolean;
};

/**
 * `spv/interaction/DragRotate`, extended for 3D: orbits the camera around the view centre.
 * Right/middle button or Alt+Shift+drag; horizontal movement rotates, vertical movement tilts.
 */
export default class DragRotate extends PointerInteraction {
  private condition_: Condition;
  private speed_: number;
  private tilt_: boolean;
  private rotate_: boolean;
  private last_: number[] | null = null;

  constructor(options: DragRotateOptions = {}) {
    super({stopDown: (h) => h});
    this.condition_ = options.condition ?? any(rightButton, middleButton, all(altShiftKeysOnly, primaryAction));
    this.speed_ = options.speed ?? 0.006;
    this.tilt_ = options.tilt !== false;
    this.rotate_ = options.rotate !== false;
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (!this.condition_(e) || this.targetPointers.length !== 1) return false;
    this.last_ = e.pixel;
    e.map.getView().beginInteraction();
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    if (!this.last_) return;
    const view = e.map.getView();
    const dx = e.pixel[0] - this.last_[0];
    const dy = e.pixel[1] - this.last_[1];
    this.last_ = e.pixel;
    if (this.rotate_) view.set('rotation', view.getRotation() + dx * this.speed_);
    if (this.tilt_) view.setTilt(view.getTilt() - dy * this.speed_);
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    if (this.last_) {
      e.map.getView().endInteraction();
      this.last_ = null;
    }
    return false;
  }
}
