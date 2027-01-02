// `Cluster` source: any vector source with points is wrapped by it; the layers stay ordinary vector layers.
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import Cluster from 'spv/source/Cluster';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import FontIcon from 'spv/style/FontIcon';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import type Feature from 'spv/Feature';
import {createMap, type Example} from './common';
import {earthquakes, panelSlider, regionTerrain} from './points-common';

const SINGLE = new Style({image: new CircleStyle({radius: 5, fill: new Fill({color: '#ffd400'}), stroke: new Stroke({color: '#000', width: 1})})});

/**
 * A disc with the number of points, larger and redder for more of them. It stands on the ground and leans back, towards a
 * camera which looks down on it.
 */
function clusterStyle(): (feature: Feature) => Style {
  const styles = new Map<number, Style>();
  return (feature) => {
    const count = (feature.get('features') as Feature[]).length;
    let style = styles.get(count);
    if (!style) {
      const color = count < 10 ? '#2563eb' : count < 100 ? '#d97706' : '#dc2626';
      const image = new FontIcon({
        glyph: String(count),
        font: 'sans-serif',
        fontWeight: 'bold',
        size: count === 1 ? 16 : Math.round(24 + 9 * Math.log10(count)),
        color: '#fff',
        background: new Fill({color}),
        stroke: new Stroke({color: '#fff', width: 2}),
        rotationX: Math.PI / 4,
      });
      styles.set(count, (style = new Style({image, zIndex: count})));
    }
    return style;
  };
}

const example: Example = {
  id: 'vector-cluster',
  group: 'Clusters and heat maps (point sources)',
  title: 'Cluster layer',
  description:
    'Cluster wraps a vector source with points (here earthquakes of magnitude 4 and more around Japan since 2020, GeoJSON of the USGS) and groups what is closer than "Distance" px on screen. Shown by a Vector3DLayer with icons standing on the terrain; the layer switcher also has the points without clustering.',
  create: (target) => {
    const points = earthquakes([123, 24, 148, 46], '2020-01-01', 4);
    const clusters = new Cluster({source: points, distance: 45, minDistance: 20});
    const map = createMap(target, {
      center: [137.5, 36],
      zoom: 5.6,
      tiltDeg: 40,
      exaggeration: 3,
      haze: null,
      osm: true,
      terrain: regionTerrain(),
      layers: [
        new VectorLayer({
          properties: {title: 'Points (not clustered)'},
          visible: false,
          source: points,
          style: SINGLE,
        }),
        new Vector3DLayer({
          properties: {title: 'Clusters (3D icons)'},
          source: clusters,
          altitudeMode: 'clampToGround',
          style: clusterStyle(),
        }),
      ],
    });
    panelSlider('Distance', 10, 120, clusters.getDistance(), (v) => clusters.setDistance(v));
    panelSlider('Min. distance', 0, 120, clusters.getMinDistance(), (v) => clusters.setMinDistance(v));
    return map;
  },
};

export default example;
