import type MapBrowserEvent from '../MapBrowserEvent';

export type Condition = (e: MapBrowserEvent<any>) => boolean;

export const always: Condition = () => true;
export const never: Condition = () => false;
/** A click that is not the first of a double click. */
/** Without the delay of `singleClick`, also for each of two clicks in quick succession. */
export const click: Condition = (e) => e.type === 'click';
export const singleClick: Condition = (e) => e.type === 'singleclick';
/** A moving pointer which is not dragging, for hover effects. */
export const pointerMove: Condition = (e) => e.type === 'pointermove';
export const doubleClick: Condition = (e) => e.type === 'dblclick';
export const noModifierKeys: Condition = (e) => !e.originalEvent.altKey && !e.originalEvent.ctrlKey && !e.originalEvent.metaKey && !e.originalEvent.shiftKey;
export const shiftKeyOnly: Condition = (e) => !e.originalEvent.altKey && !(e.originalEvent.metaKey || e.originalEvent.ctrlKey) && e.originalEvent.shiftKey;
export const altKeyOnly: Condition = (e) => e.originalEvent.altKey && !(e.originalEvent.metaKey || e.originalEvent.ctrlKey) && !e.originalEvent.shiftKey;
export const altShiftKeysOnly: Condition = (e) => e.originalEvent.altKey && !(e.originalEvent.metaKey || e.originalEvent.ctrlKey) && e.originalEvent.shiftKey;
export const platformModifierKeyOnly: Condition = (e) => !e.originalEvent.altKey && (e.originalEvent.metaKey || e.originalEvent.ctrlKey) && !e.originalEvent.shiftKey;
/** Left mouse button, touch or pen contact. */
export const primaryAction: Condition = (e) => (e.originalEvent as PointerEvent).button === 0 || (e.originalEvent as PointerEvent).pointerType === 'touch';
export const mouseActionButton: Condition = (e) => (e.originalEvent as PointerEvent).button === 0;
export const mouseOnly: Condition = (e) => (e.originalEvent as PointerEvent).pointerType === 'mouse';
export const touchOnly: Condition = (e) => (e.originalEvent as PointerEvent).pointerType === 'touch';
export const middleButton: Condition = (e) => (e.originalEvent as PointerEvent).button === 1;
export const rightButton: Condition = (e) => (e.originalEvent as PointerEvent).button === 2;
export const targetNotEditable: Condition = (e) => {
  const t = e.originalEvent.target as HTMLElement | null;
  return !t || !/^(input|select|textarea)$/i.test(t.tagName || '');
};
export const all = (...conds: Condition[]): Condition => (e) => conds.every((c) => c(e));
export const any = (...conds: Condition[]): Condition => (e) => conds.some((c) => c(e));
