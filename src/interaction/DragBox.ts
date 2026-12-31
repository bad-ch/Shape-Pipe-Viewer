import BaseEvent from '../events/Event';
import type MapBrowserEvent from '../MapBrowserEvent';
import {shiftKeyOnly, primaryAction, all, type Condition} from '../events/condition';
import type {Extent} from '../extent';
import {boundingExtent} from '../extent';
import PointerInteraction from './Pointer';

export type DragBoxOptions = {
  className?: string;
  condition?: Condition;
  /** Minimum squared diagonal (px²) of the box to trigger `boxend` (default 64). */
  minArea?: number;
  onBoxEnd?: (e: DragBoxEvent) => void;
};

export class DragBoxEvent extends BaseEvent {
  coordinate: number[];
  mapBrowserEvent: MapBrowserEvent<any>;
  startPixel: number[];
  endPixel: number[];

  constructor(type: string, mapBrowserEvent: MapBrowserEvent<any>, startPixel: number[], endPixel: number[]) {
    super(type);
    this.coordinate = mapBrowserEvent.coordinate;
    this.mapBrowserEvent = mapBrowserEvent;
    this.startPixel = startPixel;
    this.endPixel = endPixel;
  }

  /** Ground extent of the box (corner rays intersected with the terrain). */
  getExtent(): Extent | null {
    const {startPixel: s, endPixel: p, mapBrowserEvent: e} = this;
    const pts = [s, [p[0], s[1]], p, [s[0], p[1]]].map((px) => e.map.getCoordinateFromPixel(px)).filter((c): c is number[] => !!c);
    return pts.length ? boundingExtent(pts) : null;
  }
}

/** `spv/interaction/DragBox` – draws a screen-space box; `boxend` is dispatched when released. */
export default class DragBox extends PointerInteraction {
  protected condition_: Condition;
  protected minArea_: number;
  protected startPixel_: number[] | null = null;
  protected box_: HTMLElement | null = null;
  protected className_: string;
  protected onBoxEnd_?: (e: DragBoxEvent) => void;

  constructor(options: DragBoxOptions = {}) {
    super({stopDown: (h) => h});
    this.className_ = options.className ?? 'spv-dragbox';
    this.condition_ = options.condition ?? all(shiftKeyOnly, primaryAction);
    this.minArea_ = options.minArea ?? 64;
    this.onBoxEnd_ = options.onBoxEnd;
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    if (!this.condition_(e)) return false;
    this.startPixel_ = e.pixel;
    this.box_ = document.createElement('div');
    this.box_.className = this.className_;
    e.map.getOverlayContainer().appendChild(this.box_);
    this.updateBox_(e.pixel);
    this.dispatchEvent(new DragBoxEvent('boxstart', e, e.pixel, e.pixel));
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    this.updateBox_(e.pixel);
    this.dispatchEvent(new DragBoxEvent('boxdrag', e, this.startPixel_!, e.pixel));
  }

  override handleUpEvent(e: MapBrowserEvent<any>): boolean {
    this.box_?.remove();
    this.box_ = null;
    const start = this.startPixel_;
    this.startPixel_ = null;
    if (start) {
      const dx = e.pixel[0] - start[0];
      const dy = e.pixel[1] - start[1];
      if (dx * dx + dy * dy >= this.minArea_) {
        const evt = new DragBoxEvent('boxend', e, start, e.pixel);
        this.onBoxEnd(evt);
        this.onBoxEnd_?.(evt);
        this.dispatchEvent(evt);
      } else {
        this.dispatchEvent(new DragBoxEvent('boxcancel', e, start, e.pixel));
      }
    }
    return false;
  }

  protected onBoxEnd(_e: DragBoxEvent): void {}

  private updateBox_(pixel: number[]): void {
    const s = this.startPixel_!;
    const box = this.box_!;
    box.style.left = Math.min(s[0], pixel[0]) + 'px';
    box.style.top = Math.min(s[1], pixel[1]) + 'px';
    box.style.width = Math.abs(pixel[0] - s[0]) + 'px';
    box.style.height = Math.abs(pixel[1] - s[1]) + 'px';
  }
}
