import Control, {type ControlOptions} from './Control';

export type ZoomOptions = {
  duration?: number;
  className?: string;
  zoomInLabel?: string | HTMLElement;
  zoomOutLabel?: string | HTMLElement;
  zoomInTipLabel?: string;
  zoomOutTipLabel?: string;
  delta?: number;
  target?: HTMLElement | string;
};

/** `spv/control/Zoom` */
export default class Zoom extends Control {
  private duration_: number;
  private delta_: number;

  constructor(options: ZoomOptions = {}) {
    const cls = options.className ?? 'spv-zoom';
    const element = document.createElement('div');
    element.className = `${cls} spv-unselectable spv-control`;
    super({element, target: options.target} as ControlOptions);
    this.duration_ = options.duration ?? 250;
    this.delta_ = options.delta ?? 1;
    const mk = (cname: string, label: string | HTMLElement, tip: string, delta: number) => {
      const b = document.createElement('button');
      b.className = cname;
      b.type = 'button';
      b.title = tip;
      b.append(label);
      b.addEventListener('click', () => this.zoomByDelta_(delta));
      return b;
    };
    element.append(mk(`${cls}-in`, options.zoomInLabel ?? '+', options.zoomInTipLabel ?? 'Zoom in', this.delta_), mk(`${cls}-out`, options.zoomOutLabel ?? '\u2212', options.zoomOutTipLabel ?? 'Zoom out', -this.delta_));
  }

  private zoomByDelta_(delta: number): void {
    const view = this.getMap()?.getView();
    if (!view?.isDef()) return;
    const res = view.getResolution()!;
    view.cancelAnimations();
    view.animate({resolution: view.getConstrainedResolution(res * Math.pow(2, -delta), delta > 0 ? -1 : 1, true), duration: this.duration_});
  }
}
