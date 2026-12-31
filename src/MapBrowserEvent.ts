import BaseEvent from './events/Event';
import type {Coordinate} from './extent';
import type SpvMap from './Map';

/** Map events and `spv/MapBrowserEvent`. */
export default class MapBrowserEvent<E extends Event = PointerEvent | MouseEvent | WheelEvent | KeyboardEvent> extends BaseEvent {
  map: SpvMap;
  originalEvent: E;
  pixel: number[];
  /** Where the pointer is; `pixel` and `coordinate` may be moved by the `Snap` interaction. */
  readonly originalPixel: number[];
  dragging: boolean;
  /** Pointer that started the sequence etc. (pointer events only) */
  activePointers: PointerEvent[] = [];
  private coordinate_: Coordinate | null | undefined;
  private coordinate3D_: number[] | null | undefined;

  constructor(type: string, map: SpvMap, originalEvent: E, dragging = false, pixel?: number[]) {
    super(type);
    this.map = map;
    this.originalEvent = originalEvent;
    this.dragging = dragging;
    this.pixel = pixel ?? map.getEventPixel(originalEvent as unknown as MouseEvent);
    this.originalPixel = this.pixel;
  }

  /** Ground coordinate `[x, y]` under the pointer (terrain surface when available). */
  get coordinate(): Coordinate {
    if (this.coordinate_ === undefined) {
      this.coordinate_ = this.map.getCoordinateFromPixel(this.pixel);
    }
    return this.coordinate_ as Coordinate;
  }
  set coordinate(c: Coordinate) {
    this.coordinate_ = c;
  }

  /** `[x, y, height]` under the pointer or `null` above the horizon. */
  get coordinate3D(): number[] | null {
    if (this.coordinate3D_ === undefined) {
      this.coordinate3D_ = this.map.getCoordinateFromPixel3D(this.pixel);
    }
    return this.coordinate3D_;
  }

  override preventDefault(): void {
    super.preventDefault();
    this.originalEvent.preventDefault?.();
  }

  override stopPropagation(): void {
    super.stopPropagation();
    this.originalEvent.stopPropagation?.();
  }
}

export const MapBrowserEventType = {
  SINGLECLICK: 'singleclick',
  CLICK: 'click',
  DBLCLICK: 'dblclick',
  POINTERDRAG: 'pointerdrag',
  POINTERMOVE: 'pointermove',
  POINTERDOWN: 'pointerdown',
  POINTERUP: 'pointerup',
  POINTEROVER: 'pointerover',
  POINTEROUT: 'pointerout',
  POINTERENTER: 'pointerenter',
  POINTERLEAVE: 'pointerleave',
  POINTERCANCEL: 'pointercancel',
} as const;

export class MapEvent extends BaseEvent {
  map: SpvMap;
  frameState: any;
  constructor(type: string, map: SpvMap, frameState?: any) {
    super(type);
    this.map = map;
    this.frameState = frameState;
  }
}
