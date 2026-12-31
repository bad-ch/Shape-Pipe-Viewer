// UI of the country scale 3D Tiles example: places, datasets, sun, level of detail, statistics and picked attributes.
import type {Tiles3DStatistics} from 'spv/layer/Tiles3D';

export type PanelDataset = {
  id: string;
  label: string;
  detail: string;
  color: string;
  toggle(on: boolean): void;
  statistics(): Tiles3DStatistics;
  error(): Error | null;
};

export type PanelOptions = {
  datasets: PanelDataset[];
  places: string[];
  goTo(place: string): void;
  tour(): void;
  basemap(name: 'orthophoto' | 'map'): void;
  detail(screenSpaceError: number): void;
  sun(date: Date): void;
  shadows(on: boolean): void;
};

const CSS = `
.t3-panel{position:absolute;z-index:4;right:10px;top:44px;width:290px;max-height:calc(100% - 104px);overflow:auto;box-sizing:border-box;
  background:rgba(255,255,255,.93);border-radius:12px;box-shadow:0 10px 30px rgba(10,30,55,.25);padding:12px 14px;color:#16263a;font:13px/1.4 system-ui,sans-serif}
.t3-panel h4{margin:12px 0 5px;font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b7b8f}
.t3-panel h4:first-child{margin-top:0}
.t3-row{display:flex;gap:6px;align-items:center}
.t3-panel select,.t3-panel button{font:inherit;padding:5px 8px;border:1px solid #d3dce6;border-radius:7px;background:#fff;color:inherit;cursor:pointer}
.t3-panel select{flex:1;min-width:0}
.t3-panel button[aria-pressed=true]{background:#0a84d6;border-color:#0a84d6;color:#fff}
.t3-panel input[type=range]{flex:1;min-width:0}
.t3-panel output{width:44px;text-align:right;font-variant-numeric:tabular-nums}
.t3-data{display:grid;grid-template-columns:auto auto 1fr;gap:0 7px;align-items:center;margin:4px 0;cursor:pointer}
.t3-data i{width:10px;height:10px;border-radius:3px}
.t3-data small{grid-column:3;color:#6b7b8f;font-size:11px}
.t3-table{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
.t3-table th{font-weight:500;text-align:left;color:#6b7b8f}
.t3-table td,.t3-table th{padding:1px 0}
.t3-table td{text-align:right;overflow-wrap:anywhere;padding-left:8px}
.t3-note{color:#6b7b8f;font-size:11px;margin:4px 0 0}
@media (max-width:760px){.t3-panel{top:auto;bottom:40px;left:10px;width:auto;max-height:40%}}
`;

const MONTHS: Array<[label: string, month: string, utcOffset: number]> = [['March', '03', 1], ['June', '06', 2], ['September', '09', 2], ['December', '12', 1]];

const compact = new Intl.NumberFormat('en', {notation: 'compact', maximumFractionDigits: 1});

function element<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  parent.appendChild(e);
  return e;
}

export class Panel {
  private places_: HTMLSelectElement;
  private tour_: HTMLButtonElement;
  private picked_: HTMLElement;

  constructor(target: HTMLElement, o: PanelOptions) {
    element(document.head, 'style', '', CSS);
    const root = element(target.parentElement!, 'div', 't3-panel');

    element(root, 'h4', '', 'Places');
    const places = element(root, 'div', 't3-row');
    this.places_ = element(places, 'select');
    for (const name of o.places) element(this.places_, 'option', '', name);
    this.places_.addEventListener('change', () => o.goTo(this.places_.value));
    this.tour_ = element(places, 'button', '', 'Tour');
    this.tour_.addEventListener('click', () => o.tour());
    this.showTour(false);

    element(root, 'h4', '', 'Data');
    for (const d of o.datasets) {
      const label = element(root, 'label', 't3-data');
      const box = element(label, 'input');
      box.type = 'checkbox';
      box.checked = true;
      box.addEventListener('change', () => d.toggle(box.checked));
      element(label, 'i').style.background = d.color;
      element(label, 'span', '', d.label);
      element(label, 'small', '', d.detail);
    }
    const base = element(element(root, 'div', 't3-row'), 'select');
    for (const [value, text] of [['orthophoto', 'Orthophoto (SWISSIMAGE)'], ['map', 'National map']]) element(base, 'option', '', text).value = value;
    base.addEventListener('change', () => o.basemap(base.value as 'orthophoto' | 'map'));

    element(root, 'h4', '', 'Sun');
    const sunRow = element(root, 'div', 't3-row');
    const month = element(sunRow, 'select');
    for (const [name] of MONTHS) element(month, 'option', '', `21 ${name}`);
    month.selectedIndex = 1;
    const shade = element(sunRow, 'button', '', 'Shadows');
    shade.setAttribute('aria-pressed', 'true');
    shade.addEventListener('click', () => {
      const on = shade.getAttribute('aria-pressed') !== 'true';
      shade.setAttribute('aria-pressed', String(on));
      o.shadows(on);
    });
    const timeRow = element(root, 'div', 't3-row');
    const time = element(timeRow, 'input');
    Object.assign(time, {type: 'range', min: '6', max: '20', step: '0.25', value: '16'});
    const clock = element(timeRow, 'output');
    const updateSun = () => {
      const [, mm, offset] = MONTHS[month.selectedIndex];
      const hours = Number(time.value);
      clock.textContent = `${Math.floor(hours)}:${String((hours % 1) * 60).padStart(2, '0')}`;
      o.sun(new Date(Date.parse(`2026-${mm}-21T00:00:00Z`) + (hours - offset) * 3600e3));
    };
    time.addEventListener('input', updateSun);
    month.addEventListener('change', updateSun);
    updateSun();

    element(root, 'h4', '', 'Screen space error (lower = finer)');
    const detailRow = element(root, 'div', 't3-row');
    const detail = element(detailRow, 'input');
    Object.assign(detail, {type: 'range', min: '4', max: '48', step: '2', value: '16'});
    const sse = element(detailRow, 'output', '', '16 px');
    detail.addEventListener('input', () => {
      sse.textContent = `${detail.value} px`;
      o.detail(Number(detail.value));
    });

    element(root, 'h4', '', 'Streaming');
    const stats = element(root, 'table', 't3-table');
    const rows = ['Tiles visible', 'Tiles in memory', 'Downloading / queued', 'Failed', 'Triangles'].map((name) => {
      const tr = element(stats, 'tr');
      element(tr, 'th', '', name);
      return element(tr, 'td');
    });
    const errors = element(root, 'p', 't3-note');
    const refresh = () => {
      const s = o.datasets.map((d) => d.statistics());
      const sum = (key: keyof Tiles3DStatistics) => s.reduce((n, x) => n + x[key], 0);
      // the download/memory counters are per renderer
      const values = [sum('tilesVisible'), sum('tilesLoaded'), `${sum('tilesLoading')} / ${sum('tilesQueued')}`, sum('tilesFailed'), compact.format(sum('triangles'))];
      values.forEach((v, i) => (rows[i].textContent = String(v)));
      errors.textContent = o.datasets.filter((d) => d.error()).map((d) => `${d.label}: ${d.error()!.message}`).join(' · ');
    };
    refresh();
    setInterval(refresh, 500);

    element(root, 'h4', '', 'Picked object');
    this.picked_ = element(root, 'div');
    this.showPicked(null);
  }

  showTour(on: boolean): void {
    this.tour_.textContent = on ? 'Stop' : 'Tour';
    this.tour_.setAttribute('aria-pressed', String(on));
  }

  showPlace(name: string): void {
    this.places_.value = name;
  }

  showPicked(picked: {title: string; properties: Record<string, unknown>} | null): void {
    this.picked_.replaceChildren();
    if (!picked) {
      element(this.picked_, 'p', 't3-note', 'Click a building, bridge or tree.');
      return;
    }
    element(this.picked_, 'b', '', picked.title);
    const table = element(this.picked_, 'table', 't3-table');
    for (const [key, value] of Object.entries(picked.properties)) {
      const tr = element(table, 'tr');
      element(tr, 'th', '', key);
      element(tr, 'td', '', typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(5) : String(value));
    }
  }
}
