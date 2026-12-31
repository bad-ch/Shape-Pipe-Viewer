import {describe, expect, it} from 'vitest';
import Feature from '../src/Feature';
import {LineString, Point, Polygon} from '../src/geom/geometries';
import Draw, {createBox} from '../src/interaction/Draw';
import Modify from '../src/interaction/Modify';
import Select from '../src/interaction/Select';
import Snap from '../src/interaction/Snap';
import VectorLayer from '../src/layer/Vector';
import Vector3DLayer from '../src/layer/Vector3D';
import SpvMap, {type MapMode} from '../src/Map';
import MapBrowserEvent from '../src/MapBrowserEvent';
import VectorSource from '../src/source/Vector';
import View from '../src/View';

/** A map of 800 × 600 px looking down on [0, 0]; in 2D mode one pixel is one map unit. */
function setup(features: Feature[] = [], mode: MapMode = '2d', tilt = 0) {
  const source = new VectorSource({features});
  const layer = new VectorLayer({source});
  const map = new SpvMap({mode, controls: [], interactions: [], layers: [layer], view: new View({center: [0, 0], resolution: 1, tilt})});
  map.setSize([800, 600]);
  return {map, source, layer};
}

const px = (x: number, y: number) => [400 + x, 300 - y];

function fire(map: SpvMap, type: string, pixel: number[], {dragging = false, ...keys}: Record<string, any> = {}): void {
  const original = {pointerId: 1, button: 0, buttons: 0, preventDefault() {}, stopPropagation() {}, ...keys};
  (map as any).handleEvent_(new MapBrowserEvent(type, map, original as any, dragging, pixel));
}

function click(map: SpvMap, pixel: number[], keys: Record<string, any> = {}): void {
  fire(map, 'pointermove', pixel, keys);
  fire(map, 'pointerdown', pixel, keys);
  fire(map, 'pointerup', pixel, keys);
  fire(map, 'click', pixel, keys);
  fire(map, 'singleclick', pixel, keys);
}

function drag(map: SpvMap, from: number[], to: number[], keys: Record<string, any> = {}): void {
  fire(map, 'pointerdown', from, keys);
  fire(map, 'pointerdrag', to, {dragging: true, ...keys});
  fire(map, 'pointerup', to, {dragging: true, ...keys});
}

const rounded = (value: any): any => (Array.isArray(value) ? value.map(rounded) : Math.round(value * 100) / 100 + 0);
const coordinates = (feature: Feature): any => rounded((feature.getGeometry() as any).getCoordinates());

describe('Draw', () => {
  const draw = (options: Omit<ConstructorParameters<typeof Draw>[0], 'source'>) => {
    const {map, source} = setup();
    const interaction = new Draw({source, ...options});
    map.addInteraction(interaction);
    return {map, source, interaction};
  };

  it('adds points', () => {
    const {map, source} = draw({type: 'Point'});
    click(map, px(10, 20));
    click(map, px(30, 40));
    expect(source.getFeatures().map(coordinates)).toEqual([[10, 20], [30, 40]]);
  });

  it('finishes a line with a second click on its last vertex', () => {
    const {map, source, interaction} = draw({type: 'LineString'});
    const events: string[] = [];
    for (const type of ['drawstart', 'drawend', 'drawabort']) interaction.on(type, () => events.push(type));
    click(map, px(0, 0));
    click(map, px(100, 0));
    fire(map, 'pointermove', px(100, 100));
    expect(source.getFeatures()).toHaveLength(0);
    expect(interaction.getOverlay().getGeometries().length).toBeGreaterThan(0);
    click(map, px(100, 1));
    expect(coordinates(source.getFeatures()[0])).toEqual([[0, 0], [100, 0]]);
    expect(events).toEqual(['drawstart', 'drawend']);
    expect(interaction.getOverlay().getGeometries()).toHaveLength(0);
  });

  it('closes a polygon on its first corner', () => {
    const {map, source} = draw({type: 'Polygon'});
    for (const c of [px(0, 0), px(100, 0), px(100, 100), px(1, 1)]) click(map, c);
    expect(coordinates(source.getFeatures()[0])).toEqual([[[0, 0], [100, 0], [100, 100], [0, 0]]]);
  });

  it('does not add a vertex when the map was dragged', () => {
    const {map, interaction} = draw({type: 'LineString'});
    drag(map, px(0, 0), px(60, 0));
    expect(interaction.getSketchFeature()).toBeNull();
  });

  it('draws a line by dragging with Shift', () => {
    const {map, source} = draw({type: 'LineString'});
    fire(map, 'pointerdown', px(0, 0), {shiftKey: true});
    for (const x of [20, 40, 60]) fire(map, 'pointerdrag', px(x, 0), {shiftKey: true, dragging: true});
    fire(map, 'pointerup', px(60, 0), {shiftKey: true, dragging: true});
    expect(coordinates(source.getFeatures()[0])).toEqual([[0, 0], [20, 0], [40, 0], [60, 0]]);
  });

  it('draws boxes, removes vertices and aborts', () => {
    const box = draw({type: 'Circle', geometryFunction: createBox()});
    click(box.map, px(50, 50));
    click(box.map, px(-50, -50));
    expect(coordinates(box.source.getFeatures()[0])).toEqual([[[-50, -50], [50, -50], [50, 50], [-50, 50], [-50, -50]]]);

    const {map, source, interaction} = draw({type: 'LineString'});
    click(map, px(0, 0));
    click(map, px(100, 0));
    interaction.removeLastPoint();
    interaction.setActive(false);
    expect(interaction.getSketchFeature()).toBeNull();
    expect(source.getFeatures()).toHaveLength(0);
  });

  it('can store the height of the ground', () => {
    const {map, source} = draw({type: 'Point', geometryLayout: 'XYZ'});
    click(map, px(10, 20));
    expect(coordinates(source.getFeatures()[0])).toEqual([10, 20, 0]);
  });
});

describe('Select', () => {
  const square = () => new Feature(new Polygon([[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]]));
  const point = () => new Feature(new Point([50, 50]));

  it('selects the topmost feature, toggles with Shift and forgets removed ones', () => {
    const [a, b] = [square(), point()];
    const {map, source} = setup([a, b]);
    const select = new Select();
    map.addInteraction(select);
    const events: number[][] = [];
    select.on('select', (e: any) => events.push([e.selected.length, e.deselected.length]));

    click(map, px(50, 50));
    expect(select.getFeatures().getArray()).toEqual([b]);
    click(map, px(20, 20), {shiftKey: true});
    expect(select.getFeatures().getArray()).toEqual([b, a]);
    expect(select.getOverlay().getGeometries()).toHaveLength(2);
    source.removeFeature(b);
    expect(select.getFeatures().getArray()).toEqual([a]);
    click(map, px(300, 200));
    expect(select.getFeatures().getArray()).toEqual([]);
    expect(events).toEqual([[1, 0], [1, 0], [0, 1]]);
  });

  it('hits features of a 3D layer at their height', () => {
    const feature = new Feature(new Point([0, 0, 200]));
    const layer = new Vector3DLayer({source: new VectorSource({features: [feature]})});
    const {map} = setup([], '3d', 1);
    map.addLayer(layer);
    const select = new Select();
    map.addInteraction(select);
    const above = map.getPixelFromCoordinate([0, 0, 200])!;
    expect(above[1]).toBeLessThan(250);
    click(map, above);
    expect(select.getFeatures().getArray()).toEqual([feature]);
    expect(select.getLayer(feature)).toBe(layer);
  });
});

describe('Modify', () => {
  const modify = (features: Feature[]) => {
    const context = setup(features);
    const interaction = new Modify({source: context.source});
    context.map.addInteraction(interaction);
    return {...context, interaction};
  };

  it('writes a dragged vertex when the pointer is released', () => {
    const line = new Feature(new LineString([[0, 0], [100, 0]]));
    const {map, interaction} = modify([line]);
    const events: string[] = [];
    interaction.on('modifystart', () => events.push('start'));
    interaction.on('modifyend', () => events.push('end'));
    fire(map, 'pointerdown', px(101, 1));
    fire(map, 'pointerdrag', px(100, 80), {dragging: true});
    expect(coordinates(line)).toEqual([[0, 0], [100, 0]]);
    fire(map, 'pointerup', px(100, 80), {dragging: true});
    expect(coordinates(line)).toEqual([[0, 0], [100, 80]]);
    expect(events).toEqual(['start', 'end']);
  });

  it('adds a vertex on an edge and removes it with Alt+click', () => {
    const line = new Feature(new LineString([[0, 0], [100, 0]]));
    const {map} = modify([line]);
    drag(map, px(50, 2), px(50, 60));
    expect(coordinates(line)).toEqual([[0, 0], [50, 60], [100, 0]]);
    click(map, px(50, 60), {altKey: true});
    expect(coordinates(line)).toEqual([[0, 0], [100, 0]]);
    click(map, px(100, 0), {altKey: true}); // a line keeps two vertices
    expect(coordinates(line)).toEqual([[0, 0], [100, 0]]);
  });

  it('moves shared vertices together and keeps rings closed', () => {
    const left = new Feature(new Polygon([[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]]));
    const right = new Feature(new Polygon([[[100, 0], [200, 0], [200, 100], [100, 100], [100, 0]]]));
    const {map} = modify([left, right]);
    drag(map, px(100, 100), px(120, 140));
    expect(coordinates(left)[0][2]).toEqual([120, 140]);
    expect(coordinates(right)[0][3]).toEqual([120, 140]);
    drag(map, px(0, 0), px(-20, -20));
    expect(coordinates(left)[0][0]).toEqual([-20, -20]);
    expect(coordinates(left)[0][4]).toEqual([-20, -20]);
    // a new vertex on the common edge goes into both
    drag(map, px(110, 70), px(150, 70));
    expect(coordinates(left)[0]).toHaveLength(6);
    expect(coordinates(right)[0]).toHaveLength(6);
  });

  it('edits the features of a selection only', () => {
    const [a, b] = [new Feature(new Point([0, 0])), new Feature(new Point([100, 0]))];
    const {map} = setup([a, b]);
    const select = new Select();
    map.addInteraction(select);
    map.addInteraction(new Modify({features: select.getFeatures()}));
    drag(map, px(100, 0), px(100, 50));
    expect(coordinates(b)).toEqual([100, 0]);
    click(map, px(100, 0));
    drag(map, px(100, 0), px(100, 50));
    expect(coordinates(b)).toEqual([100, 50]);
  });

  it('hides the highlight of a shape while it is dragged', () => {
    const line = new Feature(new LineString([[0, 0], [100, 0]]));
    const {map} = setup([line]);
    const select = new Select();
    map.addInteraction(select);
    map.addInteraction(new Modify({features: select.getFeatures()}));
    click(map, px(50, 0));
    fire(map, 'pointerdown', px(100, 0));
    fire(map, 'pointerdrag', px(100, 60), {dragging: true});
    expect(select.getOverlay().getGeometries()).toHaveLength(0);
    fire(map, 'pointerup', px(100, 60), {dragging: true});
    expect(select.getOverlay().getGeometries()).toHaveLength(1);
  });

  it('changes the height of a 3D vertex with Shift', () => {
    const feature = new Feature(new Point([0, 0, 100]));
    const source = new VectorSource({features: [feature]});
    const {map} = setup([], '3d', 1);
    map.addLayer(new Vector3DLayer({source}));
    map.addInteraction(new Modify({source}));
    const from = map.getPixelFromCoordinate([0, 0, 100])!;
    const to = map.getPixelFromCoordinate([0, 0, 180])!;
    drag(map, from, to, {shiftKey: true});
    const [x, y, z] = coordinates(feature);
    expect([x, y]).toEqual([0, 0]);
    expect(z).toBeCloseTo(180, -1);
    // without Shift it moves in the horizontal plane at its height
    drag(map, map.getPixelFromCoordinate([0, 0, z])!, map.getPixelFromCoordinate([50, 40, z])!);
    expect(coordinates(feature)).toEqual([50, 40, z]);
  });
});

describe('Modify in 3D', () => {
  const tunnel = () => new Feature(new LineString([[-100, 0, 0], [0, 0, -80], [100, 0, 0]]));
  const context = (mode: 'absolute' | 'clampToGround' = 'absolute') => {
    const feature = tunnel();
    const source = new VectorSource({features: [feature]});
    const {map} = setup([], '3d', 1);
    map.addLayer(new Vector3DLayer({source, altitudeMode: mode}));
    const select = new Select();
    const modify = new Modify({features: select.getFeatures()});
    map.addInteraction(select);
    map.addInteraction(modify);
    const pixel = (c: number[]) => map.getPixelFromCoordinate(mode === 'absolute' ? c : [c[0], c[1], 0])!;
    return {map, feature, select, modify, pixel};
  };

  it('marks the vertices of selected features only, underground ones too', () => {
    const {map, select, modify, pixel} = context();
    expect(modify.getOverlay().getGeometries()).toHaveLength(0);
    click(map, pixel([-100, 0, 0]));
    expect(select.getFeatures().getLength()).toBe(1);
    // the line and its three vertices
    expect(modify.getOverlay().getGeometries().length).toBeGreaterThanOrEqual(4);
    select.getFeatures().clear();
    expect(modify.getOverlay().getGeometries()).toHaveLength(0);
  });

  it('sets the height of the clicked vertex', () => {
    const {map, feature, select, modify, pixel} = context();
    const events: string[] = [];
    modify.on('modifyend', () => events.push('end'));
    select.getFeatures().push(feature);
    expect(modify.setVertexHeight(10)).toBe(false); // none clicked yet
    click(map, pixel([0, 0, -80]));
    expect(modify.getActiveVertex()!.coordinate).toEqual([0, 0, -80]);
    expect(events).toEqual([]);
    expect(modify.setVertexHeight(-30)).toBe(true);
    expect(coordinates(feature)).toEqual([[-100, 0, 0], [0, 0, -30], [100, 0, 0]]);
    expect(events).toEqual(['end']);
    click(map, px(300, 200)); // away from it
    expect(modify.getActiveVertex()).toBeNull();
  });

  it('has no height to set on the ground', () => {
    const {map, feature, select, modify, pixel} = context('clampToGround');
    select.getFeatures().push(feature);
    click(map, pixel([0, 0, -80]));
    expect(modify.setVertexHeight(5)).toBe(false);
  });
});

describe('Snap', () => {
  const context = (features: Feature[], options: ConstructorParameters<typeof Snap>[0] = {}) => {
    const {map, source} = setup(features);
    const drawn = new VectorSource();
    map.addInteraction(new Draw({type: 'Point', source: drawn}));
    const snap = new Snap({source, ...options});
    map.addInteraction(snap);
    const draw = (pixel: number[]) => {
      click(map, pixel);
      return coordinates(drawn.getFeatures().at(-1)!);
    };
    return {map, source, snap, draw};
  };

  it('moves the pointer to vertices and edges', () => {
    const {draw, snap} = context([new Feature(new LineString([[0, 0], [100, 0]]))]);
    const events: string[] = [];
    snap.on('snap', () => events.push('snap'));
    snap.on('unsnap', () => events.push('unsnap'));
    expect(draw(px(96, 5))).toEqual([100, 0]);
    expect(draw(px(40, 7))).toEqual([40, 0]);
    expect(draw(px(40, 30))).toEqual([40, 30]);
    expect(events[0]).toBe('snap');
    expect(events.at(-1)).toBe('unsnap');
  });

  it('finds crossings', () => {
    const {draw} = context([new Feature(new LineString([[-100, 0], [100, 0]])), new Feature(new LineString([[30, -100], [30, 100]]))], {intersection: true});
    expect(draw(px(34, 4))).toEqual([30, 0]);
  });

  it('does not hold a dragged vertex at its old place', () => {
    const line = new Feature(new LineString([[0, 0], [100, 0]]));
    const {map, source} = context([line]);
    map.getInteractions().insertAt(0, new Modify({source}));
    drag(map, px(100, 0), px(104, 3));
    expect(coordinates(line)).toEqual([[0, 0], [104, 3]]);
  });
});
