// UI of the vector editing example: tools, GeoJSON open/save, undo/redo, feature list and property editor.
// Everything that comes from a GeoJSON file is set as text, never as HTML.
import type Feature from 'spv/Feature';
import type {Measurement, Value} from './vector-edit-measure';

export type Tool = 'edit' | 'point' | 'line' | 'polygon';

export type PanelActions = {
  setTool(tool: Tool): void;
  finishSketch(): void;
  undo(): void;
  redo(): void;
  open(file: File): void;
  download(): void;
  select(feature: Feature): void;
  zoomTo(features: Feature[]): void;
  remove(feature: Feature): void;
  removeAll(): void;
  /** `undefined` removes the property. */
  setProperty(feature: Feature, key: string, value: unknown): void;
};

export type PanelState = {
  features: Feature[];
  selected: Feature | null;
  tool: Tool;
  hint: string;
  /** Whether the line or polygon being drawn has enough vertices to be finished. */
  canFinish: boolean;
  canUndo: boolean;
  canRedo: boolean;
};

export type MeasurementView = {
  title: string;
  value: Measurement;
  /** The DTM is still being read. */
  loading?: boolean;
  /** Ground distance (m) between the height samples behind the terrain values. */
  spacing?: number;
};

/** Rows rendered in the list, larger files are summarised. */
const MAX_ROWS = 200;

const ICONS = {
  edit: '<path d="M5 3l14 7.5-6 1.5-3 6z"/>',
  point: '<circle cx="12" cy="12" r="4"/>',
  line: '<path d="M5 19l5-11 5 6 4-9"/><circle cx="5" cy="19" r="1.5"/><circle cx="19" cy="5" r="1.5"/>',
  polygon: '<path d="M6 5l13 3-3 11-11-4z"/>',
  zoom: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8v6M8 11h6"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
};

const icon = (name: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const CSS = `
.edit-panel{position:absolute;z-index:4;right:10px;top:44px;width:308px;max-height:calc(100% - 104px);display:flex;flex-direction:column;
  background:rgba(255,255,255,.94);backdrop-filter:blur(10px);border-radius:12px;box-shadow:0 10px 30px rgba(10,30,55,.24);color:#16263a;font:13px/1.4 system-ui,sans-serif;overflow:hidden}
.edit-panel svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
.edit-panel button{font:inherit;color:inherit;cursor:pointer;border:0;border-radius:7px;background:#eef2f7;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 8px}
.edit-panel button:hover{background:#dfe8f1}
.edit-panel button:focus-visible,.edit-panel input:focus-visible{outline:2px solid #0a84d6;outline-offset:1px}
.edit-panel button:disabled{opacity:.4;cursor:default}
.edit-panel section{padding:10px 12px;border-bottom:1px solid #e6ecf2}
.edit-row{display:flex;gap:4px;flex-wrap:wrap}
.edit-row>button{flex:1}
.edit-tools button{flex-direction:column;gap:2px;font-size:11px;font-weight:600}
.edit-panel .edit-tools button[aria-pressed=true]{background:#0a84d6;color:#fff}
.edit-hint{margin:8px 0 0;font-size:12px;color:#5b6b7f}
.edit-panel .edit-finish{width:100%;margin-top:8px;background:#0a84d6;color:#fff;font-weight:600}
.edit-message{margin:8px 0 0;font-size:12px}
.edit-message.error{color:#b42323}
.edit-list{list-style:none;margin:0;padding:4px 6px;overflow:auto;min-height:56px;flex:1 1 140px;border-bottom:1px solid #e6ecf2}
.edit-list li{display:flex;align-items:center;gap:2px;border-radius:7px}
.edit-list li:hover{background:#eef5fb}
.edit-list li.on{background:#d9ecfa}
.edit-panel .edit-list button{background:none}
.edit-panel .edit-list .edit-item{flex:1;min-width:0;justify-content:flex-start;gap:8px;text-align:left}
.edit-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.edit-empty{padding:10px;color:#7b8a9c;text-align:center}
.edit-measure{flex:none}
.edit-measure h5{margin:0 0 4px;font-size:12px;color:#5b6b7f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.edit-measure table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.edit-measure th,.edit-measure td{padding:1px 0 1px 8px;text-align:right;white-space:nowrap}
.edit-measure th{font-weight:500;color:#5b6b7f}
.edit-measure th[scope=row]{padding-left:0;text-align:left}
.edit-measure td:last-child{font-weight:700}
.edit-measure small{display:block;margin-top:4px;color:#7b8a9c}
.edit-props{overflow:auto;flex:0 1 auto;min-height:0;max-height:38%}
.edit-props h5{margin:0 0 6px;font-size:12px;color:#5b6b7f}
.edit-prop{display:grid;grid-template-columns:82px 1fr auto;gap:5px;align-items:center;margin-bottom:4px}
.edit-prop span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.edit-panel input[type=text]{font:inherit;min-width:0;width:100%;box-sizing:border-box;padding:3px 6px;border:1px solid #d3dce6;border-radius:6px;background:#fff;color:inherit}
.edit-panel [hidden]{display:none}
@media (max-width:760px){.edit-panel{top:auto;bottom:40px;left:10px;width:auto;max-height:55%}}
`;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function button(html: string, title: string, onClick: () => void, className = ''): HTMLButtonElement {
  const b = element('button', className);
  b.type = 'button';
  b.innerHTML = html;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}

export function featureLabel(feature: Feature): string {
  return String(feature.get('name') ?? feature.getId() ?? feature.getGeometry()?.getType() ?? 'no geometry');
}

function iconOf(feature: Feature): keyof typeof ICONS {
  const type = feature.getGeometry()?.getType() ?? '';
  return type.includes('Point') ? 'point' : type.includes('Line') ? 'line' : 'polygon';
}

const format = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

/** Text of an input as a property value: a previous string stays a string, else numbers, booleans and JSON are recognised. */
function parse(text: string, previous?: unknown): unknown {
  if (typeof previous === 'string') return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const number = (value: number, digits: number) => value.toLocaleString('en', {minimumFractionDigits: digits, maximumFractionDigits: digits});

export function formatLength(m: number): string {
  return m < 1000 ? `${number(m, m < 100 ? 1 : 0)} m` : `${number(m / 1000, m < 100000 ? 3 : 1)} km`;
}

export function formatArea(m2: number): string {
  return m2 < 1e4 ? `${number(m2, 0)} m²` : m2 < 1e6 ? `${number(m2 / 1e4, 3)} ha` : `${number(m2 / 1e6, 3)} km²`;
}

export class EditPanel {
  private tools_: HTMLButtonElement[] = [];
  private hint_ = element('p', 'edit-hint');
  private finish_: HTMLButtonElement;
  private message_ = element('p', 'edit-message');
  private list_ = element('ul', 'edit-list');
  private measure_ = element('section', 'edit-measure');
  private props_ = element('section', 'edit-props');
  private undo_: HTMLButtonElement;
  private redo_: HTMLButtonElement;
  private download_: HTMLButtonElement;
  private removeAll_: HTMLButtonElement;
  private actions_: PanelActions;
  private propsOf_: Feature | null = null;
  private propsKey_ = '';
  private scrolledTo_: Feature | null = null;

  constructor(host: HTMLElement, actions: PanelActions) {
    this.actions_ = actions;
    const panel = element('aside', 'edit-panel');
    panel.setAttribute('aria-label', 'Vector editing');

    const tools = element('div', 'edit-row edit-tools');
    for (const [tool, label, key] of [['edit', 'Edit', 'V'], ['point', 'Point', 'P'], ['line', 'Line', 'L'], ['polygon', 'Polygon', 'G']] as const) {
      const b = button(`${icon(tool)}${label}`, `${label} (${key})`, () => actions.setTool(tool));
      b.dataset.tool = tool;
      this.tools_.push(b);
      tools.append(b);
    }
    this.finish_ = button('Finish shape', 'Finish shape (Enter)', () => actions.finishSketch(), 'edit-finish');
    const drawing = element('section');
    drawing.append(tools, this.hint_, this.finish_);

    const input = element('input');
    input.type = 'file';
    input.accept = '.geojson,.json,application/geo+json,application/json';
    input.hidden = true;
    input.addEventListener('change', () => {
      if (input.files?.[0]) actions.open(input.files[0]);
      input.value = '';
    });
    const files = element('section');
    const row = element('div', 'edit-row');
    this.download_ = button('Save', 'Download as GeoJSON', () => actions.download());
    this.undo_ = button('Undo', 'Undo (Ctrl+Z)', () => actions.undo());
    this.redo_ = button('Redo', 'Redo (Ctrl+Y)', () => actions.redo());
    this.removeAll_ = button(icon('trash'), 'Delete all features', () => actions.removeAll());
    row.append(button('Open…', 'Open a GeoJSON file (or drop it on the map, or paste its text)', () => input.click()), this.download_, this.undo_, this.redo_, this.removeAll_);
    this.message_.setAttribute('role', 'status');
    files.append(row, input, this.message_);

    this.measure_.hidden = true;
    panel.append(drawing, files, this.list_, this.measure_, this.props_);
    host.append(element('style', '', CSS), panel);
  }

  showMessage(text: string, error = false): void {
    this.message_.textContent = text;
    this.message_.classList.toggle('error', error);
  }

  showMeasurement(view: MeasurementView | null): void {
    this.measure_.hidden = !view;
    if (!view) return;
    const {title, value, loading, spacing} = view;
    const table = element('table');
    const head = table.insertRow();
    for (const text of ['', 'Planar', 'On terrain (3D)']) head.append(element('th', '', text));
    const row = (label: string, v: Value | undefined, format: (n: number) => string) => {
      if (!v) return;
      const tr = table.insertRow();
      const th = element('th', '', label);
      th.scope = 'row';
      tr.append(th, element('td', '', format(v.planar)), element('td', '', v.terrain !== undefined ? format(v.terrain) : loading ? '…' : '–'));
    };
    row('Length', value.length, formatLength);
    row('Area', value.area, formatArea);
    row('Perimeter', value.perimeter, formatLength);
    const note = loading ? 'Reading the DTM…' : spacing ? `DTM sampled every ${number(spacing, spacing < 10 ? 1 : 0)} m, without exaggeration.` : 'No DTM heights here.';
    this.measure_.replaceChildren(element('h5', '', `Measurements · ${title}`), table, element('small', '', note));
  }

  render(state: PanelState): void {
    for (const b of this.tools_) b.setAttribute('aria-pressed', String(b.dataset.tool === state.tool));
    this.hint_.textContent = state.hint;
    this.finish_.hidden = !state.canFinish;
    this.undo_.disabled = !state.canUndo;
    this.redo_.disabled = !state.canRedo;
    this.download_.disabled = this.removeAll_.disabled = state.features.length === 0;
    this.renderList_(state);
    this.renderProperties_(state.selected);
  }

  private renderList_({features, selected}: PanelState): void {
    const shown = features.slice(0, MAX_ROWS);
    if (selected && !shown.includes(selected)) shown.unshift(selected);
    const rows = shown.map((feature) => {
      const li = element('li', feature === selected ? 'on' : '');
      const item = button(icon(iconOf(feature)), `Select ${featureLabel(feature)}`, () => this.actions_.select(feature), 'edit-item');
      item.append(element('span', 'edit-name', featureLabel(feature)));
      li.append(
        item,
        button(icon('zoom'), 'Zoom to', () => this.actions_.zoomTo([feature])),
        button(icon('trash'), 'Delete feature', () => this.actions_.remove(feature)),
      );
      return li;
    });
    if (!features.length) rows.push(element('li', 'edit-empty', 'No features. Draw some or open a GeoJSON file.'));
    if (features.length > shown.length) rows.push(element('li', 'edit-empty', `+ ${features.length - shown.length} more`));
    const scroll = this.list_.scrollTop;
    this.list_.replaceChildren(...rows);
    this.list_.scrollTop = scroll;
    // a newly selected feature (picked on the map) is scrolled into view
    const row = this.list_.querySelector<HTMLElement>('li.on');
    if (row && selected !== this.scrolledTo_) {
      const top = row.offsetTop - this.list_.offsetTop;
      if (top < this.list_.scrollTop || top + row.offsetHeight > this.list_.scrollTop + this.list_.clientHeight) this.list_.scrollTop = top;
    }
    this.scrolledTo_ = selected;
  }

  /** Rebuilt only when the feature or its set of properties changed, so that the focus stays in the inputs. */
  private renderProperties_(feature: Feature | null): void {
    this.props_.hidden = !feature;
    const geometryName = feature?.getGeometryName();
    const entries = feature ? Object.entries(feature.getProperties()).filter(([key]) => key !== geometryName) : [];
    const key = JSON.stringify(entries);
    if (feature === this.propsOf_ && key === this.propsKey_) return;
    this.propsOf_ = feature;
    this.propsKey_ = key;
    if (!feature) return;

    const rows = entries.map(([name, value]) => {
      const row = element('div', 'edit-prop');
      const input = element('input');
      input.type = 'text';
      input.value = format(value);
      input.setAttribute('aria-label', name);
      input.addEventListener('change', () => this.actions_.setProperty(feature, name, parse(input.value, value)));
      const label = element('span', '', name);
      label.title = name;
      row.append(label, input, button(icon('trash'), `Remove property ${name}`, () => this.actions_.setProperty(feature, name, undefined)));
      return row;
    });

    const form = element('form', 'edit-prop');
    const name = element('input');
    const value = element('input');
    name.type = value.type = 'text';
    name.placeholder = 'property';
    value.placeholder = 'value';
    name.setAttribute('aria-label', 'New property name');
    value.setAttribute('aria-label', 'New property value');
    const add = element('button', '', 'Add');
    form.append(name, value, add);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (n && n !== geometryName) this.actions_.setProperty(feature, n, parse(value.value));
    });

    this.props_.replaceChildren(element('h5', '', `Properties · ${feature.getGeometry()?.getType() ?? 'no geometry'}`), ...rows, form);
  }
}
