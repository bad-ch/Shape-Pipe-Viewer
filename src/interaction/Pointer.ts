import type MapBrowserEvent from '../MapBrowserEvent';
import Interaction, {type InteractionOptions} from './Interaction';

export type PointerOptions = InteractionOptions & {
  handleDownEvent?: (e: MapBrowserEvent<any>) => boolean;
  handleDragEvent?: (e: MapBrowserEvent<any>) => void;
  handleMoveEvent?: (e: MapBrowserEvent<any>) => void;
  handleUpEvent?: (e: MapBrowserEvent<any>) => boolean;
  stopDown?: (handled: boolean) => boolean;
};

/** `spv/interaction/Pointer`: down → drag → up sequences with tracking of multiple pointers. */
export default class PointerInteraction extends Interaction {
  protected handlingDownUpSequence = false;
  protected targetPointers: PointerEvent[] = [];
  private pointerMap_: Record<string, PointerEvent> = {};

  constructor(options: PointerOptions = {}) {
    super(options);
    if (options.handleDownEvent) this.handleDownEvent = options.handleDownEvent;
    if (options.handleDragEvent) this.handleDragEvent = options.handleDragEvent;
    if (options.handleMoveEvent) this.handleMoveEvent = options.handleMoveEvent;
    if (options.handleUpEvent) this.handleUpEvent = options.handleUpEvent;
    if (options.stopDown) this.stopDown = options.stopDown;
  }

  handleDownEvent(_e: MapBrowserEvent<any>): boolean {
    return false;
  }
  handleDragEvent(_e: MapBrowserEvent<any>): void {}
  handleMoveEvent(_e: MapBrowserEvent<any>): void {}
  handleUpEvent(_e: MapBrowserEvent<any>): boolean {
    return false;
  }
  stopDown(handled: boolean): boolean {
    return handled;
  }

  getPointerCount(): number {
    return this.targetPointers.length;
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (!(e.originalEvent as any).pointerId && e.type !== 'pointerdown' && e.type !== 'pointermove' && e.type !== 'pointerdrag' && e.type !== 'pointerup') {
      return true;
    }
    if (!['pointerdown', 'pointermove', 'pointerdrag', 'pointerup', 'pointercancel'].includes(e.type)) {
      return true;
    }
    let stopEvent = false;
    this.updateTrackedPointers_(e);
    if (this.handlingDownUpSequence) {
      if (e.type === 'pointerdrag') {
        this.handleDragEvent(e);
        e.originalEvent.preventDefault();
      } else if (e.type === 'pointerup' || e.type === 'pointercancel') {
        const handledUp = this.handleUpEvent(e);
        this.handlingDownUpSequence = handledUp && this.targetPointers.length > 0;
      }
    } else {
      if (e.type === 'pointerdown') {
        const handled = this.handleDownEvent(e);
        this.handlingDownUpSequence = handled;
        stopEvent = this.stopDown(handled);
      } else if (e.type === 'pointermove') {
        this.handleMoveEvent(e);
      }
    }
    return !stopEvent;
  }

  private updateTrackedPointers_(e: MapBrowserEvent<any>): void {
    const ev = e.originalEvent as PointerEvent;
    const id = String(ev.pointerId);
    if (e.type === 'pointerup' || e.type === 'pointercancel') {
      delete this.pointerMap_[id];
    } else if (e.type === 'pointerdown' || id in this.pointerMap_) {
      this.pointerMap_[id] = ev;
    }
    this.targetPointers = Object.values(this.pointerMap_);
  }
}

export function centroid(pointers: PointerEvent[]): number[] {
  const n = pointers.length || 1;
  let x = 0;
  let y = 0;
  for (const p of pointers) {
    x += p.clientX;
    y += p.clientY;
  }
  return [x / n, y / n];
}
