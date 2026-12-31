import type {Plugin} from 'vite';

// Minimal OGC API – Maps / Tiles facade (dev server only). Lets the examples demonstrate OGCMap / OGCMapTile (rendered from
// the public terrestris OSM WMS) without depending on a flaky public demo server, and OGCVectorTile with swisstopo data:
// swisstopo publishes its vector tiles as TileJSON + {z}/{x}/{y}.pbf only, not as OGC API – Tiles.
const WMS = 'https://ows.terrestris.de/osm/service';
const HALF = 20037508.342789244;

const SWISSTOPO_TILES = 'https://vectortiles.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0';
// coverage and deepest level of the swisstopo tileset (its tiles.json)
const SWISSTOPO_BOUNDS = [3.57, 44.18, 13.66, 48.88];
const SWISSTOPO_MAX_ZOOM = 14;

function tileMatrixSetLimits(bounds: number[], maxZoom: number) {
  const [west, south, east, north] = bounds;
  const x = (lon: number) => (lon + 180) / 360;
  const y = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
  return Array.from({length: maxZoom + 1}, (_, z) => {
    const n = 2 ** z;
    return {tileMatrix: String(z), minTileRow: Math.floor(y(north) * n), maxTileRow: Math.floor(y(south) * n), minTileCol: Math.floor(x(west) * n), maxTileCol: Math.floor(x(east) * n)};
  });
}

/** OGC API – Tiles tileset metadata; the tiles themselves are requested from swisstopo (which sends CORS headers). */
const swisstopoTileSet = {
  title: 'swisstopo base map (vector tiles)',
  dataType: 'vector',
  crs: 'http://www.opengis.net/def/crs/EPSG/0/3857',
  tileMatrixSetURI: 'http://www.opengis.net/def/tilematrixset/OGC/1.0/WebMercatorQuad',
  tileMatrixSetLimits: tileMatrixSetLimits(SWISSTOPO_BOUNDS, SWISSTOPO_MAX_ZOOM),
  links: [
    {rel: 'http://www.opengis.net/def/rel/ogc/1.0/tiling-scheme', type: 'application/json', href: '/mock-ogcapi/tileMatrixSets/WebMercatorQuad'},
    {rel: 'item', type: 'application/vnd.mapbox-vector-tile', href: `${SWISSTOPO_TILES}/{tileMatrix}/{tileCol}/{tileRow}.pbf`, templated: true},
  ],
};

const webMercatorQuad = {
  id: 'WebMercatorQuad',
  crs: 'http://www.opengis.net/def/crs/EPSG/0/3857',
  orderedAxes: ['X', 'Y'],
  tileMatrices: Array.from({length: SWISSTOPO_MAX_ZOOM + 1}, (_, z) => ({
    id: String(z),
    cellSize: (2 * HALF) / 256 / 2 ** z,
    pointOfOrigin: [-HALF, HALF],
    matrixWidth: 2 ** z,
    matrixHeight: 2 ** z,
    tileWidth: 256,
    tileHeight: 256,
  })),
};

const documents: Record<string, object> = {
  '/mock-ogcapi/collections/swisstopo-base/tiles/WebMercatorQuad': swisstopoTileSet,
  '/mock-ogcapi/tileMatrixSets/WebMercatorQuad': webMercatorQuad,
};

function crsCode(value: string | null): string {
  if (!value) return 'CRS:84';
  const m = /(?:EPSG[:/](?:0\/)?|crs\/EPSG\/0\/)(\d+)$/i.exec(value);
  if (m) return `EPSG:${m[1]}`;
  return /CRS.?84/i.test(value) ? 'CRS:84' : value;
}

async function getMap(bbox: number[], crs: string, width: number, height: number): Promise<Response> {
  const q = new URLSearchParams({service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'OSM-WMS', styles: '', crs, bbox: bbox.join(','), width: String(width), height: String(height), format: 'image/png', transparent: 'true'});
  // WMS 1.3.0 + EPSG:4326 would be lat/lon; the facade only forwards CRS:84 (lon/lat) or projected CRSs
  return fetch(`${WMS}?${q}`, {headers: {'user-agent': 'Mozilla/5.0 spv-examples'}});
}

export default function ogcApiMock(): Plugin {
  return {
    name: 'spv-ogcapi-mock',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '', 'http://localhost');
        if (!url.pathname.startsWith('/mock-ogcapi/') && url.pathname !== '/mock-wfs') return next();
        const document = documents[url.pathname];
        if (document) {
          res.setHeader('content-type', 'application/json');
          return res.end(JSON.stringify(document));
        }
        try {
          let upstream: Response | undefined;
          let m: RegExpExecArray | null;
          if (url.pathname === '/mock-ogcapi/collections/osm/map') {
            const bbox = (url.searchParams.get('bbox') ?? '-180,-85,180,85').split(',').map(Number);
            const crs = crsCode(url.searchParams.get('bbox-crs') ?? url.searchParams.get('crs'));
            upstream = await getMap(bbox, crs, Number(url.searchParams.get('width') ?? 512), Number(url.searchParams.get('height') ?? 512));
          } else if ((m = /^\/mock-ogcapi\/collections\/osm\/map\/tiles\/WebMercatorQuad\/(\d+)\/(\d+)\/(\d+)$/.exec(url.pathname))) {
            const [z, row, col] = [Number(m[1]), Number(m[2]), Number(m[3])];
            const size = (2 * HALF) / 2 ** z;
            const minX = -HALF + col * size;
            const maxY = HALF - row * size;
            upstream = await getMap([minX, maxY - size, minX + size, maxY], 'EPSG:3857', 256, 256);
          } else if (url.pathname === '/mock-wfs') {
            // WFS 1.1.0 GetFeature facade (GeoJSON, lon/lat) over the ldproxy zoomstack OGC API – Features service
            const typeName = (url.searchParams.get('typeName') ?? url.searchParams.get('typename') ?? '').replace(/^.*:/, '');
            let bbox = (url.searchParams.get('bbox') ?? '').split(',').slice(0, 4).map(Number);
            // WFS >= 1.1.0 with EPSG:4326 sends lat/lon axis order, ldproxy expects lon/lat
            if (bbox.length === 4 && /4326$/.test(url.searchParams.get('bbox')!.split(',')[4] ?? url.searchParams.get('srsName') ?? '')) bbox = [bbox[1], bbox[0], bbox[3], bbox[2]];
            const limit = url.searchParams.get('maxFeatures') ?? url.searchParams.get('count') ?? '500';
            let query = `f=json&limit=${limit}`;
            if (bbox.length === 4 && bbox.every(Number.isFinite)) query += `&bbox=${bbox.join(',')}`;
            const r = await fetch(`https://demo.ldproxy.net/zoomstack/collections/${typeName}/items?${query}`);
            res.statusCode = r.status;
            res.setHeader('content-type', 'application/json');
            return res.end(Buffer.from(await r.arrayBuffer()));
          }
          if (!upstream) {
            res.statusCode = 404;
            return res.end('not found');
          }
          res.statusCode = upstream.status;
          res.setHeader('content-type', upstream.headers.get('content-type') ?? 'image/png');
          res.setHeader('cache-control', 'public, max-age=3600');
          res.end(Buffer.from(await upstream.arrayBuffer()));
        } catch (e) {
          res.statusCode = 502;
          res.end(String(e));
        }
      });
    },
  };
}
