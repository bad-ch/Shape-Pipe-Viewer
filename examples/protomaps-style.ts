// Style of the Protomaps basemap vector tiles (schema v4, the layers and their `kind`) for the canvas renderer (no labels).
import type Feature from 'spv/Feature';
import CircleStyle from 'spv/style/Circle';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';

/** MVT layers that are drawn; the others (`places`, `transit`) are not even decoded. */
export const PROTOMAPS_LAYERS = ['earth', 'landcover', 'landuse', 'water', 'roads', 'buildings', 'boundaries', 'pois'];

const cache = new Map<string, Style>();
function cached(key: string, create: () => Style): Style {
  let style = cache.get(key);
  if (!style) cache.set(key, (style = create()));
  return style;
}
const area = (color: string, zIndex: number) => cached(`a${color}${zIndex}`, () => new Style({fill: new Fill({color}), zIndex}));
const line = (color: string, width: number, zIndex: number, lineDash?: number[]) =>
  cached(`l${color}${width}${zIndex}${lineDash}`, () => new Style({stroke: new Stroke({color, width, lineDash}), zIndex}));

/** Colours of the `kind`s of `landcover` (low zoom levels) and `landuse`; others are not filled. */
const LAND: Record<string, string> = {
  forest: '#b5d29f',
  wood: '#b5d29f',
  scrub: '#c9dbad',
  grassland: '#d3e4b5',
  grass: '#d3e4b5',
  meadow: '#d3e4b5',
  park: '#cbe3b0',
  garden: '#cbe3b0',
  golf_course: '#cbe3b0',
  pitch: '#c4dcb4',
  playground: '#c4dcb4',
  cemetery: '#c8d8be',
  allotments: '#d9ddb8',
  farmland: '#ece9cd',
  wetland: '#c3dccf',
  glacier: '#e6f4fb',
  bare_rock: '#d8d4cc',
  barren: '#d8d4cc',
  sand: '#f1e6bd',
  beach: '#f1e6bd',
  residential: '#e8e3da',
  urban_area: '#e8e3da',
  commercial: '#ecdfd9',
  industrial: '#dfdbe2',
  railway: '#dfdbe2',
  school: '#efe6cc',
  hospital: '#f2dede',
  pedestrian: '#f0ebe2',
  platform: '#cfc8be',
  military: '#e3dccb',
};

/** `[casing colour, colour, width in px at zoom 14, minimum zoom]` */
type Road = [string, string, number, number];
const ROADS: Record<string, Road> = {
  highway: ['#a8481c', '#f28c38', 5, 0],
  major_road: ['#a07a1e', '#fbd25a', 3.5, 8],
  minor_road: ['#9a968c', '#ffffff', 2, 12],
};

/** A road of the given class: casing below, fill above, bigger classes on top. */
function road(kind: string, detail: string, zoom: number, tunnel: boolean): Style[] | null {
  const [casing, color, width, minZoom] = ROADS[kind];
  if (zoom < minZoom) return null;
  const narrow = detail === 'service' || detail.endsWith('_link') ? 0.7 : 1;
  const w = Math.round(width * narrow * Math.min(1.5, Math.max(0.35, 2 ** ((zoom - 14) / 2))) * 4) / 4;
  const rank = kind === 'highway' ? 3 : kind === 'major_road' ? 2 : 1;
  const dash = tunnel ? [4, 4] : undefined;
  return [line(casing, w + 1.5, 20 + rank, dash), line(tunnel ? '#e9e4d8' : color, w, 30 + rank)];
}

export function protomapsStyle(feature: Feature, resolution: number): Style | Style[] | null {
  const zoom = Math.log2(156543.03392804097 / resolution);
  const kind: string = feature.get('kind') ?? '';
  const detail: string = feature.get('kind_detail') ?? '';
  const type = feature.getGeometry()!.getType();
  const isLine = type.endsWith('LineString');
  const isArea = type.endsWith('Polygon');
  switch (feature.get('layer')) {
    case 'earth':
      return isArea ? area('#f3f1ea', 0) : null;
    case 'landcover':
      return isArea && LAND[kind] ? area(LAND[kind], 1) : null;
    case 'landuse':
      return isArea && LAND[kind] ? area(LAND[kind], 2) : null;
    case 'water':
      if (isArea) return area('#9fc9ee', 4);
      if (!isLine) return null;
      return detail === 'river' || kind === 'river' ? line('#6aa6dc', 2, 5) : zoom >= 12 ? line('#6aa6dc', 1, 5) : null;
    case 'roads': {
      if (!isLine) return null;
      if (ROADS[kind]) return road(kind, detail, zoom, !!feature.get('is_tunnel'));
      if (kind === 'rail') return zoom < 10 ? null : [line('#4a4a4a', 2.4, 40), line('#ffffff', 1, 41, [6, 6])];
      if (kind === 'aerialway') return line('#222222', 1, 42, [10, 3]);
      if (kind === 'ferry') return line('#5b7fb8', 1, 15, [6, 4]);
      return zoom < 13.5 ? null : line('rgba(120,80,50,0.85)', 1, 10, [5, 3]); // tracks, paths, footways
    }
    case 'buildings':
      return isArea ? cached('building', () => new Style({fill: new Fill({color: '#b9aca0'}), stroke: new Stroke({color: '#8b7d70', width: 0.6}), zIndex: 6})) : null;
    case 'boundaries':
      return isLine && (kind === 'country' || kind === 'region') ? line('rgba(150,60,150,0.7)', kind === 'country' ? 2.5 : 1.5, 45, [8, 4]) : null;
    case 'pois':
      return kind === 'peak'
        ? cached('peak', () => new Style({image: new CircleStyle({radius: 3, fill: new Fill({color: '#3b2f26'}), stroke: new Stroke({color: '#ffffff', width: 1})}), zIndex: 50}))
        : null;
    default:
      return null;
  }
}
