import Control from './Control';
import type {MapEvent} from '../MapBrowserEvent';
import {getPointResolution} from '../proj';

export type ScaleLineOptions = {className?: string; minWidth?: number; maxWidth?: number; units?: 'metric' | 'imperial'; target?: HTMLElement | string};

/** `spv/control/ScaleLine` (metric; measured at the view centre along the ground). */
export default class ScaleLine extends Control {
  private inner_: HTMLDivElement;
  private minWidth_: number;
  private units_: 'metric' | 'imperial';

  constructor(options: ScaleLineOptions = {}) {
    const cls = options.className ?? 'spv-scale-line';
    const element = document.createElement('div');
    element.className = `${cls} spv-unselectable`;
    super({element, target: options.target});
    this.render = (e) => this.render_(e);
    element.classList.add('spv-control');
    this.inner_ = document.createElement('div');
    this.inner_.className = 'spv-scale-line-inner';
    element.appendChild(this.inner_);
    this.minWidth_ = options.minWidth ?? 64;
    this.units_ = options.units ?? 'metric';
  }

  private render_(_e: MapEvent): void {
    const view = this.getMap()?.getView();
    if (!view?.isDef()) return;
    const mpp = getPointResolution(view.getProjection(), view.getResolution()!, view.getCenter()!, 'm');
    let meters = mpp * this.minWidth_;
    if (this.units_ === 'imperial') meters /= 0.3048;
    const pow = Math.pow(10, Math.floor(Math.log10(meters)));
    const steps = [1, 2, 5, 10];
    const n = steps.find((s) => s * pow >= meters) ?? 10;
    const value = n * pow;
    const widthPx = (this.units_ === 'imperial' ? value * 0.3048 : value) / mpp;
    this.inner_.style.width = `${Math.round(widthPx)}px`;
    const unit = this.units_ === 'imperial' ? (value >= 5280 ? 'mi' : 'ft') : value >= 1000 ? 'km' : 'm';
    const shown = this.units_ === 'imperial' ? (value >= 5280 ? value / 5280 : value) : value >= 1000 ? value / 1000 : value;
    this.inner_.textContent = `${shown} ${unit}`;
  }
}
