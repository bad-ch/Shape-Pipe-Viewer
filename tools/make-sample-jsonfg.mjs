// Writes examples/data/sample-jsonfg.json: one feature of every JSON-FG geometry type, in a grid on the flat land of
// the Grosses Moos (Switzerland). The coordinates are Swiss LV95 (EPSG:2056), in metres, so arcs are true circles.
import {writeFileSync} from 'node:fs';

const CONF = 'http://www.opengis.net/spec/json-fg-1/1.0/conf/';
/** Heights of the solids: a little below the ground of about 431 m. */
const GROUND = 429;
/** Distance between the grid cells in metres. */
const CELL = 260;

const features = [];

/**
 * Adds a feature to the next cell: four in a row, the first row in the south. `build` gets the functions which place
 * offsets (metres from the cell centre, height above ground) in the cell.
 */
function add(name, featureType, build, extra = {}) {
  const i = features.length;
  const cx = 2574600 + (i % 4) * CELL;
  const cy = 1204100 + Math.floor(i / 4) * CELL;
  const p = (dx, dy, dz) => (dz === undefined ? [cx + dx, cy + dy] : [cx + dx, cy + dy, GROUND + dz]);
  const line = (...offsets) => offsets.map((o) => p(...o));
  const place = build({p, line});
  features.push({type: 'Feature', id: i + 1, featureType, ...extra, geometry: null, place, properties: {name}});
}

const g = (type, coordinates) => ({type, coordinates});
const group = (type, geometries) => ({type, geometries});
/** Closed ring around a rectangle, counterclockwise. */
const box = (line, x0, y0, x1, y1) => line([x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]);
/** Closed regular polygon. */
const ngon = (line, n, x, y, r) => line(...Array.from({length: n + 1}, (_, k) => [x + r * Math.cos((2 * Math.PI * (k % n)) / n), y + r * Math.sin((2 * Math.PI * (k % n)) / n)].map(Math.round)));
/** A circle as five positions of a circular string. */
const circle = (line, x, y, r) => g('CircularString', line([x + r, y], [x, y + r], [x - r, y], [x, y - r], [x + r, y]));
/** A stadium shape: two straight sides and two half circles. */
const stadium = (line, w, r) =>
  group('CompoundCurve', [
    g('LineString', line([-w, -r], [w, -r])),
    g('CircularString', line([w, -r], [w + r, 0], [w, r])),
    g('LineString', line([w, r], [-w, r])),
    g('CircularString', line([-w, r], [-w - r, 0], [-w, -r])),
  ]);

// ---- the types of GeoJSON, here in another projection -----------------------------------------------------------------

add('Point', 'point', ({p}) => g('Point', p(0, 0)));
add('MultiPoint', 'point', ({line}) => g('MultiPoint', ngon(line, 5, 0, 0, 70).slice(0, -1)));
add('LineString (measured)', 'line', ({line}) => ({
  ...g('LineString', line([-90, -50], [-40, 40], [0, -30], [45, 55], [90, -10]).map((c, i) => [...c, i * 100])),
  measures: {enabled: true, unit: 'm'},
}));
add('MultiLineString', 'line', ({line}) => g('MultiLineString', [-50, 0, 50].map((y) => line([-90, y], [-30, y + 25], [30, y - 25], [90, y]))));
add('Polygon with a hole', 'area', ({line}) => g('Polygon', [ngon(line, 6, 0, 0, 95), box(line, -30, -30, 30, 30).reverse()]));
add('MultiPolygon', 'area', ({line}) => g('MultiPolygon', [[box(line, -90, -20, -20, 60)], [box(line, 10, -70, 90, 0)], [line([10, 20], [90, 20], [50, 85], [10, 20])]]));
add('GeometryCollection', 'mixed', ({p, line}) =>
  group('GeometryCollection', [g('Point', p(-55, 55)), g('LineString', line([-90, -70], [0, 10], [90, 70])), g('Polygon', [box(line, 10, -80, 85, -15)])]),
);

// ---- circular arcs ----------------------------------------------------------------------------------------------------

add('CircularString', 'arc', ({line}) => g('CircularString', line([-100, 0], [-50, 50], [0, 0], [50, -50], [100, 0])));
add('Circle', 'arc', ({line}) => circle(line, 0, 0, 80));
add('CompoundCurve', 'curve', ({line}) =>
  group('CompoundCurve', [
    g('LineString', line([-90, -60], [40, -60])),
    g('CircularString', line([40, -60], [100, 0], [40, 60])),
    g('LineString', line([40, 60], [-40, 60])),
    g('CircularString', line([-40, 60], [-70, 30], [-40, 0])),
    g('LineString', line([-40, 0], [20, 0])),
  ]),
);
add('CurvePolygon with a hole', 'curved area', ({line}) => group('CurvePolygon', [stadium(line, 45, 65), circle(line, 0, 0, 30)]));
add('MultiCurve', 'curve', ({line}) =>
  group('MultiCurve', [
    g('CircularString', line([-90, 20], [0, 85], [90, 20])),
    group('CompoundCurve', [g('LineString', line([-90, -20], [-20, -20])), g('CircularString', line([-20, -20], [0, 0], [20, -20])), g('LineString', line([20, -20], [90, -20]))]),
    g('LineString', line([-90, -70], [90, -70])),
  ]),
);
add('MultiSurface', 'curved area', ({line}) =>
  group('MultiSurface', [
    group('CurvePolygon', [group('CompoundCurve', [g('CircularString', line([-80, 10], [0, 90], [80, 10])), g('LineString', line([80, 10], [-80, 10]))])]),
    g('Polygon', [box(line, -80, -80, 80, -20)]),
  ]),
);

// ---- prisms: a base extruded from `lower` to `upper` ------------------------------------------------------------------

const prism = (base, height) => ({type: 'Prism', base, lower: GROUND, upper: GROUND + height});

add('Prism of a point (mast)', 'mast', ({p}) => prism(g('Point', p(0, 0)), 150), {time: {interval: ['2026-03-01', '..']}});
add('Prism of a line (wall)', 'wall', ({line}) => prism(g('LineString', line([-90, -50], [-30, 40], [30, -40], [90, 50])), 40));
add('Prism of a polygon (courtyard block)', 'building', ({line}) => prism(g('Polygon', [box(line, -80, -70, 80, 70), box(line, -35, -30, 35, 30).reverse()]), 55), {
  time: {date: '2026-06-15'},
});
add('MultiPrism (towers)', 'building', ({line}) => ({
  type: 'MultiPrism',
  prisms: [
    prism(g('Polygon', [box(line, -85, -40, -35, 10)]), 70),
    prism(g('Polygon', [ngon(line, 6, 20, 30, 35)]), 110),
    prism(g('Polygon', [ngon(line, 24, 55, -50, 30)]), 45),
  ],
}));

// ---- polyhedra: shells of faces ---------------------------------------------------------------------------------------

/** The six faces of a box, normals outwards. */
function cuboid(p, x0, y0, z0, x1, y1, z1) {
  const v = (i) => p(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0);
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [1, 3, 7, 5],
    [3, 2, 6, 7],
    [2, 0, 4, 6],
  ].map((face) => [[...face, face[0]].map(v)]);
}

add('Polyhedron (house with a gable roof)', 'building', ({p}) => {
  const face = (...corners) => [[...corners, corners[0]].map((c) => p(...c))];
  const [a, b, c, d] = [[-80, -45, 0], [80, -45, 0], [80, 45, 0], [-80, 45, 0]];
  const [e, f, h, i] = [[-80, -45, 40], [80, -45, 40], [80, 45, 40], [-80, 45, 40]];
  const [west, east] = [[-80, 0, 80], [80, 0, 80]];
  const shell = [face(a, d, c, b), face(a, b, f, e), face(c, d, i, h), face(b, c, h, east, f), face(d, a, e, west, i), face(e, f, east, west), face(h, i, west, east)];
  return g('Polyhedron', [shell]);
});
add('MultiPolyhedron (hollow block and pyramid)', 'building', ({p}) => {
  // the second shell of a polyhedron is a void: cut the block open to see it
  const block = [cuboid(p, -95, -45, 0, -5, 45, 70), cuboid(p, -75, -25, 15, -25, 25, 55).map((face) => [face[0].slice().reverse()])];
  const base = [p(15, -45, 0), p(95, -45, 0), p(95, 35, 0), p(15, 35, 0)];
  const apex = p(55, -5, 90);
  const pyramid = [[...base, base[0]].reverse(), ...base.map((c, k) => [c, base[(k + 1) % 4], apex, c])].map((ring) => [ring]);
  return g('MultiPolyhedron', [block, [pyramid]]);
});

const collection = {
  type: 'FeatureCollection',
  conformsTo: ['core', 'circular-arcs', 'prisms', 'polyhedra', 'measures', 'types-schemas'].map((c) => CONF + c),
  // horizontal LV95, heights LN02
  coordRefSys: ['http://www.opengis.net/def/crs/EPSG/0/2056', 'http://www.opengis.net/def/crs/EPSG/0/5728'],
  features,
};

// one line per feature: readable without a screen per coordinate
const head = JSON.stringify({...collection, features: []}).slice(0, -2);
const file = new URL('../examples/data/sample-jsonfg.json', import.meta.url);
writeFileSync(file, `${head}\n${features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`);
console.log(`${features.length} features written to ${file.pathname}`);
