// The small tool panel of the Draw / Modify / Select / Snap examples, at the top right of the map.
import type SpvMap from 'spv/Map';

const CSS = `
.tools{position:absolute;right:.5em;top:3em;width:210px;box-sizing:border-box;padding:8px 10px;background:rgba(255,255,255,.93);border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.25);color:#222;font:12px/1.4 system-ui,sans-serif}
.tools .row{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}
.tools button{font:inherit;padding:3px 8px;border:1px solid #b8c2cc;border-radius:4px;background:#fff;cursor:pointer}
.tools button[aria-pressed=true]{background:#0a6fb5;border-color:#0a6fb5;color:#fff}
.tools label{display:flex;align-items:center;gap:5px;cursor:pointer}
.tools input{margin:0}
.tools .note{color:#555;margin:6px 0 0}
.tools .status{font-weight:600;margin:6px 0 0}
`;

export class Toolbar {
  private element_ = document.createElement('div');

  constructor(map: SpvMap) {
    this.element_.className = 'tools';
    const style = document.createElement('style');
    style.textContent = CSS;
    // events on this container do not reach the map
    map.getOverlayContainerStopEvent().append(style, this.element_);
  }

  private row_(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'row';
    this.element_.append(row);
    return row;
  }

  /** Buttons of which one is pressed; returns a function which presses another one. */
  choice<T extends string>(options: Record<T, string>, initial: T, onChoose: (value: T) => void): (value: T) => void {
    const row = this.row_();
    const buttons = new Map<T, HTMLButtonElement>();
    const press = (value: T) => {
      for (const [v, button] of buttons) button.setAttribute('aria-pressed', String(v === value));
      onChoose(value);
    };
    for (const value of Object.keys(options) as T[]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = options[value];
      button.addEventListener('click', () => press(value));
      buttons.set(value, button);
      row.append(button);
    }
    press(initial);
    return press;
  }

  actions(actions: Record<string, () => void>): void {
    const row = this.row_();
    for (const [label, action] of Object.entries(actions)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', action);
      row.append(button);
    }
  }

  toggle(label: string, checked: boolean, onChange: (checked: boolean) => void): void {
    const element = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    element.append(input, label);
    this.row_().append(element);
    onChange(checked);
  }

  /** A line of text; returns a function which changes it. */
  text(className: 'note' | 'status', initial = ''): (text: string) => void {
    const element = document.createElement('div');
    element.className = className;
    element.textContent = initial;
    this.element_.append(element);
    return (text) => (element.textContent = text);
  }
}

/** Keys pressed while not typing into a field. */
export function onKeys(keys: Record<string, () => void>): void {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.('input,select,textarea')) return;
    const action = keys[e.key];
    if (!action) return;
    action();
    e.preventDefault();
  });
}
