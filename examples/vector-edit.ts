// Creating, modifying and deleting point, line and polygon features of a GeoJSON file on the terrain.
//
// The features are draped on the terrain by a VectorLayer. The editing helpers (handles, outline of the selection, the
// shape being drawn) are an SVG overlay, so that dragging does not re-compose the draped textures: the draped feature
// is updated when the pointer is released.
import Feature from 'spv/Feature';
import {createEmpty, extend, getCenter, type Coordinate} from 'spv/extent';
import type Geometry from 'spv/geom/Geometry';
import {LineString, Point, Polygon} from 'spv/geom/geometries';
import PointerInteraction from 'spv/interaction/Pointer';
import VectorLayer from 'spv/layer/Vector';
import type SpvMap from 'spv/Map';
import type MapBrowserEvent from 'spv/MapBrowserEvent';
import VectorSource from 'spv/source/Vector';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {
  closedRing,
  cloneFeatures,
  featureAt,
  History,
  insertVertex,
  moveVertex,
  nearestOnPath,
  partsOf,
  pixelDistance,
  readGeoJSON,
  removeVertex,
  sampleSegment,
  translate,
  vertexCount,
  writeGeoJSON,
} from './vector-edit-geometry';
import {dtmHeights, measure} from './vector-edit-measure';
import {EditPanel, featureLabel, type Tool} from './vector-edit-panel';

const SAMPLE_URL = new URL('./data/edit-sample.geojson', import.meta.url).href;

/** Handles drawn at most; the others of a very detailed feature appear when zooming in. */
const MAX_HANDLES = 800;

const HINTS: Record<Tool, string> = {
  edit: 'Click a feature to select it. Drag a vertex, drag a small midpoint to add one, or drag the feature to move it. Alt+click or Del removes a vertex.',
  point: 'Click the map to add a point. Dragging still pans.',
  line: 'Click to add vertices; double-click or Enter finishes. Backspace removes the last one, Esc cancels.',
  polygon: 'Click to add corners; click the first one, double-click or press Enter to finish. Esc cancels.',
};

/** What is under the pointer among the handles of the selected feature. */
type Handle = {type: 'vertex'; part: number; index: number} | {type: 'midpoint'; part: number; segment: number};

type Drag = {
  feature: Feature;
  handle: Handle | null;
  /** Map coordinate where the pointer went down, later where it was last. */
  from: Coordinate;
  /** Position of the dragged vertex when the drag started. */
  start?: Coordinate;
  moved: boolean;
};

const styles = {
  point: new Style({image: new CircleStyle({radius: 7, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#111', width: 2})}), zIndex: 2}),
  line: new Style({stroke: new Stroke({color: '#0057ff', width: 4}), zIndex: 1}),
  polygon: new Style({fill: new Fill({color: 'rgba(230,60,60,0.25)'}), stroke: new Stroke({color: '#c01818', width: 2})}),
};

function styleOf(feature: Feature): Style | Style[] {
  const type = feature.getGeometry()?.getType() ?? '';
  if (type === 'GeometryCollection') return Object.values(styles);
  return type.includes('Point') ? styles.point : type.includes('Line') ? styles.line : styles.polygon;
}

const CSS = `
.edit-overlay{position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none}
.edit-overlay path{fill:none;stroke-linejoin:round;stroke-linecap:round}
.edit-overlay .halo{stroke:#fff;stroke-width:6;opacity:.9}
.edit-overlay .outline{stroke:#00a8e8;stroke-width:2.5}
.edit-overlay .area{fill:rgba(0,168,232,.25);fill-rule:evenodd;stroke:none}
.edit-overlay circle{stroke:#0a6fb5;stroke-width:2;fill:#fff}
.edit-overlay .midpoint{stroke-width:1.5;opacity:.75}
.edit-overlay .active{fill:#ff2d55;stroke:#fff}
.edit-overlay .marker{fill:none;stroke:#00a8e8;stroke-width:3}
`;

/** The pointer handling of the editor; added last, so it sees every event before the navigation interactions. */
class EditInteraction extends PointerInteraction {
  tool: Tool = 'edit';
  selected: Feature | null = null;
  vertex: {part: number; index: number} | null = null;
  sketch: Coordinate[] = [];
  cursor: Coordinate | null = null;
  private drag_: Drag | null = null;
  private history_ = new History<Feature[]>();
  private counter_ = 0;

  constructor(
    private readonly map_edit: SpvMap,
    private readonly layer: VectorLayer,
    private readonly source: VectorSource,
    private readonly panel: () => EditPanel,
    /** Called whenever the selected shape or the shape being drawn may have changed. */
    private readonly shapeChanged: () => void,
  ) {
    super({stopDown: (handled) => handled});
  }

  get dragging(): boolean {
    return !!this.drag_?.moved;
  }

  readonly toPixel = ([x, y]: Coordinate): number[] | null => this.map_edit.getPixelFromCoordinate([x, y]);

  // ---- state ---------------------------------------------------------------------------------------------------------
  refresh(): void {
    const min = this.tool === 'line' ? 2 : 3;
    this.panel().render({
      features: this.source.getFeatures(),
      selected: this.selected,
      tool: this.tool,
      hint: this.layer.getVisible() ? HINTS[this.tool] : 'The layer is hidden: switch it on to edit.',
      canFinish: this.sketch.length >= min,
      canUndo: this.history_.canUndo,
      canRedo: this.history_.canRedo,
    });
    this.map_edit.render();
    this.shapeChanged();
  }

  /** What to measure: the shape being drawn (up to the pointer), else the selected feature. */
  measured(): {title: string; geometry: Geometry} | null {
    if (this.sketch.length) {
      const vertices = this.cursor ? [...this.sketch, this.cursor] : this.sketch;
      if (vertices.length < 2) return null;
      const geometry = this.tool === 'polygon' && vertices.length > 2 ? new Polygon([closedRing(vertices)]) : new LineString(vertices);
      return {title: 'shape being drawn', geometry};
    }
    const geometry = this.selected?.getGeometry();
    return geometry ? {title: featureLabel(this.selected!), geometry} : null;
  }

  /** The pointer left the map: the drawn shape ends at its last vertex again. */
  leave(): void {
    this.cursor = null;
    if (!this.sketch.length) return;
    this.map_edit.render();
    this.shapeChanged();
  }

  /** Call before every change of the data. */
  private remember_(): void {
    this.history_.push(cloneFeatures(this.source.getFeatures()));
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.sketch = [];
    this.cursor = null;
    this.vertex = null;
    this.map_edit.getViewport()!.style.cursor = tool === 'edit' ? '' : 'crosshair';
    this.refresh();
  }

  select(feature: Feature | null): void {
    this.selected = feature;
    this.vertex = null;
    this.refresh();
  }

  step(direction: 'undo' | 'redo'): void {
    if (this.drag_) return;
    const features = this.source.getFeatures();
    const state = this.history_[direction](cloneFeatures(features));
    if (!state) return;
    const index = this.selected ? features.indexOf(this.selected) : -1;
    this.sketch = [];
    this.source.clear();
    this.source.addFeatures(state);
    this.panel().showMessage('');
    this.select(state[index] ?? null);
  }

  load(features: Feature[], undoable = true): void {
    if (undoable) this.remember_();
    this.sketch = [];
    this.source.clear();
    this.source.addFeatures(features);
    this.select(null);
  }

  remove(feature: Feature): void {
    this.remember_();
    this.source.removeFeature(feature);
    this.panel().showMessage(`Deleted ${featureLabel(feature)}.`);
    this.select(feature === this.selected ? null : this.selected);
  }

  removeAll(): void {
    this.load([]);
    this.panel().showMessage('Deleted all features.');
  }

  setProperty(feature: Feature, key: string, value: unknown): void {
    this.remember_();
    if (value === undefined) feature.unset(key);
    else feature.set(key, value);
    this.refresh();
  }

  removeSelectedVertex(): void {
    const {selected, vertex} = this;
    if (!selected || !vertex) return;
    const before = cloneFeatures(this.source.getFeatures());
    if (!removeVertex(partsOf(selected.getGeometry())[vertex.part], vertex.index)) {
      this.panel().showMessage('This is the last vertex that can go: delete the whole feature instead.', true);
      return;
    }
    this.history_.push(before);
    this.vertex = null;
    this.changed_(selected);
  }

  private changed_(feature: Feature): void {
    feature.getGeometry()!.changed();
    feature.changed();
    this.refresh();
  }

  // ---- drawing -------------------------------------------------------------------------------------------------------
  private add_(geometry: Point | LineString | Polygon): void {
    this.remember_();
    const feature = new Feature({geometry, name: `${geometry.getType()} ${++this.counter_}`});
    this.source.addFeature(feature);
    this.panel().showMessage(`Added ${featureLabel(feature)}.`);
    this.select(feature);
  }

  finishSketch(): void {
    const sketch = this.sketch;
    if (this.tool === 'line' && sketch.length >= 2) {
      this.sketch = [];
      this.add_(new LineString(sketch));
    } else if (this.tool === 'polygon' && sketch.length >= 3) {
      this.sketch = [];
      this.add_(new Polygon([closedRing(sketch)]));
    }
  }

  popSketch(): void {
    this.sketch.pop();
    this.refresh();
  }

  private draw_(e: MapBrowserEvent<any>, tolerance: number): void {
    const coordinate = e.coordinate;
    if (!coordinate) return;
    if (this.tool === 'point') {
      const near = featureAt(this.source.getFeatures(), e.pixel, null, this.toPixel, tolerance);
      if (near?.getGeometry() instanceof Point) this.select(near);
      else this.add_(new Point([coordinate[0], coordinate[1]]));
      return;
    }
    const isAt = (c: Coordinate | undefined) => {
      const pixel = c && this.toPixel(c);
      return !!pixel && pixelDistance(pixel, e.pixel) <= tolerance;
    };
    // a click on the last vertex (the second of a double click) or on the first corner closes the shape
    if (isAt(this.sketch[this.sketch.length - 1]) || (this.tool === 'polygon' && this.sketch.length >= 3 && isAt(this.sketch[0]))) {
      this.finishSketch();
      return;
    }
    this.sketch.push([coordinate[0], coordinate[1]]);
    this.refresh();
  }

  // ---- editing -------------------------------------------------------------------------------------------------------
  private handleAt_(pixel: number[], tolerance: number): Handle | null {
    const parts = partsOf(this.selected?.getGeometry());
    let best: {handle: Handle; distance: number} | null = null;
    parts.forEach((part, p) => {
      for (let index = 0; index < vertexCount(part); index++) {
        const at = this.toPixel(part.coords[index]);
        const distance = at ? pixelDistance(at, pixel) : Infinity;
        if (distance <= tolerance && (!best || distance < best.distance)) best = {handle: {type: 'vertex', part: p, index}, distance};
      }
    });
    if (best) return (best as {handle: Handle}).handle;
    for (let p = 0; p < parts.length; p++) {
      if (parts[p].kind === 'point') continue;
      const {coords} = parts[p];
      for (let segment = 0; segment + 1 < coords.length; segment++) {
        const at = this.toPixel(midpoint(coords[segment], coords[segment + 1]));
        if (at && pixelDistance(at, pixel) <= tolerance) return {type: 'midpoint', part: p, segment};
      }
    }
    return null;
  }

  private pick_(e: MapBrowserEvent<any>): {handle: Handle | null; feature: Feature | null} {
    const tolerance = toleranceOf(e);
    const handle = this.handleAt_(e.pixel, tolerance);
    return {handle, feature: handle ? this.selected : featureAt(this.source.getFeatures(), e.pixel, e.coordinate, this.toPixel, tolerance)};
  }

  override handleEvent(e: MapBrowserEvent<any>): boolean {
    if (!this.layer.getVisible()) return true;
    if (e.type === 'click') {
      this.click_(e);
      return true;
    }
    if (e.type === 'dblclick' && this.tool !== 'edit') {
      e.preventDefault(); // no zoom while drawing
      return false;
    }
    return super.handleEvent(e);
  }

  private click_(e: MapBrowserEvent<any>): void {
    const tolerance = toleranceOf(e);
    if (this.tool !== 'edit') {
      this.draw_(e, tolerance);
      return;
    }
    const {handle, feature} = this.pick_(e);
    if (handle?.type === 'vertex') {
      this.vertex = {part: handle.part, index: handle.index};
      if (e.originalEvent.altKey) this.removeSelectedVertex();
      else this.refresh();
    } else if (handle && this.selected) {
      this.remember_();
      this.vertex = {part: handle.part, index: insertVertex(partsOf(this.selected.getGeometry())[handle.part], handle.segment, 0.5)};
      this.changed_(this.selected);
    } else {
      this.select(feature);
    }
  }

  override handleDownEvent(e: MapBrowserEvent<any>): boolean {
    const {button, shiftKey, ctrlKey, metaKey} = e.originalEvent as PointerEvent;
    if (this.tool !== 'edit' || button !== 0 || shiftKey || ctrlKey || metaKey || this.getPointerCount() > 1 || !e.coordinate) return false;
    const {handle, feature} = this.pick_(e);
    // handles and the selected feature can be dragged, points also without selecting them first; anything else pans
    if (!feature || (!handle && feature !== this.selected && !(feature.getGeometry() instanceof Point))) return false;
    if (feature !== this.selected) this.select(feature);
    const start = handle?.type === 'vertex' ? partsOf(feature.getGeometry())[handle.part].coords[handle.index].slice() : undefined;
    this.drag_ = {feature, handle, from: e.coordinate, start, moved: false};
    return true;
  }

  override handleDragEvent(e: MapBrowserEvent<any>): void {
    const drag = this.drag_;
    const to = e.coordinate;
    if (!drag || !to) return;
    const geometry = drag.feature.getGeometry()!;
    if (!drag.moved) {
      this.remember_();
      drag.moved = true;
      if (drag.handle?.type === 'midpoint') {
        const part = partsOf(geometry)[drag.handle.part];
        const index = insertVertex(part, drag.handle.segment, 0.5);
        drag.handle = {type: 'vertex', part: drag.handle.part, index};
        drag.start = part.coords[index].slice();
      }
    }
    if (drag.handle?.type === 'vertex') {
      this.vertex = {part: drag.handle.part, index: drag.handle.index};
      moveVertex(partsOf(geometry)[drag.handle.part], drag.handle.index, [drag.start![0] + to[0] - drag.from[0], drag.start![1] + to[1] - drag.from[1]]);
    } else {
      translate(geometry, to[0] - drag.from[0], to[1] - drag.from[1]);
      drag.from = to;
    }
    this.map_edit.render();
    this.shapeChanged();
  }

  override handleUpEvent(): boolean {
    const drag = this.drag_;
    this.drag_ = null;
    if (drag?.moved) this.changed_(drag.feature);
    return false;
  }

  override handleMoveEvent(e: MapBrowserEvent<any>): void {
    const viewport = this.map_edit.getViewport()!;
    if ((e.originalEvent as PointerEvent).pointerType === 'touch') return;
    if (this.tool !== 'edit') {
      this.cursor = e.coordinate;
      if (this.sketch.length) {
        this.map_edit.render();
        this.shapeChanged();
      }
      return;
    }
    const tolerance = toleranceOf(e);
    const handle = this.handleAt_(e.pixel, tolerance);
    const onSelected = () => partsOf(this.selected?.getGeometry()).some((p) => p.kind !== 'point' && (nearestOnPath(e.pixel, p.coords, this.toPixel)?.distance ?? Infinity) <= tolerance);
    const feature = handle ? null : featureAt(this.source.getFeatures(), e.pixel, e.coordinate, this.toPixel, tolerance);
    viewport.style.cursor = handle ? 'grab' : feature && (feature === this.selected || onSelected()) ? 'move' : feature ? 'pointer' : '';
  }
}

const toleranceOf = (e: MapBrowserEvent<any>) => ((e.originalEvent as PointerEvent).pointerType === 'touch' ? 18 : 9);

const midpoint = (a: Coordinate, b: Coordinate) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** The SVG content: outline and handles of the selection, and the shape being drawn. */
function overlayContent(editor: EditInteraction, [width, height]: number[]): string {
  const {toPixel} = editor;
  const xy = (p: number[]) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  const path = (coords: Coordinate[]) => {
    let d = '';
    let pen = 'M';
    for (let i = 0; i + 1 < coords.length; i++) {
      for (const {pixel} of sampleSegment(coords[i], coords[i + 1], toPixel).slice(i ? 1 : 0)) {
        if (pixel) d += pen + xy(pixel);
        pen = pixel ? 'L' : 'M';
      }
    }
    return d;
  };
  const stroke = (d: string) => `<path class="halo" d="${d}"/><path class="outline" d="${d}"/>`;
  let handles = 0;
  const circle = (c: Coordinate, radius: number, className = '') => {
    const p = toPixel(c);
    if (!p || p[0] < 0 || p[1] < 0 || p[0] > width || p[1] > height || ++handles > MAX_HANDLES) return '';
    return `<circle class="${className}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${radius}"/>`;
  };

  let svg = '';
  const parts = partsOf(editor.selected?.getGeometry());
  const rings = parts.filter((p) => p.kind === 'ring');
  if (editor.dragging && rings.length) svg += `<path class="area" d="${rings.map((r) => path(r.coords) + 'Z').join('')}"/>`;
  for (const part of parts) if (part.kind !== 'point') svg += stroke(path(part.coords));
  parts.forEach((part, p) => {
    if (part.kind === 'point') {
      for (const c of part.coords) svg += circle(c, 11, 'marker');
    }
    if (editor.tool !== 'edit') return;
    if (part.kind !== 'point') {
      for (let i = 0; i + 1 < part.coords.length; i++) {
        const a = toPixel(part.coords[i]);
        const b = toPixel(part.coords[i + 1]);
        if (a && b && pixelDistance(a, b) > 36) svg += circle(midpoint(part.coords[i], part.coords[i + 1]), 4, 'midpoint');
      }
    }
    for (let i = 0; i < vertexCount(part); i++) {
      const active = editor.vertex?.part === p && editor.vertex.index === i;
      if (part.kind !== 'point' || active) svg += circle(part.coords[i], 6, active ? 'active' : '');
    }
  });

  const {sketch, cursor, tool} = editor;
  if (sketch.length) {
    const line = cursor ? [...sketch, cursor] : sketch;
    if (tool === 'polygon' && line.length > 2) svg += `<path class="area" d="${path([...line, line[0]])}Z"/>`;
    svg += stroke(path(line));
    sketch.forEach((c, i) => (svg += circle(c, i === 0 && tool === 'polygon' ? 7 : 5)));
  }
  return svg;
}

function zoomTo(map: SpvMap, features: Feature[]): void {
  const extent = features.reduce((e, f) => (f.getGeometry() ? extend(e, f.getGeometry()!.getExtent()) : e), createEmpty());
  if (!Number.isFinite(extent[0])) return;
  const view = map.getView();
  // some room around the features (the camera is tilted), but not closer than zoom 16
  const resolution = Math.max(view.getResolutionForExtent(extent) * 1.8, view.getResolutionForZoom(16));
  view.flyTo({center: getCenter(extent), resolution, duration: 900});
}

function download(features: Feature[]): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([writeGeoJSON(features)], {type: 'application/geo+json'}));
  link.download = 'features.geojson';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const example: Example = {
  id: 'vector-edit',
  group: 'Interaction',
  title: 'Edit GeoJSON (points, lines, polygons)',
  description:
    'Create, modify and delete point, line and polygon features and their properties, with undo/redo, and measure lengths and areas, planar and on the terrain. Starts with a sample GeoJSON; open, drop or paste your own and save the result – Zermatt.',
  create: (target) => {
    const source = new VectorSource();
    const layer = new VectorLayer({properties: {title: 'Editable GeoJSON'}, source, renderBuffer: 10, style: styleOf});
    const map = createMap(target, {center: [7.758, 46.003], zoom: 13, headingDeg: 0, tiltDeg: 40, exaggeration: 1.2, osm: true, layers: [layer]});

    let panel: EditPanel;
    let measureScheduled = false;
    const editor = new EditInteraction(map, layer, source, () => panel, () => {
      // at most once per frame: pointer events arrive faster
      if (measureScheduled) return;
      measureScheduled = true;
      requestAnimationFrame(() => void showMeasurement());
    });

    const heights = dtmHeights(map.getTerrain()!.getSource()!, map.getView().getProjection());
    /** Identifies the shape in the panel, so that late answers of the DTM are dropped. */
    let measured = '';
    const showMeasurement = async () => {
      measureScheduled = false;
      const shape = editor.measured();
      const key = shape ? JSON.stringify([shape.title, shape.geometry.getType(), shape.geometry.getCoordinates()]) : '';
      if (key === measured) return;
      measured = key;
      const planar = shape && measure(shape.geometry);
      if (!shape || !planar) return panel.showMeasurement(null);
      const {title, geometry} = shape;
      const extent = geometry.getExtent();
      let ground = heights.peek(extent);
      if (!ground) {
        panel.showMeasurement({title, value: planar, loading: true});
        try {
          ground = await heights.load(extent);
        } catch (error) {
          console.warn('measuring: reading the DTM failed', error);
          if (measured !== key) return;
          measured = ''; // try again at the next change
          return panel.showMeasurement({title, value: planar});
        }
        if (measured !== key) return;
      }
      const value = measure(geometry, ground)!;
      panel.showMeasurement({title, value, spacing: value.length?.terrain ?? value.area?.terrain ? ground.spacing : undefined});
    };

    const load = (text: string, origin: string, undoable = true) => {
      try {
        const features = readGeoJSON(text);
        editor.load(features, undoable);
        panel.showMessage(`Loaded ${features.length} feature${features.length === 1 ? '' : 's'} from ${origin}.`);
        if (undoable) zoomTo(map, features);
      } catch (error) {
        panel.showMessage(`Could not load ${origin}: ${(error as Error).message}.`, true);
      }
    };
    const open = async (file: File) => load(await file.text(), file.name);

    panel = new EditPanel(target, {
      setTool: (tool) => editor.setTool(tool),
      finishSketch: () => editor.finishSketch(),
      undo: () => editor.step('undo'),
      redo: () => editor.step('redo'),
      open,
      download: () => download(source.getFeatures()),
      select: (feature) => editor.select(feature),
      zoomTo: (features) => zoomTo(map, features),
      remove: (feature) => editor.remove(feature),
      removeAll: () => editor.removeAll(),
      setProperty: (feature, key, value) => editor.setProperty(feature, key, value),
    });
    map.addInteraction(editor);
    editor.refresh();

    const style = document.createElement('style');
    style.textContent = CSS;
    const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    overlay.setAttribute('class', 'edit-overlay');
    map.getOverlayContainer().append(style, overlay);
    let content = '';
    map.on('postrender', () => {
      const next = layer.getVisible() ? overlayContent(editor, map.getSize()!) : '';
      if (next !== content) overlay.innerHTML = content = next;
    });
    layer.on('change:visible', () => editor.refresh());
    map.getViewport()!.addEventListener('pointerleave', () => editor.leave());

    document.addEventListener('keydown', (e) => {
      const element = e.target as HTMLElement;
      if (element.closest?.('input,select,textarea')) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key !== 'z' && key !== 'y') return;
        editor.step(key === 'y' || e.shiftKey ? 'redo' : 'undo');
      } else if (e.altKey) {
        return;
      } else if (key === 'delete' || key === 'backspace') {
        if (editor.sketch.length) editor.popSketch();
        else if (editor.vertex) editor.removeSelectedVertex();
        else if (editor.selected) editor.remove(editor.selected);
      } else if (key === 'escape') {
        if (editor.sketch.length) editor.setTool(editor.tool);
        else editor.select(null);
      } else if (key === 'enter' && !element.closest?.('button,a')) {
        editor.finishSketch();
      } else {
        const tool = ({v: 'edit', p: 'point', l: 'line', g: 'polygon'} as Record<string, Tool>)[key];
        if (!tool) return;
        editor.setTool(tool);
      }
      e.preventDefault();
    });

    document.addEventListener('paste', (e) => {
      if ((e.target as HTMLElement).closest?.('input,textarea')) return;
      const text = e.clipboardData?.getData('text').trim();
      if (text?.startsWith('{')) load(text, 'the clipboard');
    });
    target.addEventListener('dragover', (e) => e.preventDefault());
    target.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (file) void open(file);
    });

    void fetch(SAMPLE_URL).then(
      async (response) => {
        if (!response.ok) panel.showMessage(`Could not load the sample: HTTP ${response.status}.`, true);
        else load(await response.text(), 'the sample file', false);
      },
      (error) => panel.showMessage(`Could not load the sample: ${error}.`, true),
    );

    return map;
  },
};

export default example;
