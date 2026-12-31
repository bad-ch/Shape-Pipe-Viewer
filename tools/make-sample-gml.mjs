// Writes examples/data/sample-gml.gml: GML 3.2 features with simple geometries, arcs, curved surfaces and solids on the
// flat land of the Grosses Moos (Switzerland). The coordinates are Swiss LV95 (EPSG:2056), in metres.
import {writeFileSync} from 'node:fs';

/** Heights of the solids: a little below the ground of about 431 m. */
const GROUND = 429;
/** Distance between the grid cells in metres. */
const CELL = 260;

const features = [];
let ids = 0;

/** A geometry element with its own `gml:id`. */
const gml = (name, content, attributes = '') => `<gml:${name} gml:id="g${++ids}"${attributes}>${content}</gml:${name}>`;
const tag = (name, content) => `<gml:${name}>${content}</gml:${name}>`;

/**
 * Adds a feature to the next cell: four in a row, the first row in the south. `build` gets the functions which write
 * offsets (metres from the cell centre, height above ground) as `gml:pos` or `gml:posList`.
 */
function add(name, featureType, build) {
  const i = features.length;
  const cx = 2574600 + (i % 4) * CELL;
  const cy = 1203300 + Math.floor(i / 4) * CELL;
  const p = (dx, dy, dz) => (dz === undefined ? [cx + dx, cy + dy] : [cx + dx, cy + dy, GROUND + dz]).join(' ');
  const pos = (...offset) => tag('pos', p(...offset));
  const list = (...offsets) => tag('posList', offsets.map((o) => p(...o)).join(' '));
  features.push(`  <spv:featureMember>
    <spv:feature gml:id="f.${i + 1}">
      <spv:geometry>${build({pos, list})}</spv:geometry>
      <spv:name>${name}</spv:name>
      <spv:featureType>${featureType}</spv:featureType>
    </spv:feature>
  </spv:featureMember>`);
}

/** Closed ring around a rectangle, counterclockwise. */
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const ring = (list, offsets) => tag('LinearRing', list(...offsets));
const polygon = (list, exterior, ...interiors) => gml('Polygon', tag('exterior', ring(list, exterior)) + interiors.map((i) => tag('interior', ring(list, i))).join(''));
const lineString = (list, ...offsets) => gml('LineString', list(...offsets));
/** A curve of segments: `['Arc' | 'ArcString' | 'Circle' | 'LineStringSegment', ...offsets]`. */
const curve = (list, ...segments) => gml('Curve', tag('segments', segments.map(([name, ...offsets]) => tag(name, list(...offsets))).join('')));
const members = (name, property, items) => gml(name, items.map((item) => tag(property, item)).join(''));
/** A polygon whose rings are made of curves. */
const curvedPolygon = (exterior, ...interiors) => {
  const boundary = (name, curves) => tag(name, tag('Ring', curves.map((c) => tag('curveMember', c)).join('')));
  return boundary('exterior', exterior) + interiors.map((i) => boundary('interior', i)).join('');
};

// ---- points, lines and polygons ---------------------------------------------------------------------------------------

add('Point', 'point', ({pos}) => gml('Point', pos(0, 0)));
add('MultiPoint', 'point', ({pos}) => members('MultiPoint', 'pointMember', [[-60, -40], [0, 50], [60, -40], [0, -10]].map((o) => gml('Point', pos(...o)))));
add('LineString', 'line', ({list}) => lineString(list, [-90, -50], [-40, 40], [0, -30], [45, 55], [90, -10]));
add('MultiCurve of LineStrings', 'line', ({list}) =>
  members('MultiCurve', 'curveMember', [-50, 0, 50].map((y) => lineString(list, [-90, y], [-30, y + 25], [30, y - 25], [90, y]))),
);
add('Polygon with a hole', 'area', ({list}) => polygon(list, [[-90, -70], [90, -70], [90, 40], [0, 90], [-90, 40], [-90, -70]], box(-30, -30, 30, 30).reverse()));
add('MultiSurface of polygons', 'area', ({list}) =>
  members('MultiSurface', 'surfaceMember', [polygon(list, box(-90, -20, -20, 60)), polygon(list, box(10, -70, 90, 0)), polygon(list, [[10, 20], [90, 20], [50, 85], [10, 20]])]),
);
add('MultiGeometry', 'mixed', ({pos, list}) =>
  members('MultiGeometry', 'geometryMember', [gml('Point', pos(-55, 55)), lineString(list, [-90, -70], [0, 10], [90, 70]), polygon(list, box(10, -80, 85, -15))]),
);

// ---- circular arcs ----------------------------------------------------------------------------------------------------

add('Curve with an ArcString', 'arc', ({list}) => curve(list, ['ArcString', [-100, 0], [-50, 50], [0, 0], [50, -50], [100, 0]]));
add('Curve with a Circle', 'arc', ({list}) => curve(list, ['Circle', [80, 0], [0, 80], [-80, 0]]));
add('Curve of lines and arcs', 'curve', ({list}) =>
  curve(
    list,
    ['LineStringSegment', [-90, -60], [40, -60]],
    ['Arc', [40, -60], [100, 0], [40, 60]],
    ['LineStringSegment', [40, 60], [-40, 60]],
    ['Arc', [-40, 60], [-70, 30], [-40, 0]],
    ['LineStringSegment', [-40, 0], [20, 0]],
  ),
);
add('Polygon with curved rings', 'curved area', ({list}) =>
  gml(
    'Polygon',
    curvedPolygon(
      [
        curve(
          list,
          ['LineStringSegment', [-45, -65], [45, -65]],
          ['Arc', [45, -65], [110, 0], [45, 65]],
          ['LineStringSegment', [45, 65], [-45, 65]],
          ['Arc', [-45, 65], [-110, 0], [-45, -65]],
        ),
      ],
      [curve(list, ['Circle', [30, 0], [0, 30], [-30, 0]])],
    ),
  ),
);
add('Surface with two patches', 'curved area', ({list}) =>
  gml(
    'Surface',
    tag(
      'patches',
      tag('PolygonPatch', curvedPolygon([curve(list, ['Arc', [-80, 10], [0, 90], [80, 10]]), lineString(list, [80, 10], [-80, 10])])) +
        tag('PolygonPatch', tag('exterior', ring(list, box(-80, -80, 80, -20)))),
    ),
  ),
);

// ---- solids: a shell of faces, voids as interior shells --------------------------------------------------------------

/** A face with corners `[x, y, height]`. */
const face = (list, corners, attributes) => gml('Polygon', tag('exterior', ring(list, [...corners, corners[0]])), attributes);
const surfaceMember = (content) => tag('surfaceMember', content);
const shell = (faces) => tag('Shell', faces.join(''));
const solid = (exterior, ...interiors) =>
  gml('Solid', tag('exterior', shell(exterior)) + interiors.map((i) => tag('interior', shell(i))).join(''), ' srsDimension="3"');
/** The six faces of a box, normals outwards. */
function cuboid(x0, y0, z0, x1, y1, z1) {
  const v = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  return [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [1, 3, 7, 5], [3, 2, 6, 7], [2, 0, 4, 6]].map((corners) => corners.map(v));
}

add('Solid (house with a gable roof)', 'building', ({list}) => {
  const [a, b, c, d] = [[-80, -45, 0], [80, -45, 0], [80, 45, 0], [-80, 45, 0]];
  const [e, f, h, i] = [[-80, -45, 40], [80, -45, 40], [80, 45, 40], [-80, 45, 40]];
  const [west, east] = [[-80, 0, 80], [80, 0, 80]];
  const faces = [[a, d, c, b], [a, b, f, e], [c, d, i, h], [b, c, h, east, f], [d, a, e, west, i], [e, f, east, west], [h, i, west, east]];
  return solid(faces.map((corners) => surfaceMember(face(list, corners))));
});
add('Solid with a void (hollow block)', 'building', ({list}) =>
  solid(
    cuboid(-80, -60, 0, 80, 60, 70).map((corners) => surfaceMember(face(list, corners))),
    cuboid(-55, -35, 15, 55, 35, 55).map((corners) => surfaceMember(face(list, corners.slice().reverse()))),
  ),
);
add('CompositeSolid (towers sharing a wall)', 'building', ({list}) => {
  const shared = `wall${ids}`;
  const low = cuboid(-90, -45, 0, 0, 45, 50);
  const high = cuboid(0, -45, 0, 70, 45, 110);
  // face 3 of the low box is the common wall: written once, referenced by the high one
  const first = low.map((corners, k) => surfaceMember(k === 3 ? gml('Polygon', tag('exterior', ring(list, [...corners, corners[0]]))).replace(/gml:id="g\d+"/, `gml:id="${shared}"`) : face(list, corners)));
  const second = high.filter((_, k) => k !== 5).map((corners) => surfaceMember(face(list, corners)));
  second.push(surfaceMember(gml('OrientableSurface', `<gml:baseSurface xlink:href="#${shared}"/>`, ' orientation="-"')));
  // the part of the high tower above the low one
  second.push(surfaceMember(face(list, [[0, -45, 50], [0, -45, 110], [0, 45, 110], [0, 45, 50]])));
  return members('CompositeSolid', 'solidMember', [solid(first), solid(second)]);
});

const text = `<?xml version="1.0" encoding="UTF-8"?>
<spv:FeatureCollection xmlns:spv="urn:spv:features" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink">
  <gml:boundedBy>
    <gml:Envelope srsName="urn:ogc:def:crs:EPSG::2056">
      <gml:lowerCorner>2574500 1203200</gml:lowerCorner>
      <gml:upperCorner>2575500 1204200</gml:upperCorner>
    </gml:Envelope>
  </gml:boundedBy>
${features.join('\n')}
</spv:FeatureCollection>
`;
const file = new URL('../examples/data/sample-gml.gml', import.meta.url);
writeFileSync(file, text);
console.log(`${features.length} features written to ${file.pathname}`);
