import type MapBrowserEvent from '../MapBrowserEvent';
import Interaction, {zoomByDelta} from './Interaction';

export type DoubleClickZoomOptions = {duration?: number; delta?: number};

/** `spv/interaction/DoubleClickZoom` */
export default class DoubleClickZoom extends Interaction {
  private duration_: number;
  private delta_: number;

  constructor(options: DoubleClickZoomOptions = {}) {
    super();
    this.delta_ = options.delta ?? 1;
    this.duration_ = options.duration ?? 250;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (e.type !== 'dblclick') return true;
    const shift = (e.originalEvent as MouseEvent).shiftKey;
    zoomByDelta(e.map, shift ? -this.delta_ : this.delta_, e.coordinate3D, this.duration_);
    e.preventDefault();
    return false;
  }
}
