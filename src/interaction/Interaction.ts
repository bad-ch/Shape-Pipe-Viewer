import BaseObject from '../Object';
import type MapBrowserEvent from '../MapBrowserEvent';
import type SpvMap from '../Map';

export type InteractionOptions = {handleEvent?: (e: MapBrowserEvent<any>) => boolean};

/** `spv/interaction/Interaction` */
export default class Interaction extends BaseObject {
  private map_: SpvMap | null = null;
  private handleEvent_?: (e: MapBrowserEvent<any>) => boolean;

  constructor(options: InteractionOptions = {}) {
    super();
    this.handleEvent_ = options.handleEvent;
    this.setActive(true);
  }

  getActive(): boolean {
    return this.get('active');
  }
  setActive(active: boolean): void {
    this.set('active', active);
  }
  getMap(): SpvMap | null {
    return this.map_;
  }
  setMap(map: SpvMap | null): void {
    this.map_ = map;
  }

  /** Return `false` to stop the event from reaching other interactions. */
  handleEvent(e: MapBrowserEvent<any>): boolean {
    return this.handleEvent_ ? this.handleEvent_(e) : true;
  }
}

/** Zooms the map's view by `delta` zoom levels around the pixel/ground point `anchor`. */
export function zoomByDelta(map: SpvMap, delta: number, anchor?: number[] | null, duration = 250): void {
  const view = map.getView();
  if (!view.isDef()) return;
  const resolution = view.getResolution()!;
  const newResolution = view.getConstrainedResolution(resolution * Math.pow(2, -delta), delta > 0 ? -1 : 1);
  view.cancelAnimations();
  view.animate({resolution: newResolution, anchor: anchor ?? undefined, duration, easing: easeOutCubic});
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
