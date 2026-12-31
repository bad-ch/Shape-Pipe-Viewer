import {shiftKeyOnly, primaryAction, all, type Condition} from '../events/condition';
import DragBox, {type DragBoxEvent} from './DragBox';

export type DragZoomOptions = {
  className?: string;
  condition?: Condition;
  duration?: number;
  /** Zoom out instead of in. */
  out?: boolean;
  minArea?: number;
};

/** `spv/interaction/DragZoom` – zoom box: Shift + drag zooms so that the box fills the viewport. */
export default class DragZoom extends DragBox {
  private duration_: number;
  private out_: boolean;

  constructor(options: DragZoomOptions = {}) {
    super({className: options.className ?? 'spv-dragzoom spv-dragbox', condition: options.condition ?? all(shiftKeyOnly, primaryAction), minArea: options.minArea});
    this.duration_ = options.duration ?? 200;
    this.out_ = !!options.out;
  }

  protected override onBoxEnd(e: DragBoxEvent): void {
    const map = e.mapBrowserEvent.map;
    const view = map.getView();
    const size = map.getSize();
    if (!size || !view.isDef()) return;
    const [x0, y0] = e.startPixel;
    const [x1, y1] = e.endPixel;
    const centerPixel = [(x0 + x1) / 2, (y0 + y1) / 2];
    const ground = map.getCoordinateFromPixel3D(centerPixel);
    if (!ground) return;
    const ratio = Math.max(Math.abs(x1 - x0) / size[0], Math.abs(y1 - y0) / size[1]);
    const res = view.getResolution()!;
    const target = view.getConstrainedResolution(this.out_ ? res / ratio : res * ratio, 0, true);
    const elevationBefore = view.getCenterElevation();
    view.cancelAnimations();
    // the box centre becomes the new orbit target
    view.animate({center: [ground[0], ground[1]], centerElevation: view.getAutoElevation() ? elevationBefore : ground[2], resolution: target, duration: this.duration_});
  }
}
