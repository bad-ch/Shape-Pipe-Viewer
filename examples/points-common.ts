// Shared by the cluster and heat map examples: earthquakes of the USGS catalog as point features, and a slider.
import VectorSource from 'spv/source/Vector';
import GeoJSON from 'spv/format/GeoJSON';
import TerrainLayer from 'spv/layer/Terrain';
import {awsTerrainTiles} from './common';

/** `bbox`: `[west, south, east, north]` in degrees. The points have the properties `mag`, `place` and `time`. */
export function earthquakes(bbox: [number, number, number, number], since: string, minMagnitude: number): VectorSource {
  const [west, south, east, north] = bbox;
  return new VectorSource({
    url: `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${since}&endtime=2027-01-01&minmagnitude=${minMagnitude}&minlongitude=${west}&minlatitude=${south}&maxlongitude=${east}&maxlatitude=${north}`,
    format: new GeoJSON(),
    attributions: 'Earthquakes: <a href="https://earthquake.usgs.gov/fdsnws/event/1/">USGS</a>',
  });
}

/** Terrain which is draped also when zoomed out to a whole country. */
export function regionTerrain(): TerrainLayer {
  return new TerrainLayer({source: awsTerrainTiles(), minDrapeZoom: 3, properties: {title: 'Terrain'}});
}

/** Adds a slider to the panel of the viewer. */
export function panelSlider(label: string, min: number, max: number, value: number, onChange: (value: number) => void): void {
  const row = document.createElement('label');
  const name = document.createElement('span');
  const input = document.createElement('input');
  const out = document.createElement('span');
  name.textContent = label;
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.value = out.textContent = String(value);
  input.addEventListener('input', () => {
    out.textContent = input.value;
    onChange(+input.value);
  });
  row.append(name, input, out);
  document.getElementById('ctl')?.appendChild(row);
}
