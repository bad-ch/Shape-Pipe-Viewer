// UI of the feature selection example: tool switch, statistics, list of the selected features and hover tooltip.
import type Feature from 'spv/Feature';
import {landCover} from './wfs-common';
import {areaOf, type FeatureSelection} from './selection';

export type Tool = 'click' | 'box';

export type PanelActions = {
  setTool(tool: Tool): void;
  /** Highlight a feature on the map (`null`: none). */
  highlight(feature: Feature | null): void;
  zoomTo(features: Feature[]): void;
  download(features: Feature[]): void;
};

/** Rows rendered in the list, larger selections are summarised. */
const MAX_ROWS = 200;

const ICONS = {
  click: '<path d="M5 3l14 7.5-6 1.5-3 6z"/>',
  box: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" /><rect x="8" y="8" width="8" height="8" rx="1"/>',
  zoom: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8v6M8 11h6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};

const icon = (name: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const CSS = `
.sel-panel{position:absolute;z-index:4;right:10px;top:44px;width:308px;max-height:calc(100% - 104px);display:flex;flex-direction:column;
  background:rgba(255,255,255,.93);backdrop-filter:blur(10px);border:1px solid rgba(15,35,60,.08);border-radius:14px;
  box-shadow:0 12px 34px rgba(10,30,55,.24),0 2px 6px rgba(10,30,55,.12);color:#16263a;font:13px/1.4 system-ui,sans-serif;overflow:hidden}
.sel-panel svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.sel-panel button{font:inherit;color:inherit;cursor:pointer;border:0;background:none;display:inline-flex;align-items:center;justify-content:center;gap:6px}
.sel-panel button:focus-visible{outline:2px solid #0a84d6;outline-offset:1px}
.sel-panel button:disabled{opacity:.4;cursor:default}
.sel-head{display:flex;align-items:center;justify-content:space-between;padding:13px 14px 10px}
.sel-head h4{margin:0;font-size:15px;letter-spacing:-.01em}
.sel-badge{min-width:26px;padding:1px 9px;border-radius:99px;background:#e6edf4;color:#5b6b7f;font-weight:700;text-align:center;font-variant-numeric:tabular-nums;transition:background .2s,color .2s}
.sel-badge.on{background:#0a84d6;color:#fff}
.sel-tools{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:0 14px 12px;padding:3px;background:#eef2f7;border-radius:10px}
.sel-panel .sel-tools button{padding:6px;border-radius:8px;color:#5b6b7f;font-weight:600}
.sel-panel .sel-tools button[aria-pressed=true]{background:#fff;color:#0a6fb5;box-shadow:0 1px 4px rgba(10,30,55,.16)}
.sel-empty{padding:4px 20px 18px;text-align:center;color:#5b6b7f}
.sel-empty svg{width:34px;height:34px;color:#9fb2c7;stroke-width:1.4;margin:6px 0}
.sel-empty p{margin:0 0 12px}
.sel-keys{display:grid;grid-template-columns:auto 1fr;gap:5px 10px;text-align:left;font-size:12px;margin:0}
.sel-keys dt{justify-self:end}.sel-keys dd{margin:0}
.sel-panel kbd{font:600 11px/1.6 system-ui,sans-serif;padding:0 5px;border:1px solid #d3dce6;border-bottom-width:2px;border-radius:5px;background:#fff;color:#33465c}
.sel-content{display:flex;flex-direction:column;min-height:0}
.sel-summary{padding:0 14px 10px;border-bottom:1px solid #e6ecf2}
.sel-total{font-size:24px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.sel-total small{font-size:12px;font-weight:500;color:#5b6b7f;margin-left:6px;letter-spacing:0}
.sel-bar{display:flex;gap:2px;height:8px;margin:6px 0 8px;border-radius:99px;overflow:hidden}
.sel-bar i{min-width:3px}
.sel-legend{display:flex;flex-wrap:wrap;gap:4px}
.sel-panel .sel-legend button{gap:5px;padding:2px 8px;border-radius:99px;background:#eef2f7;font-size:11px}
.sel-panel .sel-legend button:hover{background:#dcecf8}
.sel-swatch{width:10px;height:10px;border-radius:3px;flex:none;box-shadow:inset 0 0 0 1px rgba(0,0,0,.18)}
.sel-list{list-style:none;margin:0;padding:4px 6px;overflow:auto;min-height:60px}
.sel-list li{display:flex;align-items:center;border-radius:8px}
.sel-list li:hover,.sel-list li:focus-within{background:#eaf4fc}
.sel-panel .sel-item{flex:1;min-width:0;justify-content:flex-start;gap:9px;padding:6px 8px;text-align:left}
.sel-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sel-name small{display:block;color:#7b8a9c;font-size:11px}
.sel-area{font-variant-numeric:tabular-nums;color:#43566d;font-size:12px}
.sel-panel .sel-remove{width:26px;height:26px;margin-right:4px;border-radius:6px;color:#8a99ab;opacity:0}
.sel-list li:hover .sel-remove,.sel-panel .sel-remove:focus-visible{opacity:1}
.sel-panel .sel-remove:hover{background:#fde8e8;color:#c22f2f}
.sel-more{padding:6px 8px;color:#7b8a9c;font-size:12px;text-align:center}
.sel-actions{display:grid;grid-template-columns:1fr 1fr auto;gap:6px;padding:10px 14px 12px;border-top:1px solid #e6ecf2}
.sel-panel .sel-actions button{padding:7px 10px;border-radius:8px;background:#eef2f7;font-weight:600}
.sel-panel .sel-actions button:hover{background:#dfe8f1}
.sel-panel .sel-actions .primary{background:#0a84d6;color:#fff}
.sel-panel .sel-actions .primary:hover{background:#0873bb}
.sel-tip{position:absolute;z-index:6;left:0;top:0;display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:8px;background:rgba(16,30,48,.92);
  color:#fff;font:12px/1.35 system-ui,sans-serif;white-space:nowrap;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.28)}
.sel-tip small{display:block;color:#aebdd0}
.sel-panel [hidden],.sel-tip[hidden]{display:none}
@media (hover:none){.sel-panel .sel-remove{opacity:1}}
@media (max-width:760px){.sel-panel{top:auto;bottom:40px;left:10px;width:auto;max-height:42%}}
`;

export function formatArea(m2: number): string {
  if (m2 >= 1e4) return `${(m2 / 1e4).toLocaleString('en', {maximumFractionDigits: 2})} ha`;
  return `${Math.round(m2).toLocaleString('en')} m²`;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function swatch(color: string): HTMLElement {
  const el = element('span', 'sel-swatch');
  el.style.background = color;
  return el;
}

/** Name (land cover class) and detail line of a feature. */
function describe(feature: Feature): {label: string; color: string; detail: string} {
  const {label, color} = landCover(feature.get('Art'));
  const egid = feature.get('GWR_EGID');
  return {label, color, detail: egid ? `EGID ${egid}` : `${feature.get('Kanton') ?? ''} · municipality ${feature.get('BFSNr') ?? '–'}`};
}

export class SelectionPanel {
  private badge_: HTMLElement;
  private tools_: HTMLButtonElement[];
  private empty_: HTMLElement;
  private content_: HTMLElement;
  private total_: HTMLElement;
  private bar_: HTMLElement;
  private legend_: HTMLElement;
  private list_: HTMLElement;
  private tip_: HTMLElement;
  private selection_: FeatureSelection;
  private actions_: PanelActions;

  constructor(host: HTMLElement, selection: FeatureSelection, actions: PanelActions) {
    this.selection_ = selection;
    this.actions_ = actions;
    const style = element('style', '', CSS);
    const panel = element('aside', 'sel-panel');
    panel.setAttribute('aria-label', 'Feature selection');
    panel.innerHTML = `
      <div class="sel-head"><h4>Selection</h4><span class="sel-badge" role="status">0</span></div>
      <div class="sel-tools" role="group" aria-label="Selection tool">
        <button type="button" data-tool="click" title="Click features (V)">${icon('click')}Click</button>
        <button type="button" data-tool="box" title="Drag a box (B)">${icon('box')}Box</button>
      </div>
      <div class="sel-empty">
        ${icon('click')}
        <p>Click a land cover polygon on the map to select it.</p>
        <dl class="sel-keys">
          <dt><kbd>Shift</kbd> click</dt><dd>add or remove a feature</dd>
          <dt><kbd>Ctrl</kbd> drag</dt><dd>add all features in a box</dd>
          <dt><kbd>B</kbd> / <kbd>V</kbd></dt><dd>box / click tool</dd>
          <dt><kbd>Esc</kbd></dt><dd>clear the selection</dd>
        </dl>
      </div>
      <div class="sel-content" hidden>
        <div class="sel-summary"><div class="sel-total"></div><div class="sel-bar"></div><div class="sel-legend"></div></div>
        <ul class="sel-list"></ul>
        <div class="sel-actions">
          <button type="button" class="primary" data-action="zoom">${icon('zoom')}Zoom to</button>
          <button type="button" data-action="download">${icon('download')}GeoJSON</button>
          <button type="button" data-action="clear" title="Clear selection (Esc)" aria-label="Clear selection">${icon('trash')}</button>
        </div>
      </div>`;
    this.tip_ = element('div', 'sel-tip');
    this.tip_.hidden = true;
    host.append(style, panel, this.tip_);

    const find = <T extends Element = HTMLElement>(selector: string) => panel.querySelector(selector) as unknown as T;
    this.badge_ = find('.sel-badge');
    this.empty_ = find('.sel-empty');
    this.content_ = find('.sel-content');
    this.total_ = find('.sel-total');
    this.bar_ = find('.sel-bar');
    this.legend_ = find('.sel-legend');
    this.list_ = find('.sel-list');
    this.tools_ = [...panel.querySelectorAll<HTMLButtonElement>('[data-tool]')];
    for (const b of this.tools_) b.addEventListener('click', () => actions.setTool(b.dataset.tool as Tool));
    find('[data-action=zoom]').addEventListener('click', () => actions.zoomTo(selection.getArray()));
    find('[data-action=download]').addEventListener('click', () => actions.download(selection.getArray()));
    find('[data-action=clear]').addEventListener('click', () => selection.clear());
    selection.onChange(() => this.render_());
  }

  showTool(tool: Tool): void {
    for (const b of this.tools_) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
  }

  showTooltip(feature: Feature | null, pixel?: number[]): void {
    this.tip_.hidden = !feature || !pixel;
    if (!feature || !pixel) return;
    const {label, color} = describe(feature);
    const text = element('div', '', label);
    text.append(element('small', '', `${formatArea(areaOf(feature))}${this.selection_.has(feature) ? ' · selected' : ''}`));
    this.tip_.replaceChildren(swatch(color), text);
    this.tip_.style.transform = `translate(${pixel[0] + 16}px, ${pixel[1] + 16}px)`;
  }

  private render_(): void {
    const features = this.selection_.getArray();
    this.badge_.textContent = String(features.length);
    this.badge_.classList.toggle('on', features.length > 0);
    this.empty_.hidden = features.length > 0;
    this.content_.hidden = features.length === 0;

    // one entry per land cover class, largest area first
    const classes = new Map<string, {color: string; area: number; features: Feature[]}>();
    for (const f of features) {
      const {label, color} = describe(f);
      let c = classes.get(label);
      if (!c) classes.set(label, (c = {color, area: 0, features: []}));
      c.area += areaOf(f);
      c.features.push(f);
    }
    const sorted = [...classes].sort((a, b) => b[1].area - a[1].area);

    this.total_.textContent = formatArea(features.reduce((sum, f) => sum + areaOf(f), 0));
    this.total_.append(element('small', '', `total area of ${features.length} feature${features.length === 1 ? '' : 's'}`));
    this.bar_.replaceChildren(
      ...sorted.map(([label, c]) => {
        const part = element('i');
        part.title = `${label}: ${formatArea(c.area)}`;
        part.style.cssText = `flex:${c.area} 1 0;background:${c.color}`;
        return part;
      }),
    );
    this.legend_.replaceChildren(
      ...sorted.map(([label, c]) => {
        const chip = element('button');
        chip.type = 'button';
        chip.title = `Keep only “${label}”`;
        chip.append(swatch(c.color), `${label} ${c.features.length}`);
        chip.addEventListener('click', () => this.selection_.set(c.features));
        return chip;
      }),
    );

    // most recently selected first
    const rows = features.reverse().slice(0, MAX_ROWS).map((f) => this.row_(f));
    if (features.length > MAX_ROWS) rows.push(element('li', 'sel-more', `+ ${features.length - MAX_ROWS} more`));
    this.list_.replaceChildren(...rows);
  }

  private row_(feature: Feature): HTMLElement {
    const {label, color, detail} = describe(feature);
    const row = element('li');
    const item = element('button', 'sel-item');
    item.type = 'button';
    item.title = 'Zoom to this feature';
    const name = element('span', 'sel-name', label);
    name.append(element('small', '', detail));
    item.append(swatch(color), name, element('span', 'sel-area', formatArea(areaOf(feature))));
    item.addEventListener('click', () => this.actions_.zoomTo([feature]));

    const remove = element('button', 'sel-remove');
    remove.type = 'button';
    remove.innerHTML = icon('close');
    remove.setAttribute('aria-label', `Remove ${label} from the selection`);
    remove.addEventListener('click', () => {
      this.actions_.highlight(null);
      this.selection_.remove(feature);
    });

    row.append(item, remove);
    row.addEventListener('pointerenter', () => this.actions_.highlight(feature));
    row.addEventListener('pointerleave', () => this.actions_.highlight(null));
    return row;
  }
}
