import type SpvMap from '../Map';

export type HeightHandleCallbacks = {
  /** The grip was pressed; `false` refuses the drag. */
  start: () => boolean;
  /** Screen distance of the pointer from where the grip was pressed. */
  drag: (dx: number, dy: number) => void;
  end: (cancelled: boolean) => void;
  /** A height was typed. */
  set: (height: number) => void;
};

/** The height control beside a vertex: a grip to drag up and down and a field to type the height. */
export default class HeightHandle {
  private map_: SpvMap | null = null;
  private element_: HTMLElement | null = null;
  private input_: HTMLInputElement | null = null;
  private note_: HTMLElement | null = null;
  private down_: number[] | null = null;

  constructor(private readonly callbacks_: HeightHandleCallbacks) {}

  setMap(map: SpvMap | null): void {
    this.element_?.remove();
    this.element_ = null;
    this.down_ = null;
    this.map_ = map;
  }

  hide(): void {
    if (this.element_) this.element_.hidden = true;
  }

  /**
   * Beside the vertex at `pixel`. `height` is its Z, `above` how far it is above the ground (below if negative,
   * `undefined` if unknown).
   */
  show(pixel: number[], height: number, above?: number): void {
    const element = this.element_?.isConnected ? this.element_ : this.create_();
    if (!element) return;
    element.hidden = false;
    element.style.left = `${Math.round(pixel[0]) + 16}px`;
    element.style.top = `${Math.round(pixel[1]) - 40}px`;
    // not while somebody types in it
    if (element.ownerDocument.activeElement !== this.input_) this.input_!.value = String(Math.round(height * 10) / 10);
    this.note_!.textContent = above === undefined ? '' : Math.abs(above) < 0.5 ? 'on the ground' : `${Math.round(Math.abs(above))} m ${above < 0 ? 'under' : 'above'} ground`;
  }

  private create_(): HTMLElement | null {
    // there is no container without a target
    const container = this.map_?.getOverlayContainerStopEvent();
    if (!container) return null;
    this.element_?.remove();
    const element = document.createElement('div');
    element.className = 'spv-height';
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.textContent = '↕';
    grip.title = 'Drag up or down to change the height';
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '1';
    input.setAttribute('aria-label', 'Height of the vertex in metres');
    const note = document.createElement('small');
    element.append(grip, input, 'm', note);
    container.appendChild(element);

    input.addEventListener('change', () => input.value !== '' && this.callbacks_.set(Number(input.value)));
    const end = (e: PointerEvent, cancelled: boolean) => {
      if (!this.down_) return;
      this.down_ = null;
      if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
      this.callbacks_.end(cancelled);
    };
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.callbacks_.start()) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      this.down_ = [e.clientX, e.clientY];
    });
    grip.addEventListener('pointermove', (e) => this.down_ && this.callbacks_.drag(e.clientX - this.down_[0], e.clientY - this.down_[1]));
    grip.addEventListener('pointerup', (e) => end(e, false));
    grip.addEventListener('pointercancel', (e) => end(e, true));

    this.input_ = input;
    this.note_ = note;
    return (this.element_ = element);
  }
}
