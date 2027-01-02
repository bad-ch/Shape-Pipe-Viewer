// `HeatmapLayer`: the density of the points of any vector source, draped on the terrain.
import HeatmapLayer from 'spv/layer/Heatmap';
import VectorLayer from 'spv/layer/Vector';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {earthquakes, panelSlider, regionTerrain} from './points-common';

const example: Example = {
  id: 'vector-heatmap',
  group: 'Clusters and heat maps (point sources)',
  title: 'Heat map',
  description:
    'HeatmapLayer draws the density of the points of a vector source (here earthquakes of magnitude 2.5 and more in California and Nevada since 2022, GeoJSON of the USGS), weighted by their magnitude, draped on the terrain. The layer switcher also has the points themselves.',
  create: (target) => {
    const points = earthquakes([-125, 32, -114, 42], '2022-01-01', 2.5);
    // thousands of points overlap: each adds little, strong earthquakes more than weak ones
    let weight = 20;
    const heatmap = new HeatmapLayer({
      properties: {title: 'Heat map'},
      source: points,
      opacity: 0.85,
      radius: 6,
      blur: 12,
      weight: (feature) => ((feature.get('mag') - 2) / 8) * (weight / 100),
    });
    const map = createMap(target, {
      center: [-119.5, 36.8],
      zoom: 6,
      tiltDeg: 40,
      exaggeration: 3,
      haze: null,
      osm: true,
      terrain: regionTerrain(),
      layers: [
        heatmap,
        new VectorLayer({
          properties: {title: 'Points'},
          visible: false,
          source: points,
          style: new Style({image: new CircleStyle({radius: 2, fill: new Fill({color: '#000'})})}),
        }),
      ],
    });
    panelSlider('Radius', 1, 30, heatmap.getRadius(), (v) => heatmap.setRadius(v));
    panelSlider('Blur', 0, 40, heatmap.getBlur(), (v) => heatmap.setBlur(v));
    panelSlider('Weight %', 1, 100, weight, (v) => {
      weight = v;
      // the weight function is the same: tell the layer that it has to be drawn again
      heatmap.changed();
    });
    return map;
  },
};

export default example;
