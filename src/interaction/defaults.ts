import Collection from '../Collection';
import DoubleClickZoom from './DoubleClickZoom';
import DragPan from './DragPan';
import DragRotate from './DragRotate';
import DragZoom from './DragZoom';
import type Interaction from './Interaction';
import KeyboardPan from './KeyboardPan';
import KeyboardZoom from './KeyboardZoom';
import MouseWheelZoom from './MouseWheelZoom';
import PinchZoom from './PinchZoom';

export type DefaultsOptions = {
  altShiftDragRotate?: boolean;
  doubleClickZoom?: boolean;
  keyboard?: boolean;
  mouseWheelZoom?: boolean;
  shiftDragZoom?: boolean;
  dragPan?: boolean;
  pinchZoom?: boolean;
  zoomDelta?: number;
  zoomDuration?: number;
};

/** `spv/interaction/defaults` – pan, wheel zoom, zoom box, double click, pinch, keyboard, rotate/tilt. */
export function defaults(options: DefaultsOptions = {}): Collection<Interaction> {
  const interactions: Interaction[] = [];
  const zoomDuration = options.zoomDuration;
  if (options.altShiftDragRotate !== false) interactions.push(new DragRotate());
  if (options.doubleClickZoom !== false) interactions.push(new DoubleClickZoom({delta: options.zoomDelta, duration: zoomDuration}));
  if (options.dragPan !== false) interactions.push(new DragPan());
  if (options.pinchZoom !== false) interactions.push(new PinchZoom());
  if (options.keyboard !== false) {
    interactions.push(new KeyboardPan());
    interactions.push(new KeyboardZoom({delta: options.zoomDelta, duration: zoomDuration}));
  }
  if (options.mouseWheelZoom !== false) interactions.push(new MouseWheelZoom({duration: zoomDuration}));
  if (options.shiftDragZoom !== false) interactions.push(new DragZoom({duration: zoomDuration}));
  return new Collection(interactions);
}

export default {defaults};
