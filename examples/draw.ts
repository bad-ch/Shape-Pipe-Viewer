// Drawing points, lines, polygons, boxes and circles on the terrain with the Draw interaction, snapping to what is
// already there.
import VectorLayer from 'spv/layer/Vector';
import Draw, {createBox, type DrawOptions} from 'spv/interaction/Draw';
import Snap from 'spv/interaction/Snap';
import VectorSource from 'spv/source/Vector';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {onKeys, Toolbar} from './interaction-toolbar';

type Shape = 'point' | 'line' | 'polygon' | 'box' | 'circle';

const SHAPES: Record<Shape, string> = {point: 'Point', line: 'Line', polygon: 'Polygon', box: 'Box', circle: 'Circle'};

const OPTIONS: Record<Shape, Omit<DrawOptions, 'source'>> = {
  point: {type: 'Point'},
  line: {type: 'LineString'},
  polygon: {type: 'Polygon'},
  box: {type: 'Circle', geometryFunction: createBox()},
  circle: {type: 'Circle'},
};

const HINTS: Record<Shape, string> = {
  point: 'Click to add a point.',
  line: 'Click to add vertices; click the last one again (or double click) to finish. Shift+drag draws freehand.',
  polygon: 'Click to add corners; click the first one (or double click) to finish. Shift+drag draws freehand.',
  box: 'Click two opposite corners, or Shift+drag.',
  circle: 'Click the centre, then the rim, or Shift+drag.',
};

const style = new Style({
  fill: new Fill({color: 'rgba(230,60,60,0.3)'}),
  stroke: new Stroke({color: '#c01818', width: 3}),
  image: new CircleStyle({radius: 7, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#111', width: 2})}),
});

const example: Example = {
  id: 'draw',
  group: 'Interaction',
  title: 'Draw shapes (Draw, Snap)',
  description:
    'Draw points, lines, polygons, boxes and circles on the terrain. The sketch is three.js geometry; the finished features are draped. Snap joins new vertices to existing ones. Enter finishes, Backspace removes the last vertex, Esc cancels – Zermatt.',
  create: (target) => {
    const source = new VectorSource();
    const layer = new VectorLayer({properties: {title: 'Drawn features'}, source, renderBuffer: 10, style});
    const map = createMap(target, {center: [7.748, 46.015], zoom: 14, tiltDeg: 45, exaggeration: 1.2, osm: true, layers: [layer]});

    let draw: Draw | null = null;
    // added again after every new Draw: the last interaction sees the events first
    const snap = new Snap({source});
    let snapping = true;
    const toolbar = new Toolbar(map);
    const setStatus = (text: string) => status(text);

    const choose = (shape: Shape) => {
      if (draw) {
        draw.abortDrawing();
        map.removeInteraction(draw);
      }
      map.removeInteraction(snap);
      draw = new Draw({source, ...OPTIONS[shape]});
      map.addInteraction(draw);
      if (snapping) map.addInteraction(snap);
      hint(HINTS[shape]);
    };

    let hint: (text: string) => void = () => {};
    const press = toolbar.choice<Shape>(SHAPES, 'polygon', (shape) => choose(shape));
    toolbar.toggle('Snap to features', true, (on) => {
      snapping = on;
      map.removeInteraction(snap);
      if (on) map.addInteraction(snap);
    });
    toolbar.actions({
      Finish: () => draw!.finishDrawing(),
      'Undo vertex': () => draw!.removeLastPoint(),
      Cancel: () => draw!.abortDrawing(),
      'Remove all': () => source.clear(),
    });
    hint = toolbar.text('note');
    const status = toolbar.text('status');
    press('polygon');

    source.on('change', () => setStatus(`${source.getFeatures().length} features`));
    setStatus('0 features');
    onKeys({Enter: () => draw!.finishDrawing(), Backspace: () => draw!.removeLastPoint(), Escape: () => draw!.abortDrawing()});
    return map;
  },
};

export default example;
