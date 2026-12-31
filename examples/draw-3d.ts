// Drawing and editing 3D features: a Vector3DLayer with absolute heights. New vertices get the height of the ground. A
// feature selected for editing shows its underground parts, and a clicked vertex gets a height control.
import Feature from 'spv/Feature';
import {LineString, Point} from 'spv/geom/geometries';
import Draw, {type DrawType} from 'spv/interaction/Draw';
import Modify from 'spv/interaction/Modify';
import Select from 'spv/interaction/Select';
import Snap from 'spv/interaction/Snap';
import Vector3DLayer from 'spv/layer/Vector3D';
import {fromLonLat} from 'spv/proj';
import VectorSource from 'spv/source/Vector';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {onKeys, Toolbar} from './interaction-toolbar';

type Tool = 'edit' | 'Point' | 'LineString' | 'Polygon';

const style = new Style({
  fill: new Fill({color: 'rgba(255,45,85,0.35)'}),
  stroke: new Stroke({color: '#ff2d55', width: 4}),
  image: new CircleStyle({radius: 7, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#111', width: 2})}),
});

const at = (lon: number, lat: number, height: number) => [...fromLonLat([lon, lat]), height];

const example: Example = {
  id: 'draw-3d',
  group: 'Interaction',
  title: 'Draw and edit in 3D (Vector3DLayer)',
  description:
    'Draw points, lines and polygons which keep the height of the ground (geometryLayout XYZ) in a Vector3DLayer with absolute heights. In edit mode, click a feature to select it: its underground parts show faded. Click a vertex to set its height with the control beside it – Zermatt.',
  create: (target) => {
    const source = new VectorSource({
      features: [
        // a cableway above the ground
        new Feature(new LineString([at(7.748, 46.0207, 1650), at(7.766, 46.0222, 2350), at(7.7835, 46.0196, 2700), at(7.802, 46.0177, 3150)])),
        new Feature(new Point(at(7.766, 46.0222, 2350))),
        // a funicular through the mountain: only its ends can be seen until it is selected
        new Feature(new LineString([at(7.7485, 46.0235, 1615), at(7.757, 46.0215, 1700), at(7.766, 46.0195, 1900), at(7.7755, 46.0178, 2365)])),
      ],
    });
    const layer = new Vector3DLayer({properties: {title: '3D features'}, source, altitudeMode: 'absolute', style});
    const map = createMap(target, {center: [7.768, 46.019], zoom: 13.2, headingDeg: 25, tiltDeg: 62, exaggeration: 1, osm: true, layers: [layer]});

    const select = new Select();
    // only selected features are edited
    const modify = new Modify({features: select.getFeatures()});
    const snap = new Snap({source});
    let draw: Draw | null = null;
    let snapping = true;

    // a surface between corners at ground height would cut through the mountain: a new polygon is made level, at the
    // height of its highest corner
    const level = (feature: Feature) => {
      const geometry = feature.getGeometry()!;
      if (geometry.getType() !== 'Polygon') return;
      let top = -Infinity;
      geometry.forEachCoordinate((c) => (top = Math.max(top, c[2])));
      geometry.forEachCoordinate((c) => (c[2] = top));
      geometry.changed();
    };

    const toolbar = new Toolbar(map);
    const choose = (tool: Tool) => {
      if (draw) {
        draw.abortDrawing();
        map.removeInteraction(draw);
        draw = null;
      }
      map.removeInteraction(select);
      map.removeInteraction(modify);
      map.removeInteraction(snap);
      if (tool === 'edit') {
        map.addInteraction(select);
        map.addInteraction(modify);
      } else {
        select.getFeatures().clear();
        draw = new Draw({source, type: tool as DrawType, geometryLayout: 'XYZ'});
        draw.on('drawend', (e: any) => level(e.feature));
        map.addInteraction(draw);
      }
      if (snapping) map.addInteraction(snap);
    };
    toolbar.choice<Tool>({edit: 'Edit', Point: 'Point', LineString: 'Line', Polygon: 'Polygon'}, 'edit', choose);
    toolbar.toggle('Snap to features', true, (on) => {
      snapping = on;
      map.removeInteraction(snap);
      if (on) map.addInteraction(snap);
    });
    toolbar.actions({Finish: () => draw?.finishDrawing(), Cancel: () => draw?.abortDrawing()});
    toolbar.text('note', 'Edit: click a feature to select it, drag a vertex or edge. Click a vertex to set its height (↕ or type it), or Shift+drag. Alt+click removes a vertex.');
    const status = toolbar.text('status');
    modify.on('modifyend', (e: any) => {
      const heights: number[] = [];
      e.features.forEach((f: Feature) => f.getGeometry()!.forEachCoordinate((c) => heights.push(c[2] ?? 0)));
      status(`Heights ${Math.round(Math.min(...heights))} – ${Math.round(Math.max(...heights))} m`);
    });
    onKeys({
      Enter: () => draw?.finishDrawing(),
      Backspace: () => draw?.removeLastPoint(),
      Escape: () => {
        draw?.abortDrawing();
        select.getFeatures().clear();
      },
    });
    return map;
  },
};

export default example;
