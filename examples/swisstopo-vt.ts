// Style of the swisstopo base map vector tiles (ch.swisstopo.base.vt) for the canvas renderer (no labels).
import Feature from 'spv/Feature';
import {Polygon} from 'spv/geom/geometries';
import VectorLayer from 'spv/layer/Vector';
import VectorSource from 'spv/source/Vector';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import CircleStyle from 'spv/style/Circle';

/** MVT layers that are drawn; the others are not even decoded. */
export const SWISSTOPO_VT_LAYERS = ['landuse', 'landcover', 'contour_line', 'water', 'waterway', 'transportation', 'building', 'boundary', 'mountain_peak'];

/** Paper colour below the tiles (which have no background of their own). */
export function swisstopoBackground(): VectorLayer {
  const h = 20037508.342789244;
  const world = new Polygon([[[-h, -h], [h, -h], [h, h], [-h, h], [-h, -h]]]);
  return new VectorLayer({properties: {title: 'Background'}, source: new VectorSource({features: [new Feature({geometry: world})]}), style: new Style({fill: new Fill({color: '#f3f1ea'})})});
}

const cache = new Map<string, Style>();
function cached(key: string, create: () => Style): Style {
  let style = cache.get(key);
  if (!style) cache.set(key, (style = create()));
  return style;
}
const area = (color: string, zIndex: number) => cached(`a${color}${zIndex}`, () => new Style({fill: new Fill({color}), zIndex}));
const line = (color: string, width: number, zIndex: number, lineDash?: number[]) =>
  cached(`l${color}${width}${zIndex}${lineDash}`, () => new Style({stroke: new Stroke({color, width, lineDash}), zIndex}));

/** `[casing colour, colour, width in px at zoom 14, minimum zoom]` */
const ROADS: Record<string, [string, string, number, number]> = {
  motorway: ['#a8481c', '#f28c38', 5, 0],
  trunk: ['#a8481c', '#f5a34a', 4.5, 0],
  primary: ['#a07a1e', '#fbd25a', 4, 9],
  secondary: ['#a08c3c', '#fde78a', 3.2, 10],
  tertiary: ['#8d887c', '#ffffff', 3, 11],
  minor: ['#9a968c', '#ffffff', 2, 12.5],
  service: ['#9a968c', '#ffffff', 1.5, 13.5],
};

export function swisstopoStyle(feature: Feature, resolution: number): Style | Style[] | null {
  const zoom = Math.log2(156543.03392804097 / resolution);
  const cls: string = feature.get('class') ?? '';
  switch (feature.get('layer')) {
    case 'landuse':
      return cls === 'residential' ? area('#e6e1d8', 1) : null;
    case 'landcover':
      if (cls === 'wood') return area('rgba(148,190,120,0.75)', 2);
      if (cls === 'ice') return area('#e2f2fb', 2);
      if (cls === 'rock') return area('#d6d2ca', 2);
      return area('rgba(196,218,160,0.6)', 2);
    case 'contour_line':
      if (zoom < 13 || cls === 'water') return null;
      return line(cls === 'land' ? 'rgba(160,105,55,0.4)' : 'rgba(80,80,80,0.35)', 0.8, 3);
    case 'water':
      return area('#9fc9ee', 4);
    case 'waterway':
      if (cls === 'shoreline' || cls === 'riverbank') return line('#5b96cc', 0.8, 5);
      return cls === 'river' || zoom >= 12 ? line('#6aa6dc', cls === 'river' ? 2 : 1, 5) : null;
    case 'building':
      return cached('building', () => new Style({fill: new Fill({color: '#b9aca0'}), stroke: new Stroke({color: '#8b7d70', width: 0.6}), zIndex: 6}));
    case 'transportation': {
      if (cls.startsWith('mask_')) return null;
      if (cls === 'rail') return zoom < 10 ? null : [line('#4a4a4a', 2.4, 30), line('#ffffff', 1, 31, [6, 6])];
      if (cls === 'cable_car' || cls === 'drag_lift') return line('#222222', 1, 32, [10, 3]);
      const road = ROADS[cls];
      if (!road) return zoom < 13.5 ? null : line('rgba(120,80,50,0.85)', 1, 10, [5, 3]); // tracks, paths, footways
      const [casing, color, width, minZoom] = road;
      if (zoom < minZoom) return null;
      const w = Math.round(width * Math.min(1.5, Math.max(0.35, 2 ** ((zoom - 14) / 2))) * 4) / 4;
      // bigger roads on top; all casings below all fills
      const rank = 10 - Object.keys(ROADS).indexOf(cls);
      return [line(casing, w + 1.5, 11 + rank), line(color, w, 21 + rank)];
    }
    case 'boundary': {
      const level = Number(feature.get('admin_level'));
      if (level > 4) return null;
      return line('rgba(150,60,150,0.7)', level <= 2 ? 2.5 : 1.5, 40, [8, 4]);
    }
    case 'mountain_peak':
      return cached('peak', () => new Style({image: new CircleStyle({radius: 3, fill: new Fill({color: '#3b2f26'}), stroke: new Stroke({color: '#ffffff', width: 1})}), zIndex: 50}));
    default:
      return null;
  }
}
