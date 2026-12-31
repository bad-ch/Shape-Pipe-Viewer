import CutBox from '../cut/CutBox';
import DragCutBox from '../interaction/DragCutBox';
import type SpvMap from '../Map';
import {getUnitsPerMeter} from '../proj';
import Control, {type ControlOptions} from './Control';

export type CutBoxControlOptions = {
  /** The box shown when switched on (default: one cutting open what is in the middle of the view). */
  box?: CutBox;
  /** Switched on right away (default false). */
  enabled?: boolean;
  className?: string;
  tipLabel?: string;
  target?: HTMLElement | string;
};

const ICON =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" d="M8 1.5 14 5v6l-6 3.5L2 11V5zM2 5l6 3.5L14 5M8 8.5v6"/></svg>';
const AXES = ['X', 'Y', 'Z'];

/**
 * A button which switches a {@link CutBox} on and off (3D specific). While on, the box is cut out of everything on the
 * map and can be dragged ({@link DragCutBox}); a small panel sets its size and turns it.
 */
export default class CutBoxControl extends Control {
  private box_: CutBox | null;
  private drag_: DragCutBox | null = null;
  private button_: HTMLButtonElement;
  private panel_: HTMLDivElement;
  private sizes_: HTMLInputElement[] = [];
  private turn_: HTMLInputElement;
  private turned_: HTMLOutputElement;
  private pending_: boolean;
  private refresh_ = () => this.showValues_();

  constructor(options: CutBoxControlOptions = {}) {
    const cls = options.className ?? 'spv-cutbox';
    const element = document.createElement('div');
    element.className = `${cls} spv-unselectable`;
    super({element, target: options.target} as ControlOptions);
    this.box_ = options.box ?? null;
    this.pending_ = !!options.enabled;

    const toggle = document.createElement('div');
    toggle.className = `${cls}-toggle spv-control`;
    this.button_ = document.createElement('button');
    this.button_.type = 'button';
    this.button_.title = options.tipLabel ?? 'Cut a box out of the map';
    this.button_.setAttribute('aria-pressed', 'false');
    this.button_.innerHTML = ICON;
    this.button_.addEventListener('click', () => this.setEnabled(!this.isEnabled()));
    toggle.append(this.button_);

    this.panel_ = document.createElement('div');
    this.panel_.className = `${cls}-panel spv-control`;
    this.panel_.hidden = true;
    const field = (text: string, ...content: HTMLElement[]) => {
      const label = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = text;
      label.append(name, ...content);
      return label;
    };
    const title = document.createElement('strong');
    title.textContent = 'Cut box (m)';
    this.panel_.append(title);
    for (const [i, axis] of AXES.entries()) {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0.5';
      input.step = '1';
      input.addEventListener('input', () => {
        const value = parseFloat(input.value);
        if (!this.box_ || !(value > 0)) return;
        const size = this.box_.getSize();
        size[i] = value;
        this.box_.setSize(size);
      });
      input.addEventListener('change', this.refresh_);
      this.sizes_.push(input);
      const label = field(axis, input);
      label.className = `${cls}-${axis.toLowerCase()}`;
      this.panel_.append(label);
    }
    this.turn_ = document.createElement('input');
    this.turn_.type = 'range';
    this.turn_.min = '-180';
    this.turn_.max = '180';
    this.turn_.step = '1';
    this.turn_.addEventListener('input', () => this.box_?.setHeading((Number(this.turn_.value) * Math.PI) / 180));
    this.turned_ = document.createElement('output');
    this.panel_.append(field('Turn', this.turn_, this.turned_));
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Reset';
    reset.title = 'Place the box anew in the view';
    reset.addEventListener('click', () => this.reset());
    this.panel_.append(reset);
    element.append(toggle, this.panel_);
  }

  /** The box; `null` until it was switched on for the first time, unless one was given. */
  getBox(): CutBox | null {
    return this.box_;
  }

  isEnabled(): boolean {
    return !!this.drag_;
  }

  setEnabled(enabled: boolean): void {
    const map = this.getMap();
    if (!map) {
      this.pending_ = enabled;
      return;
    }
    if (enabled === this.isEnabled() || (enabled && !map.getView().isDef())) return;
    if (enabled) {
      if (!this.box_) this.box_ = new CutBox(this.placement_(map));
      // one left behind somewhere else comes along
      else if (!this.isInView_(map, this.box_)) this.box_.setCenter(this.placement_(map).center);
      this.box_.on('propertychange', this.refresh_);
      map.setCutBox(this.box_);
      this.drag_ = new DragCutBox({box: this.box_});
      map.addInteraction(this.drag_);
      this.showValues_();
    } else {
      this.box_!.un('propertychange', this.refresh_);
      map.removeInteraction(this.drag_!);
      this.drag_ = null;
      if (map.getCutBox() === this.box_) map.setCutBox(null);
    }
    this.button_.setAttribute('aria-pressed', String(enabled));
    this.panel_.hidden = !enabled;
  }

  /** Places the box anew in the view. */
  reset(): void {
    const map = this.getMap();
    if (!map?.getView().isDef() || !this.box_) return;
    const {center, size, heading} = this.placement_(map);
    this.box_.setSize(size);
    this.box_.setCenter(center);
    this.box_.setHeading(heading);
  }

  override setMap(map: SpvMap | null): void {
    if (this.getMap()) this.setEnabled(false);
    super.setMap(map);
    if (map && this.pending_) {
      this.pending_ = false;
      // the view and the terrain are known after the first frame
      map.once('postrender', () => this.setEnabled(true));
    }
  }

  /**
   * A third of the view wide, reaching a quarter of its height into the ground. Its far sides go through the middle of
   * the view: what is there is cut open towards the camera instead of vanishing inside the box.
   */
  private placement_(map: SpvMap): {center: number[]; size: number[]; heading: number} {
    const view = map.getView();
    const [x, y] = view.getCenter()!;
    const unitsPerMeter = getUnitsPerMeter(view.getProjection(), [x, y]);
    const width = Math.max(2, Math.round((0.3 * (map.getSize()?.[0] ?? 800) * view.getResolution()!) / unitsPerMeter));
    const height = Math.max(2, Math.round(width * 0.6));
    const ground = map.getElevation([x, y]) ?? view.getCenterElevation();
    // the direction of view on the ground
    const east = Math.sin(-view.getRotation());
    const north = Math.cos(view.getRotation());
    const back = ((width / 2) * unitsPerMeter) / Math.max(Math.abs(east), Math.abs(north));
    return {center: [x - east * back, y - north * back, ground + height / 4], size: [width, width, height], heading: 0};
  }

  private isInView_(map: SpvMap, box: CutBox): boolean {
    const [x, y] = box.getCenter();
    const [width, depth] = box.getSize();
    const reach = (Math.max(width, depth) / 2) * getUnitsPerMeter(map.getView().getProjection(), [x, y]);
    const [x0, y0, x1, y1] = map.getView().calculateExtent(map.getSize());
    return x >= x0 - reach && x <= x1 + reach && y >= y0 - reach && y <= y1 + reach;
  }

  private showValues_(): void {
    const box = this.box_;
    if (!box) return;
    box.getSize().forEach((value, i) => {
      // not under the fingers of someone typing
      if (document.activeElement !== this.sizes_[i]) this.sizes_[i].value = String(Math.round(value * 10) / 10);
    });
    const degrees = Math.round((box.getHeading() * 180) / Math.PI);
    this.turn_.value = String(degrees);
    this.turned_.value = `${degrees}°`;
  }
}
