import * as THREE from 'three';
import DragLineOfSight from '../interaction/DragLineOfSight';
import {parseColor} from '../layer/Vector3D';
import LineOfSight, {MIN_EYE_HEIGHT, MIN_RANGE} from '../los/LineOfSight';
import {pickSurface} from '../los/pick';
import type SpvMap from '../Map';
import {getUnitsPerMeter} from '../proj';
import type {ColorLike} from '../style/Style';
import Control, {type ControlOptions} from './Control';

export type LineOfSightControlOptions = {
  /** The eye shown when switched on (default: standing in the middle of the view). */
  lineOfSight?: LineOfSight;
  /** Switched on right away (default false). */
  enabled?: boolean;
  /** Longest range of the eye which the control creates, in metres, see `LineOfSight` (default 100000). */
  maxRange?: number;
  className?: string;
  tipLabel?: string;
  target?: HTMLElement | string;
};

const ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/></svg>';
/** Shown for the hidden areas while they are not tinted, and tinted when the opacity is raised. */
const HIDDEN_COLOR = '#ff3b30';
/** The height slider is logarithmic between these (metres): fine steps near the ground, up to towers. */
const SLIDER_HEIGHTS = [0.5, 500];
/** The range picked from the zoom is at most this (metres): more is slower, and asked for in the panel. */
const MAX_PLACED_RANGE = 500;

/** `[x, y]` of the tint inputs: CSS colour `#rrggbb` and opacity. */
function split(color: ColorLike): [string, number] {
  const parsed = parseColor(color);
  return parsed ? [`#${parsed.color.getHexString(THREE.SRGBColorSpace)}`, parsed.alpha] : ['#000000', 1];
}

function join(hex: string, opacity: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}

/** 1, 2 or 5 times a power of ten, near `value`. */
function round(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const lead = value / power;
  return power * (lead < 1.5 ? 1 : lead < 3.5 ? 2 : lead < 7.5 ? 5 : 10);
}

type Tint = {color: HTMLInputElement; opacity: HTMLInputElement};

/**
 * A button which switches a {@link LineOfSight} on and off (3D specific). While on, an eye stands on the map which can be
 * dragged ({@link DragLineOfSight}), and what it sees is tinted; a small panel sets its height, range and colours.
 */
export default class LineOfSightControl extends Control {
  private lineOfSight_: LineOfSight | null;
  private drag_: DragLineOfSight | null = null;
  private button_: HTMLButtonElement;
  private panel_: HTMLDivElement;
  private height_: HTMLInputElement;
  private slider_: HTMLInputElement;
  private range_: HTMLInputElement;
  private visible_: Tint;
  private hidden_: Tint;
  private pending_: boolean;
  private maxRange_: number | undefined;
  private refresh_ = () => this.showValues_();

  constructor(options: LineOfSightControlOptions = {}) {
    const cls = options.className ?? 'spv-los';
    const element = document.createElement('div');
    element.className = `${cls} spv-unselectable`;
    super({element, target: options.target} as ControlOptions);
    this.lineOfSight_ = options.lineOfSight ?? null;
    this.pending_ = !!options.enabled;
    this.maxRange_ = options.maxRange;

    const toggle = document.createElement('div');
    toggle.className = `${cls}-toggle spv-control`;
    this.button_ = document.createElement('button');
    this.button_.type = 'button';
    this.button_.title = options.tipLabel ?? 'Line of sight: what can be seen from a point';
    this.button_.setAttribute('aria-pressed', 'false');
    this.button_.innerHTML = ICON;
    this.button_.addEventListener('click', () => this.setEnabled(!this.isEnabled()));
    toggle.append(this.button_);

    this.panel_ = document.createElement('div');
    this.panel_.className = `${cls}-panel spv-control`;
    this.panel_.hidden = true;
    const input = (type: string, attributes: Record<string, string>, onInput: (node: HTMLInputElement) => void): HTMLInputElement => {
      const node = document.createElement('input');
      node.type = type;
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      node.addEventListener('input', () => onInput(node));
      // once entered, the field shows what is used, such as a range brought down to its limit
      node.addEventListener('change', () => this.showValues_(node));
      return node;
    };
    const field = (name: string, text: string, ...content: HTMLElement[]) => {
      const label = document.createElement('label');
      label.className = `${cls}-${name}`;
      const span = document.createElement('span');
      span.textContent = text;
      label.append(span, ...content);
      this.panel_.append(label);
    };
    const title = document.createElement('strong');
    title.textContent = 'Line of sight';
    this.panel_.append(title);

    this.height_ = input('number', {min: String(MIN_EYE_HEIGHT), step: '0.1', 'aria-label': 'Height of the eye in metres'}, (node) => {
      const value = parseFloat(node.value);
      if (value > 0) this.lineOfSight_?.setHeight(value);
    });
    const [low, high] = SLIDER_HEIGHTS;
    this.slider_ = input('range', {min: '0', max: '1', step: '0.001', 'aria-label': 'Height of the eye'}, (node) => {
      this.lineOfSight_?.setHeight(Math.round(low * (high / low) ** Number(node.value) * 10) / 10);
    });
    field('height', 'Eye (m)', this.height_, this.slider_);

    // the steps of the arrows start at `min`
    this.range_ = input('number', {min: '0', step: '10'}, (node) => {
      const value = parseFloat(node.value);
      if (value >= MIN_RANGE) this.lineOfSight_?.setRange(value);
    });
    field('range', 'Range (m)', this.range_);

    const tint = (name: string, text: string, apply: (color: string | null) => void): Tint => {
      let result: Tint;
      const update = () => {
        const opacity = Number(result.opacity.value);
        apply(opacity > 0 ? join(result.color.value, opacity) : null);
      };
      result = {
        color: input('color', {'aria-label': `${text}: colour`}, update),
        opacity: input('range', {min: '0', max: '1', step: '0.05', 'aria-label': `${text}: opacity`, title: 'Opacity'}, update),
      };
      field(name, text, result.color, result.opacity);
      return result;
    };
    this.visible_ = tint('visible', 'Visible', (color) => this.lineOfSight_?.setColor(color ?? join(this.visible_.color.value, 0)));
    this.hidden_ = tint('hidden', 'Hidden', (color) => this.lineOfSight_?.setHiddenColor(color));
    this.hidden_.color.value = HIDDEN_COLOR;

    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = 'Reset';
    reset.title = 'Put the eye back into the middle of the view';
    reset.addEventListener('click', () => this.reset());
    this.panel_.append(reset);
    element.append(toggle, this.panel_);
  }

  /** The eye; `null` until it was switched on for the first time, unless one was given. */
  getLineOfSight(): LineOfSight | null {
    return this.lineOfSight_;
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
      if (!this.lineOfSight_) {
        const {position, base, range} = this.placement_(map);
        this.lineOfSight_ = new LineOfSight({position, base, range, maxRange: this.maxRange_});
      } else if (!this.isInView_(map, this.lineOfSight_)) {
        // one left behind somewhere else comes along
        const {position, base} = this.placement_(map);
        this.lineOfSight_.setPosition(position, base);
      }
      this.lineOfSight_.on('propertychange', this.refresh_);
      map.setLineOfSight(this.lineOfSight_);
      this.drag_ = new DragLineOfSight({lineOfSight: this.lineOfSight_});
      map.addInteraction(this.drag_);
      this.showValues_();
    } else {
      this.lineOfSight_!.un('propertychange', this.refresh_);
      map.removeInteraction(this.drag_!);
      this.drag_ = null;
      if (map.getLineOfSight() === this.lineOfSight_) map.setLineOfSight(null);
    }
    this.button_.setAttribute('aria-pressed', String(enabled));
    this.panel_.hidden = !enabled;
  }

  /** Puts the eye back onto what is in the middle of the view, with a range fitting the zoom. */
  reset(): void {
    const map = this.getMap();
    if (!map?.getView().isDef() || !this.lineOfSight_) return;
    const {position, base, range} = this.placement_(map);
    this.lineOfSight_.setPosition(position, base);
    this.lineOfSight_.setHeight(1.7);
    this.lineOfSight_.setRange(range);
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

  /** On what is in the middle of the view, seeing about half of the width of the view around it. */
  private placement_(map: SpvMap): {position: number[]; base: number | null; range: number} {
    const view = map.getView();
    const size = map.getSize() ?? [800, 600];
    const surface = pickSurface(map, [size[0] / 2, size[1] / 2]);
    const position = surface?.position ?? view.getCenter()!.slice(0, 2);
    const width = (size[0] * view.getResolution()!) / getUnitsPerMeter(view.getProjection(), position);
    return {position, base: surface?.base ?? null, range: THREE.MathUtils.clamp(round(width / 2), 10, MAX_PLACED_RANGE)};
  }

  private isInView_(map: SpvMap, los: LineOfSight): boolean {
    const pixel = map.getView().getPixelForPosition(los.getEyePosition(map));
    const size = map.getSize() ?? [0, 0];
    return !!pixel && pixel[0] >= 0 && pixel[1] >= 0 && pixel[0] <= size[0] && pixel[1] <= size[1];
  }

  private showValues_(entered?: HTMLInputElement): void {
    const los = this.lineOfSight_;
    if (!los) return;
    // not under the fingers of someone typing
    const set = (input: HTMLInputElement, value: string) => {
      if (input === entered || document.activeElement !== input) input.value = value;
    };
    this.range_.max = String(los.getMaxRange());
    const height = los.getHeight();
    set(this.height_, String(Math.round(height * 10) / 10));
    const [low, high] = SLIDER_HEIGHTS;
    set(this.slider_, String(THREE.MathUtils.clamp(Math.log(height / low) / Math.log(high / low), 0, 1)));
    set(this.range_, String(Math.round(los.getRange())));
    const [visible, opacity] = split(los.getColor());
    set(this.visible_.color, visible);
    set(this.visible_.opacity, String(opacity));
    const hidden = los.getHiddenColor();
    if (hidden !== null) set(this.hidden_.color, split(hidden)[0]);
    set(this.hidden_.opacity, String(hidden === null ? 0 : split(hidden)[1]));
  }
}
