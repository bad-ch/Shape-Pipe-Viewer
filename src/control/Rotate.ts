import Control from './Control';
import type {MapEvent} from '../MapBrowserEvent';

export type RotateOptions = {
  className?: string;
  label?: string;
  tipLabel?: string;
  duration?: number;
  autoHide?: boolean;
  target?: HTMLElement | string;
};

/** `spv/control/Rotate`: compass; click resets rotation and tilt (3D). Shows heading and tilt. */
export default class Rotate extends Control {
  private button_: HTMLButtonElement;
  private duration_: number;
  private autoHide_: boolean;

  constructor(options: RotateOptions = {}) {
    const cls = options.className ?? 'spv-rotate';
    const element = document.createElement('div');
    element.className = `${cls} spv-unselectable spv-control`;
    super({element, target: options.target});
    this.render = (e) => this.render_(e);
    this.duration_ = options.duration ?? 250;
    this.autoHide_ = options.autoHide !== false;
    this.button_ = document.createElement('button');
    this.button_.type = 'button';
    this.button_.title = options.tipLabel ?? 'Reset rotation and tilt';
    this.button_.textContent = options.label ?? '\u21E7';
    this.button_.addEventListener('click', () => {
      const view = this.getMap()?.getView();
      if (view) {
        view.cancelAnimations();
        view.animate({rotation: 0, tilt: 0, duration: this.duration_});
      }
    });
    element.appendChild(this.button_);
    element.style.display = this.autoHide_ ? 'none' : '';
  }

  private render_(_e: MapEvent): void {
    const view = this.getMap()?.getView();
    if (!view) return;
    const rot = view.getRotation();
    const tilt = view.getTilt();
    this.element.style.display = this.autoHide_ && rot === 0 && tilt === 0 ? 'none' : '';
    this.button_.style.transform = `rotate(${rot}rad)`;
    const heading = `Heading ${((-rot * 180) / Math.PI).toFixed(0)}°`;
    this.button_.title = view.isTopDown() ? heading : `${heading}, tilt ${((tilt * 180) / Math.PI).toFixed(0)}°`;
  }
}
