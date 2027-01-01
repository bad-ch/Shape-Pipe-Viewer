import Control from './Control';
import type BaseLayer from '../layer/Base';
import type {LegendGroup, LegendSource} from '../source/legend';

export type LegendOptions = {
  className?: string;
  target?: HTMLElement | string;
  /** Heading of the panel (default `Legend`). */
  label?: string;
  /** Start with the panel closed. */
  collapsed?: boolean;
};

type Item = {layer: BaseLayer; title: string; legend: Promise<LegendGroup[]>};

function textElement(tag: string, className: string, text: string): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/**
 * `spv/control/Legend` – the legend graphics of all visible layers whose source has `getLegend()` (the ArcGIS sources),
 * top-most layer first. A layer is headed by its `title` property.
 */
export default class Legend extends Control {
  private body_: HTMLDivElement;
  private button_: HTMLButtonElement;
  private items_: Item[] = [];

  constructor(options: LegendOptions = {}) {
    const element = document.createElement('div');
    element.className = `${options.className ?? 'spv-legend'} spv-unselectable spv-control`;
    super({element, target: options.target});
    element.style.display = 'none';
    this.button_ = document.createElement('button');
    this.button_.type = 'button';
    this.button_.textContent = options.label ?? 'Legend';
    this.button_.addEventListener('click', () => this.setCollapsed(!this.getCollapsed()));
    this.body_ = document.createElement('div');
    this.body_.className = 'spv-legend-body';
    element.append(this.button_, this.body_);
    this.setCollapsed(!!options.collapsed);
    this.render = () => this.update_();
  }

  getCollapsed(): boolean {
    return !!this.body_.hidden;
  }

  setCollapsed(collapsed: boolean): void {
    this.body_.hidden = collapsed;
    this.button_.setAttribute('aria-expanded', String(!collapsed));
  }

  private update_(): void {
    const map = this.getMap();
    if (!map) return;
    const items: Item[] = [];
    for (const layer of [...map.getAllLayers()].reverse()) {
      if (!layer.getVisible()) continue;
      const source = (layer as any).getSource?.() as Partial<LegendSource> | null | undefined;
      if (typeof source?.getLegend !== 'function') continue;
      const legend = source.getLegend();
      items.push({layer, title: layer.get('title') ?? '', legend});
    }
    const previous = this.items_;
    if (items.length === previous.length && items.every((item, i) => item.layer === previous[i].layer && item.legend === previous[i].legend && item.title === previous[i].title)) return;
    this.items_ = items;
    this.element.style.display = items.length ? '' : 'none';
    this.body_.replaceChildren(...items.map((item) => this.section_(item)));
  }

  private section_(item: Item): HTMLElement {
    const section = document.createElement('section');
    const heading = item.title ? textElement('h4', '', item.title) : null;
    const status = textElement('p', 'spv-legend-status', 'loading…');
    section.append(...(heading ? [heading, status] : [status]));
    item.legend.then(
      (groups) => {
        status.remove();
        if (!groups.length) section.append(textElement('p', 'spv-legend-status', 'no legend'));
        for (const group of groups) {
          // one symbol without label stands for its whole layer: no heading, the name goes next to the symbol
          const lone = group.entries.length === 1 && !group.entries[0].label;
          let loneLabel = group.title;
          if (lone && groups.length === 1 && item.title) {
            loneLabel = item.title;
            heading?.remove();
          } else if (!lone && group.title && (groups.length > 1 || group.title !== item.title)) {
            section.append(textElement('h5', '', group.title));
          }
          const list = document.createElement('ul');
          for (const entry of group.entries) {
            const row = document.createElement('li');
            const symbol = document.createElement('img');
            symbol.src = entry.image;
            symbol.width = entry.width;
            symbol.height = entry.height;
            symbol.alt = '';
            row.append(symbol, textElement('span', '', lone ? loneLabel : entry.label));
            list.append(row);
          }
          section.append(list);
        }
      },
      (error) => {
        status.textContent = 'legend not available';
        console.warn('Legend: loading failed', error);
      },
    );
    return section;
  }
}
