import Control from './Control';
import type {MapEvent} from '../MapBrowserEvent';

export type AttributionOptions = {className?: string; target?: HTMLElement | string; label?: string};

/** `spv/control/Attribution` – collects the attributions of all visible layers' sources. */
export default class Attribution extends Control {
  private list_: HTMLUListElement;
  private text_ = '';

  constructor(options: AttributionOptions = {}) {
    const cls = options.className ?? 'spv-attribution';
    const element = document.createElement('div');
    element.className = `${cls} spv-unselectable spv-control`;
    super({element, target: options.target});
    this.render = (e) => this.render_(e);
    this.list_ = document.createElement('ul');
    element.appendChild(this.list_);
  }

  private render_(e: MapEvent): void {
    const map = this.getMap();
    if (!map) return;
    const texts: string[] = [];
    for (const layer of map.getAllLayers()) {
      if (!layer.getVisible()) continue;
      const source = (layer as any).getSource?.();
      const attr = source?.getAttributions?.();
      if (!attr) continue;
      const v = typeof attr === 'function' ? attr(e.frameState) : attr;
      for (const t of Array.isArray(v) ? v : [v]) if (t && !texts.includes(t)) texts.push(t);
    }
    const text = texts.join('\u0000');
    if (text !== this.text_) {
      this.text_ = text;
      this.list_.replaceChildren(
        ...texts.map((t) => {
          const li = document.createElement('li');
          li.innerHTML = t;
          return li;
        }),
      );
      this.element.style.display = texts.length ? '' : 'none';
    }
  }
}
