// Generates the offline sample DTMs used by the examples from one public elevation tile
// (Mapzen/AWS Terrain Tiles, GeoTIFF, EPSG:3857, z8/53/96 = Colorado Front Range):
//   examples/data/colorado.tif  (GeoTIFF, nodata -32768)
//   examples/data/colorado.asc  (ESRI ASCII Grid, EPSG:3857 metres)
import {fromArrayBuffer} from 'geotiff';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'examples', 'data');
fs.mkdirSync(dir, {recursive: true});
const url = 'https://s3.amazonaws.com/elevation-tiles-prod/geotiff/8/53/96.tif';
const res = await fetch(url);
if (!res.ok) throw new Error(`${url}: ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
fs.writeFileSync(path.join(dir, 'colorado.tif'), buf);

const tiff = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const image = await tiff.getImage();
const [w, h] = [image.getWidth(), image.getHeight()];
const [minX, minY, maxX] = image.getBoundingBox();
const cell = (maxX - minX) / w;
const nodata = -9999;
const [band] = await image.readRasters({samples: [0]});
const lines = [`ncols ${w}`, `nrows ${h}`, `xllcorner ${minX}`, `yllcorner ${minY}`, `cellsize ${cell}`, `NODATA_value ${nodata}`];
for (let r = 0; r < h; r++) {
  const row = new Array(w);
  for (let c = 0; c < w; c++) {
    const v = band[r * w + c];
    row[c] = v === -32768 ? nodata : Math.round(v);
  }
  lines.push(row.join(' '));
}
fs.writeFileSync(path.join(dir, 'colorado.asc'), lines.join('\n') + '\n');
console.log('written', dir);
