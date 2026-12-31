import type MapBrowserEvent from '../MapBrowserEvent';
import {targetNotEditable, type Condition} from '../events/condition';
import Interaction, {zoomByDelta} from './Interaction';

export type KeyboardZoomOptions = {condition?: Condition; duration?: number; delta?: number};

/** `spv/interaction/KeyboardZoom` – `+` / `-` keys. */
export default class KeyboardZoom extends Interaction {
  private condition_: Condition;
  private duration_: number;
  private delta_: number;

  constructor(options: KeyboardZoomOptions = {}) {
    super();
    this.condition_ = options.condition ?? targetNotEditable;
    this.duration_ = options.duration ?? 100;
    this.delta_ = options.delta ?? 1;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (e.type !== 'keydown' || !this.condition_(e)) return true;
    const ev = e.originalEvent as KeyboardEvent;
    if (ev.ctrlKey || ev.metaKey) return true;
    if (ev.key === '+' || ev.key === '=' || ev.key === '-' || ev.key === '_') {
      zoomByDelta(e.map, ev.key === '+' || ev.key === '=' ? this.delta_ : -this.delta_, null, this.duration_);
      e.preventDefault();
      return false;
    }
    return true;
  }
}
