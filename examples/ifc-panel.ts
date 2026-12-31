// UI of the IFC examples: the model file, floors, element classes and the metadata of the clicked element.
import type {IFCProperties, IFCValue} from 'spv/source/IFC';

export type GroundMode = 'solid' | 'see-through' | 'hidden';

export type PanelOptions = {
  openFile(file: File): void;
  xray(on: boolean): void;
  typeVisible(type: string, visible: boolean): void;
  /** Shows one storey (`0`: everything outside of storeys), all below ground, or all with `null`. */
  showStorey(id: number | 'underground' | null): void;
  ground(mode: GroundMode): void;
  cutTerrain(on: boolean): void;
  zoomToModel(): void;
  /** Clicks select several elements to hide them. */
  hideMode(on: boolean): void;
  hideSelected(): void;
  /** Brings back the elements hidden one by one. */
  resetHidden(): void;
};

const CSS = `
.ifc-panel{position:absolute;z-index:4;right:10px;top:44px;width:310px;max-height:calc(100% - 104px);overflow:auto;box-sizing:border-box;
  background:rgba(255,255,255,.94);border-radius:12px;box-shadow:0 10px 30px rgba(10,30,55,.25);padding:12px 14px;color:#16263a;font:13px/1.4 system-ui,sans-serif}
.ifc-panel h4{margin:12px 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7b8f}
.ifc-panel h4:first-child{margin-top:0}
.ifc-panel button{font:inherit;padding:4px 8px;border:1px solid #d3dce6;border-radius:7px;background:#fff;color:inherit;cursor:pointer}
.ifc-panel input[type=file]{width:100%;margin-bottom:6px;font:inherit}
.ifc-panel button:disabled{opacity:.45;cursor:default}
.ifc-panel button[aria-pressed=true]{background:#0a6fd1;border-color:#0a6fd1;color:#fff}
.ifc-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.ifc-hiding button:first-child{flex-basis:100%}
.ifc-types{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 8px;max-height:136px;overflow:auto}
.ifc-types label{min-width:0}
.ifc-types span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ifc-panel select{width:100%;font:inherit;padding:4px 6px;border:1px solid #d3dce6;border-radius:7px;background:#fff;color:inherit}
.ifc-types label,.ifc-row label{display:flex;gap:5px;align-items:center;cursor:pointer}
.ifc-types small{color:#6b7b8f}
.ifc-panel table{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
.ifc-panel th{font-weight:400;text-align:left;color:#6b7b8f;padding:1px 8px 1px 0;vertical-align:top}
.ifc-panel td{padding:1px 0;text-align:right;overflow-wrap:anywhere}
.ifc-panel details{margin-top:6px;border-top:1px solid #e3e9f0;padding-top:4px}
.ifc-panel summary{cursor:pointer;font-weight:600;font-size:12px}
.ifc-panel summary small{font-weight:400;color:#6b7b8f}
.ifc-title{font-size:15px;font-weight:600}
.ifc-note{margin:0;color:#6b7b8f}
.ifc-error{color:#b00020}
`;

function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, className = '', content = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  parent.appendChild(node);
  return node;
}

function format(value: IFCValue, unit = ''): string {
  if (value === null) return '–';
  if (Array.isArray(value)) return value.map((v) => format(v, unit)).join(', ');
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = typeof value === 'number' ? String(Math.round(value * 1000) / 1000) : value;
  return unit ? `${text} ${unit}` : text;
}

function table(parent: HTMLElement, rows: Array<[string, string]>): void {
  const body = element(parent, 'table');
  for (const [key, value] of rows) {
    const row = element(body, 'tr');
    element(row, 'th', '', key);
    element(row, 'td', '', value);
  }
}

function section(parent: HTMLElement, title: string, note: string, rows: Array<[string, string]>): void {
  if (!rows.length) return;
  const details = element(parent, 'details');
  details.open = true;
  const summary = element(details, 'summary', '', title);
  if (note) element(summary, 'small', '', ` · ${note}`);
  table(details, rows);
}

export class IFCPanel {
  private types_: HTMLElement;
  private selected_: HTMLElement;
  private status_: HTMLElement;
  private storeys_: HTMLSelectElement;
  private ground_: HTMLSelectElement;
  private hideMode_: HTMLButtonElement;
  private hide_: HTMLButtonElement;
  private reset_: HTMLButtonElement;
  private hideNote_: HTMLElement;

  constructor(host: HTMLElement, options: PanelOptions, {cutTerrain = true} = {}) {
    const style = document.createElement('style');
    style.textContent = CSS;
    const root = document.createElement('div');
    root.className = 'ifc-panel';
    host.append(style, root);

    element(root, 'h4', '', 'Model');
    const file = element(root, 'input');
    file.type = 'file';
    file.accept = '.ifc';
    file.addEventListener('change', () => file.files?.[0] && options.openFile(file.files[0]));
    const row = element(root, 'div', 'ifc-row');
    element(row, 'button', '', 'Zoom to model').addEventListener('click', () => options.zoomToModel());
    const label = element(row, 'label');
    const xray = element(label, 'input');
    xray.type = 'checkbox';
    label.append('X-ray');
    xray.addEventListener('change', () => options.xray(xray.checked));
    const cutLabel = element(row, 'label');
    const cut = element(cutLabel, 'input');
    cut.type = 'checkbox';
    cut.checked = cutTerrain;
    cutLabel.append('Cut terrain');
    cut.addEventListener('change', () => options.cutTerrain(cut.checked));
    this.status_ = element(root, 'p', 'ifc-note');

    element(root, 'h4', '', 'Floor');
    this.storeys_ = element(root, 'select');
    this.storeys_.addEventListener('change', () => {
      const value = this.storeys_.value;
      options.showStorey(value === '' ? null : value === 'underground' ? value : Number(value));
    });

    element(root, 'h4', '', 'Ground');
    this.ground_ = element(root, 'select');
    for (const [value, label] of [['solid', 'Solid'], ['see-through', 'See-through'], ['hidden', 'Hidden']]) {
      element(this.ground_, 'option', '', label).value = value;
    }
    this.ground_.addEventListener('change', () => options.ground(this.ground_.value as GroundMode));

    element(root, 'h4', '', 'Hide elements');
    const hiding = element(root, 'div', 'ifc-row ifc-hiding');
    this.hideMode_ = element(hiding, 'button', '', 'Hide mode');
    this.hideMode_.addEventListener('click', () => options.hideMode(this.hideMode_.getAttribute('aria-pressed') !== 'true'));
    this.hide_ = element(hiding, 'button');
    this.hide_.addEventListener('click', () => options.hideSelected());
    this.reset_ = element(hiding, 'button');
    this.reset_.addEventListener('click', () => options.resetHidden());
    this.hideNote_ = element(root, 'p', 'ifc-note', 'Click elements to select them, click again to deselect. Then hide them with the button or the Delete key.');
    this.showHiding(false, 0, 0);

    element(root, 'h4', '', 'Element classes');
    const buttons = element(root, 'div', 'ifc-row');
    for (const [title, visible] of [['All', true], ['None', false]] as const) {
      element(buttons, 'button', '', title).addEventListener('click', () => {
        for (const box of this.types_.querySelectorAll('input')) {
          if (box.checked === visible) continue;
          box.checked = visible;
          options.typeVisible(box.value, visible);
        }
      });
    }
    this.types_ = element(root, 'div', 'ifc-types');
    this.types_.addEventListener('change', (e) => {
      const box = e.target as HTMLInputElement;
      options.typeVisible(box.value, box.checked);
    });

    element(root, 'h4', '', 'Selected element');
    this.selected_ = element(root, 'div');
    this.showProperties(null);
  }

  showStatus(message: string, error = false): void {
    this.status_.textContent = message;
    this.status_.classList.toggle('ifc-error', error);
    this.status_.hidden = !message;
  }

  showHiding(on: boolean, selected: number, hidden: number): void {
    this.hideMode_.setAttribute('aria-pressed', String(on));
    this.hide_.textContent = on && selected ? `Hide selected (${selected})` : 'Hide selected';
    this.hide_.disabled = !on || !selected;
    this.reset_.textContent = hidden ? `Reset hidden (${hidden})` : 'Reset hidden';
    this.reset_.disabled = !hidden;
    this.hideNote_.hidden = !on;
  }

  setGround(mode: GroundMode): void {
    this.ground_.value = mode;
  }

  getGround(): GroundMode {
    return this.ground_.value as GroundMode;
  }

  showStoreys(storeys: Array<{id: number; name: string; elevation: number; count: number}>, outside: number): void {
    this.storeys_.replaceChildren();
    const option = (value: string, label: string) => (element(this.storeys_, 'option', '', label).value = value);
    option('', 'All floors');
    if (storeys.some((s) => s.elevation < 0)) option('underground', 'Underground only');
    for (const s of storeys) option(String(s.id), `${s.name} (${s.count})`);
    if (outside) option('0', `Outside of floors (${outside})`);
  }

  showTypes(types: Array<{type: string; count: number}>, visible: (type: string) => boolean): void {
    this.types_.replaceChildren();
    for (const {type, count} of types) {
      const label = element(this.types_, 'label');
      const box = element(label, 'input');
      box.type = 'checkbox';
      box.value = type;
      box.checked = visible(type);
      label.title = type;
      element(label, 'span', '', type.replace(/^Ifc/, ''));
      element(label, 'small', '', String(count));
    }
  }

  showProperties(properties: IFCProperties | null): void {
    const host = this.selected_;
    host.replaceChildren();
    if (!properties) {
      element(host, 'p', 'ifc-note', 'Click a wall, window, door, …');
      return;
    }
    element(host, 'div', 'ifc-title', properties.name || properties.type);
    element(host, 'p', 'ifc-note', properties.type);

    const attributes = Object.entries(properties.attributes).filter(([key]) => key !== 'Name');
    table(host, [
      ...attributes.map(([key, value]): [string, string] => [key, format(value)]),
      ['GlobalId', properties.globalId],
      ['STEP id', `#${properties.id}`],
    ]);
    section(host, 'Location', '', properties.location.map((l) => [l.type.replace(/^Ifc/, ''), l.name || '–']));
    if (properties.typeObject) section(host, 'Type', '', [[properties.typeObject.type.replace(/^Ifc/, ''), properties.typeObject.name]]);
    section(
      host,
      'Material',
      '',
      properties.materials.map((m, i) => [m.name, m.thickness === undefined ? String(i + 1) : format(m.thickness, properties.lengthUnit)]),
    );
    section(host, 'Systems and zones', '', properties.groups.map((g) => [g.type.replace(/^Ifc/, ''), g.name]));
    section(host, 'Classification', properties.classifications[0]?.system ?? '', properties.classifications.map((c) => [c.code, c.name]));
    for (const set of properties.propertySets) {
      const note = [set.quantities ? 'quantities' : '', set.fromType ? 'from type' : ''].filter(Boolean).join(', ');
      section(host, set.name, note, Object.entries(set.properties).map(([key, value]) => [key, format(value, set.units[key])]));
    }
  }
}
