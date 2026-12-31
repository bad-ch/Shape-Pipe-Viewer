// Click on the terrain and read its height in metres above sea level.
import TileLayer from 'spv/layer/Tile';
import {getTransform} from 'spv/proj';
import type Projection from 'spv/proj/Projection';
import {sampleRasterAt, type default as DTMSource} from 'spv/source/DTM';
import DTMSwissALTI3D from 'spv/source/DTMSwissALTI3D';
import XYZ from 'spv/source/XYZ';
import {awsTerrainTiles, createMap, type Example} from './common';

/** Samples per side of the elevation tile read for a click: finer than the 2 m of the data at the deepest level. */
const GRID_SIZE = 257;

/**
 * Height (m above sea level) at `[x, y]` from the finest level of the DTM. The terrain on screen is coarser the farther
 * it is from the camera, so its surface can be many metres off; this value does not depend on the current view.
 */
async function dtmHeight(source: DTMSource, projection: Projection, [x, y]: number[]): Promise<number | undefined> {
  const tileCoord = source.getTileGrid(projection).getTileCoordForCoordAndZ([x, y], source.getMaxZoom(projection));
  const tile = await source.loadElevationTile(tileCoord, projection, GRID_SIZE);
  if (!tile) return undefined;
  const {data, width, height, extent} = tile;
  // the samples sit on the tile edges, a raster's samples in the middle of its cells
  const half = (extent[2] - extent[0]) / (width - 1) / 2;
  const value = sampleRasterAt({data, width, height, extent: [extent[0] - half, extent[1] - half, extent[2] + half, extent[3] + half]}, x, y);
  return Number.isNaN(value) ? undefined : value;
}

const CSS = `
.ele-pin{position:absolute;z-index:4;left:0;top:0;width:0;height:0;pointer-events:none;font:12px/1.35 system-ui,sans-serif}
.ele-pin[hidden]{display:none}
.ele-pin i{position:absolute;left:-7px;top:-7px;width:10px;height:10px;border-radius:50%;background:#ff2d55;border:2px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.5)}
.ele-pin div{position:absolute;bottom:14px;left:0;transform:translateX(-50%);white-space:nowrap;text-align:center;padding:7px 12px;border-radius:9px;
  background:rgba(16,30,48,.93);color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.3)}
.ele-pin b{display:block;font-size:19px;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.ele-pin small{color:#aebdd0}
`;

const example: Example = {
  id: 'dtm-click-height',
  group: 'Interaction',
  title: 'Click for height above sea level',
  description:
    'Click anywhere on the terrain to read its height in metres above sea level, taken from the finest level of the DTM (swissALTI3D, 2 m; AWS terrain tiles outside of Switzerland). Esc removes the marker – Matterhorn.',
  create: (target) => {
    const dtm = new DTMSwissALTI3D({fallback: awsTerrainTiles()});
    const map = createMap(target, {
      center: [7.6586, 45.9763],
      zoom: 13.5,
      headingDeg: 230,
      tiltDeg: 62,
      exaggeration: 1,
      dtm,
      layers: [
        new TileLayer({
          properties: {title: 'SWISSIMAGE orthophoto'},
          source: new XYZ({
            url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
            maxZoom: 19,
            attributions: '© swisstopo SWISSIMAGE',
            crossOrigin: 'anonymous',
          }),
        }),
      ],
    });

    const style = document.createElement('style');
    style.textContent = CSS;
    const pin = document.createElement('div');
    pin.className = 'ele-pin';
    pin.hidden = true;
    pin.innerHTML = '<i></i><div role="status"><b></b><small></small></div>';
    target.append(style, pin);
    const value = pin.querySelector('b')!;
    const detail = pin.querySelector('small')!;

    /** `[x, y]` of the marker; a new array per click, so that late answers for earlier clicks are recognised. */
    let marked: number[] | null = null;

    // the marker sticks to its place on the terrain while the camera moves
    const place = () => {
      const pixel = marked && map.getPixelFromCoordinate(marked);
      pin.hidden = !pixel;
      if (pixel) pin.style.transform = `translate(${pixel[0]}px, ${pixel[1]}px)`;
    };
    map.on('postrender', place);

    const show = (height: number) => (value.textContent = `${height.toLocaleString('en', {minimumFractionDigits: 1, maximumFractionDigits: 1})} m a.s.l.`);

    map.on('singleclick', async (e: any) => {
      const view = map.getView();
      const {origin, direction} = view.getRayForPixel(e.pixel);
      // only hits of the terrain itself: the sky has no height
      const hit = map.getTerrain()!.intersectRay(origin, direction, map);
      if (!hit) return;
      const point = [hit[0], hit[1]];
      marked = point;
      const [lon, lat] = getTransform(view.getProjection(), 'EPSG:4326')(point, undefined, 2);
      value.textContent = '…';
      detail.textContent = `${lat.toFixed(5)}° N, ${lon.toFixed(5)}° E`;
      place();

      try {
        const height = await dtmHeight(dtm, view.getProjection(), point);
        if (marked === point) show(height ?? hit[2]);
      } catch (error) {
        console.warn('height lookup failed', error);
        if (marked !== point) return;
        show(hit[2]);
        detail.textContent += ' · approximate';
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      marked = null;
      place();
    });

    return map;
  },
};

export default example;
