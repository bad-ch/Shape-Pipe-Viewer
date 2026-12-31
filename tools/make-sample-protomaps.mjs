// Writes examples/data/sample-protomaps.pmtiles: the Protomaps basemap (OpenStreetMap, ODbL) of the Interlaken region,
// cut out of a daily planet build with HTTP range requests. It does what `pmtiles extract --bbox=…` of the pmtiles CLI
// does, without needing that tool. Protomaps asks not to use the builds in a map directly, so the sample is a copy.
//
//   node tools/make-sample-protomaps.mjs [YYYYMMDD]     (a build of https://maps.protomaps.com/builds)
import {writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {PMTiles, zxyToTileId} from 'pmtiles';

/** `[minLon, minLat, maxLon, maxLat]` */
const BBOX = [7.78, 46.63, 7.95, 46.73];

async function latestBuild() {
  const builds = await (await fetch('https://build-metadata.protomaps.dev/builds.json')).json();
  return builds.map((b) => b.key).sort().at(-1);
}

const key = process.argv[2] ? `${process.argv[2]}.pmtiles` : await latestBuild();
const archive = new PMTiles(`https://build.protomaps.com/${key}`);
const header = await archive.getHeader();

/** Tile column / row (from the north) of a position. */
const column = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const row = (lat, z) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z);

const coords = [];
for (let z = header.minZoom; z <= header.maxZoom; ++z) {
  for (let x = column(BBOX[0], z); x <= column(BBOX[2], z); ++x) {
    for (let y = row(BBOX[3], z); y <= row(BBOX[1], z); ++y) coords.push([z, x, y]);
  }
}
// the order of the tile ids is the order of the data in a "clustered" archive
coords.sort((a, b) => zxyToTileId(...a) - zxyToTileId(...b));
console.log(`${coords.length} tiles of ${key}`);

const tiles = [];
for (let i = 0; i < coords.length; i += 8) {
  const batch = coords.slice(i, i + 8);
  const responses = await Promise.all(batch.map((c) => archive.getZxy(...c)));
  responses.forEach((response, k) => {
    // `getZxy` decompresses the tiles
    if (response) tiles.push({id: zxyToTileId(...batch[k]), data: gzipSync(new Uint8Array(response.data), {level: 9})});
  });
}

/** The directory of a PMTiles v3 archive: columns of varints. */
function directory(entries) {
  const bytes = [];
  const varint = (value) => {
    let v = value;
    while (v > 0x7f) {
      bytes.push((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    bytes.push(v);
  };
  varint(entries.length);
  entries.forEach((e, i) => varint(e.id - (i ? entries[i - 1].id : 0)));
  entries.forEach(() => varint(1)); // run length
  entries.forEach((e) => varint(e.data.length));
  // 0 = right behind the previous tile, else offset + 1
  entries.forEach((_, i) => varint(i ? 0 : 1));
  return gzipSync(new Uint8Array(bytes), {level: 9});
}

const HEADER_LENGTH = 127;
const root = directory(tiles);
// the header and the root directory have to fit into the first 16 KiB, which readers fetch at once
if (HEADER_LENGTH + root.length > 16384) throw new Error('Too many tiles: leaf directories would be needed, make the area smaller');
const metadata = gzipSync(JSON.stringify(await archive.getMetadata()));
const dataLength = tiles.reduce((sum, t) => sum + t.data.length, 0);

const head = Buffer.alloc(HEADER_LENGTH);
head.write('PMTiles');
head.writeUInt8(3, 7);
const rootOffset = HEADER_LENGTH;
const metadataOffset = rootOffset + root.length;
const dataOffset = metadataOffset + metadata.length;
[rootOffset, root.length, metadataOffset, metadata.length, dataOffset, 0, dataOffset, dataLength, tiles.length, tiles.length, tiles.length].forEach((v, i) =>
  head.writeBigUInt64LE(BigInt(v), 8 + i * 8),
);
const GZIP = 2;
const MVT = 1;
head.set([1 /* clustered */, GZIP, GZIP, MVT, header.minZoom, header.maxZoom], 96);
const center = [(BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2];
BBOX.forEach((v, i) => head.writeInt32LE(Math.round(v * 1e7), 102 + i * 4));
head.writeUInt8(12, 118);
center.forEach((v, i) => head.writeInt32LE(Math.round(v * 1e7), 119 + i * 4));

const file = Buffer.concat([head, root, metadata, ...tiles.map((t) => t.data)]);
writeFileSync(new URL('../examples/data/sample-protomaps.pmtiles', import.meta.url), file);
console.log(`examples/data/sample-protomaps.pmtiles: ${tiles.length} tiles, ${(file.length / 1e6).toFixed(1)} MB`);
