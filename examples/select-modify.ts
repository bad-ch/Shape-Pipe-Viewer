// Selecting features with a click, changing the selected ones with the Modify interaction and snapping them to their
// neighbours. A second Select highlights what is under the mouse.
import {pointerMove} from 'spv/events/condition';
import Modify from 'spv/interaction/Modify';
import Select from 'spv/interaction/Select';
import Snap from 'spv/interaction/Snap';
import VectorLayer from 'spv/layer/Vector';
import VectorSource from 'spv/source/Vector';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {onKeys, Toolbar} from './interaction-toolbar';
import {readGeoJSON} from './vector-edit-geometry';

const SAMPLE_URL = new URL('./data/edit-sample.geojson', import.meta.url).href;

const style = new Style({
  fill: new Fill({color: 'rgba(230,60,60,0.25)'}),
  stroke: new Stroke({color: '#c01818', width: 3}),
  image: new CircleStyle({radius: 7, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#111', width: 2})}),
});

const example: Example = {
  id: 'select-modify',
  group: 'Interaction',
  title: 'Select, modify and snap',
  description:
    'Click selects, Shift+click adds or removes. Drag a vertex of a selected feature, drag an edge to add one, Alt+click removes one; Snap joins them to other features. Delete removes the selection – Zermatt.',
  create: (target) => {
    const source = new VectorSource();
    const layer = new VectorLayer({properties: {title: 'Sample features'}, source, renderBuffer: 10, style});
    const map = createMap(target, {center: [7.758, 46.003], zoom: 13, tiltDeg: 40, exaggeration: 1.2, osm: true, layers: [layer]});

    const hover = new Select({condition: pointerMove, style: new Style({stroke: new Stroke({color: '#ffb000', width: 5}), image: new CircleStyle({radius: 10, stroke: new Stroke({color: '#ffb000', width: 3})})})});
    const select = new Select();
    const selected = select.getFeatures();
    const modify = new Modify({features: selected});
    const snap = new Snap({source, intersection: true});
    // the last one added sees the events first: Snap before Modify before Select
    for (const interaction of [hover, select, modify, snap]) map.addInteraction(interaction);

    const toolbar = new Toolbar(map);
    toolbar.toggle('Modify selected', true, (on) => modify.setActive(on));
    toolbar.toggle('Snap to features', true, (on) => snap.setActive(on));
    toolbar.toggle('Highlight on hover', true, (on) => hover.setActive(on));
    const remove = () => {
      for (const feature of [...selected.getArray()]) source.removeFeature(feature);
    };
    toolbar.actions({'Delete selected': remove, 'Clear selection': () => selected.clear()});
    const status = toolbar.text('status', 'Nothing selected');
    const showStatus = () => status(selected.getLength() ? `Selected: ${selected.getArray().map((f) => f.get('name') ?? f.getGeometry()!.getType()).join(', ')}` : 'Nothing selected');
    selected.on(['add', 'remove'], showStatus);
    const note = toolbar.text('note');
    modify.on('modifyend', (e: any) => note(`Modified ${e.features.getLength()} feature(s).`));
    onKeys({Delete: remove, Escape: () => selected.clear()});

    void fetch(SAMPLE_URL)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((text) => source.addFeatures(readGeoJSON(text)))
      .catch((error) => note(`Could not load the sample: ${error.message}.`));
    return map;
  },
};

export default example;
