import Control from './Control';
import type {Coordinate} from '../extent';
import {format as formatCoordinate} from '../coordinate';
import {get as getProjection, getTransform, type ProjectionLike} from '../proj';

export type MousePositionOptions = {
  className?: string;
  coordinateFormat?: (c: Coordinate | undefined) => string;
  projection?: ProjectionLike;
  placeholder?: string;
  target?: HTMLElement | string;
  /** 3D: append terrain elevation (default true). */
  showElevation?: boolean;
};

/** `spv/control/MousePosition` + terrain elevation. */
export default class MousePosition extends Control {
  private format_: (c: Coordinate | undefined) => string;
  private projection_: ProjectionLike;
  private placeholder_: string;
  private showElevation_: boolean;

  constructor(options: MousePositionOptions = {}) {
    const element = document.createElement('div');
    element.className = `${options.className ?? 'spv-mouse-position'} spv-unselectable spv-control`;
    super({element, target: options.target});
    this.format_ = options.coordinateFormat ?? ((c) => formatCoordinate(c, '{x}, {y}', 4));
    this.projection_ = options.projection;
    this.placeholder_ = options.placeholder ?? '\u00a0';
    this.showElevation_ = options.showElevation !== false;
    element.textContent = this.placeholder_;
  }

  override setMap(map: any): void {
    const old = this.getMap();
    if (old) {
      old.getViewport()?.removeEventListener('pointermove', this.onMove_);
      old.getViewport()?.removeEventListener('pointerleave', this.onLeave_);
    }
    super.setMap(map);
    if (map) {
      const vp = map.getViewport();
      vp?.addEventListener('pointermove', this.onMove_);
      vp?.addEventListener('pointerleave', this.onLeave_);
    }
  }

  private onLeave_ = (): void => {
    this.element.textContent = this.placeholder_;
  };

  private onMove_ = (ev: PointerEvent): void => {
    const map = this.getMap();
    if (!map || ev.buttons) return;
    const p = map.getCoordinateFromPixel3D(map.getEventPixel(ev));
    if (!p) {
      this.element.textContent = this.placeholder_;
      return;
    }
    let c: Coordinate = [p[0], p[1]];
    const viewProj = map.getView().getProjection();
    const dst = getProjection(this.projection_);
    if (dst) c = getTransform(viewProj, dst)(c, undefined, 2);
    let text = this.format_(c);
    if (this.showElevation_) text += `  h=${p[2].toFixed(1)} m`;
    this.element.textContent = text;
  };
}
