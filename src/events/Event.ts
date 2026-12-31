export default class BaseEvent {
  type: string;
  target: any = null;
  propagationStopped = false;
  defaultPrevented = false;

  constructor(type: string) {
    this.type = type;
  }

  preventDefault(): void {
    this.defaultPrevented = true;
  }

  stopPropagation(): void {
    this.propagationStopped = true;
  }
}

export function stopPropagation(evt: {stopPropagation(): void}): void {
  evt.stopPropagation();
}

export function preventDefault(evt: {preventDefault(): void}): void {
  evt.preventDefault();
}
