// Writes examples/data/lookout.dae: a timber lookout tower with a mountain hut in COLLADA 1.5 (metres, Z up, +Y north),
// georeferenced through the geographic location of its asset. No dependencies.
//   node tools/make-sample-collada.mjs
import {writeFileSync} from 'node:fs';

/** `[r, g, b]` and, for glass, the opacity. */
const COLORS = {
  stone: [0.56, 0.55, 0.53],
  timber: [0.55, 0.36, 0.2],
  planks: [0.72, 0.54, 0.33],
  roof: [0.62, 0.2, 0.15],
  plaster: [0.92, 0.89, 0.8],
  door: [0.2, 0.3, 0.24],
  glass: [0.45, 0.68, 0.88, 0.6],
  steel: [0.3, 0.32, 0.35],
  flag: [0.85, 0.1, 0.1],
  white: [0.96, 0.96, 0.96],
};

const geometries = new Map();

const subtract = (a, b) => a.map((v, i) => v - b[i]);
const cross = ([ax, ay, az], [bx, by, bz]) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
const normalize = (v) => v.map((x) => x / Math.hypot(...v));
const format = (values) => values.map((v) => Math.round(v * 1e4) / 1e4 + 0).join(' ');

/** A closed solid from flat faces (corners counterclockwise seen from outside), stored once per id. */
function geometry(id, material, faces) {
  if (geometries.has(id)) return id;
  const positions = [];
  const normals = [];
  const indices = [];
  for (const [n, face] of faces.entries()) {
    const first = positions.length / 3;
    for (const corner of face) positions.push(...corner);
    normals.push(...normalize(cross(subtract(face[1], face[0]), subtract(face[2], face[0]))));
    for (let i = 2; i < face.length; i++) for (const corner of [0, i - 1, i]) indices.push(first + corner, n);
  }
  geometries.set(id, {material, positions, normals, indices});
  return id;
}

/** A solid between a bottom and a top quadrangle, both counterclockwise seen from above. */
const loft = (id, material, bottom, top) =>
  geometry(id, material, [
    [...bottom].reverse(),
    top,
    ...bottom.map((corner, i) => [corner, bottom[(i + 1) % 4], top[(i + 1) % 4], top[i]]),
  ]);

const square = (x, y, z, halfX, halfY = halfX) => [
  [x - halfX, y - halfY, z],
  [x + halfX, y - halfY, z],
  [x + halfX, y + halfY, z],
  [x - halfX, y + halfY, z],
];

/** An axis aligned box from `min` to `max`. */
const box = (id, material, [x0, y0, z0], [x1, y1, z1]) => loft(id, material, square((x0 + x1) / 2, (y0 + y1) / 2, z0, (x1 - x0) / 2, (y1 - y0) / 2), square((x0 + x1) / 2, (y0 + y1) / 2, z1, (x1 - x0) / 2, (y1 - y0) / 2));

/** A node which places a geometry (several nodes may share one), or a group of nodes. */
const instance = (name, geometryId, translate = [0, 0, 0], turn = 0) => ({name, geometryId, translate, turn});
const group = (name, children, translate = [0, 0, 0], turn = 0) => ({name, children, translate, turn});

// ---- lookout tower -------------------------------------------------------------------------------------------------------

const DECK = 16;
const LEVELS = [0, 4, 8, 12, DECK];
/** Half width of the tower at a height: it gets slimmer upwards. */
const half = (z) => 3.2 - (z / DECK) * 1.2;

const tower = [];
// the foundation reaches down, so that the model can stand on sloping ground
tower.push(instance('Foundation', box('foundation', 'stone', [-4, -4, -3], [4, 4, 0.4])));

for (const [sx, sy, name] of [[-1, -1, 'south west'], [1, -1, 'south east'], [1, 1, 'north east'], [-1, 1, 'north west']]) {
  const post = loft(`post-${name.replace(' ', '-')}`, 'timber', square(sx * half(0), sy * half(0), 0.4, 0.2), square(sx * half(DECK), sy * half(DECK), DECK, 0.16));
  tower.push(instance(`Post ${name}`, post));
}

for (const [level, z] of LEVELS.slice(1).entries()) {
  const h = half(z);
  const beam = box(`beam-${level}`, 'timber', [-h - 0.1, -0.08, -0.12], [h + 0.1, 0.08, 0.12]);
  tower.push(group(`Ring ${level + 1}`, [0, 1, 2, 3].map((side) => group(`Side ${side + 1}`, [instance(`Beam ${level + 1}.${side + 1}`, beam, [0, -h, z - 0.2])], [0, 0, 0], side * 90))));
}

// flights of stairs, one per level, going back and forth inside the tower
for (let level = 0; level < 4; level++) {
  const step = box('step', 'planks', [-0.17, -0.55, -0.05], [0.17, 0.55, 0.05]);
  const east = level % 2 === 0;
  const steps = [];
  for (let i = 0; i < 16; i++) {
    const x = (east ? 1 : -1) * (-1.6 + i * 0.213);
    steps.push(instance(`Step ${level + 1}.${i + 1}`, step, [x, east ? -0.65 : 0.65, LEVELS[level] + 0.4 * (level === 0) + (i + 1) * ((LEVELS[level + 1] - LEVELS[level] - 0.4 * (level === 0)) / 16)]));
  }
  tower.push(group(`Flight ${level + 1}`, steps));
}

tower.push(instance('Deck', box('deck', 'planks', [-2.9, -2.9, DECK], [2.9, 2.9, DECK + 0.2])));

const baluster = box('baluster', 'timber', [-0.05, -0.05, 0], [0.05, 0.05, 1.05]);
const handrail = box('handrail', 'timber', [-2.9, -0.07, 1.05], [2.9, 0.07, 1.15]);
tower.push(
  group(
    'Railing',
    [0, 1, 2, 3].map((side) =>
      group(
        `Railing ${side + 1}`,
        [instance('Handrail', handrail, [0, -2.82, DECK + 0.2]), ...Array.from({length: 11}, (_, i) => instance(`Baluster ${i + 1}`, baluster, [-2.82 + i * 0.564, -2.82, DECK + 0.2]))],
        [0, 0, 0],
        side * 90,
      ),
    ),
  ),
);

const column = box('column', 'timber', [-0.11, -0.11, 0], [0.11, 0.11, 2.7]);
for (const [x, y] of [[-2, -2], [2, -2], [2, 2], [-2, 2]]) tower.push(instance('Roof column', column, [x, y, DECK + 0.2]));

const eaves = square(0, 0, DECK + 2.9, 3.4);
const apex = [0, 0, DECK + 5.4];
tower.push(instance('Tower roof', geometry('tower-roof', 'roof', [[...eaves].reverse(), ...eaves.map((corner, i) => [corner, eaves[(i + 1) % 4], apex])])));
tower.push(instance('Flagpole', box('flagpole', 'steel', [-0.04, -0.04, DECK + 5.2], [0.04, 0.04, DECK + 8])));
tower.push(
  group('Flag', [
    instance('Cloth', box('cloth', 'flag', [0.04, -0.02, DECK + 6.7], [1.44, 0.02, DECK + 7.9])),
    instance('Cross bar', box('cross-bar', 'white', [0.34, -0.03, DECK + 7.18], [1.14, 0.03, DECK + 7.42])),
    instance('Cross stem', box('cross-stem', 'white', [0.62, -0.035, DECK + 6.9], [0.86, 0.035, DECK + 7.7])),
  ]),
);

// ---- hut -----------------------------------------------------------------------------------------------------------------

const hut = [];
hut.push(instance('Plinth', box('plinth', 'stone', [-4.2, -3.2, -3], [4.2, 3.2, 0.5])));
hut.push(instance('Walls', box('walls', 'plaster', [-4, -3, 0.5], [4, 3, 3.4])));
// gable roof with the ridge along x
const ridge = [3.4 + 2.3, 3.4];
const gableSouth = [-4.5, -3.6, ridge[1] - 0.1];
const gableNorth = [-4.5, 3.6, ridge[1] - 0.1];
const top = [-4.5, 0, ridge[0]];
const east = (p) => [4.5, p[1], p[2]];
hut.push(
  instance(
    'Hut roof',
    geometry('hut-roof', 'roof', [
      [gableSouth, east(gableSouth), east(top), top],
      [top, east(top), east(gableNorth), gableNorth],
      [gableNorth, east(gableNorth), east(gableSouth), gableSouth],
      [gableSouth, top, gableNorth],
      [east(gableSouth), east(gableNorth), east(top)],
    ]),
  ),
);
hut.push(instance('Chimney', box('chimney', 'stone', [1.8, 0.6, 4], [2.6, 1.4, 6.3])));
hut.push(instance('Door', box('door', 'door', [-0.55, -3.08, 0.5], [0.55, -3, 2.6])));
const pane = box('pane', 'glass', [-0.6, -0.05, -0.55], [0.6, 0.05, 0.55]);
for (const x of [-2.6, -1.45, 1.45, 2.6]) hut.push(instance('Window south', pane, [x, -3.04, 2]));
for (const x of [-2.2, 0, 2.2]) hut.push(instance('Window north', pane, [x, 3.04, 2]));

// ---- document ------------------------------------------------------------------------------------------------------------

const scene = [group('Lookout tower', tower), group('Hut', hut, [12, -5, 0], -20)];

const ids = new Map();
/** A unique XML id from a name. */
function xmlId(name) {
  const base = name.replace(/[^\w.-]+/g, '-');
  const n = (ids.get(base) ?? 0) + 1;
  ids.set(base, n);
  return n > 1 ? `${base}_${n}` : base;
}

function writeNode({name, geometryId, children, translate, turn}, indent) {
  const inner = indent + '  ';
  const lines = [`${indent}<node id="${xmlId(name)}" name="${name}" type="NODE">`];
  if (translate.some((v) => v)) lines.push(`${inner}<translate sid="location">${format(translate)}</translate>`);
  if (turn) lines.push(`${inner}<rotate sid="turn">0 0 1 ${turn}</rotate>`);
  if (geometryId) {
    const material = geometries.get(geometryId).material;
    lines.push(
      `${inner}<instance_geometry url="#${geometryId}"><bind_material><technique_common>` +
        `<instance_material symbol="surface" target="#${material}"/></technique_common></bind_material></instance_geometry>`,
    );
  }
  for (const node of children ?? []) lines.push(writeNode(node, inner));
  lines.push(`${indent}</node>`);
  return lines.join('\n');
}

const effects = Object.entries(COLORS).map(([name, [r, g, b, opacity]]) => {
  const transparency = opacity === undefined ? '' : `\n            <transparent opaque="A_ONE"><color>1 1 1 1</color></transparent>\n            <transparency><float>${opacity}</float></transparency>`;
  return `    <effect id="${name}-effect">
      <profile_COMMON>
        <technique sid="common">
          <lambert>
            <diffuse><color>${r} ${g} ${b} 1</color></diffuse>${transparency}
          </lambert>
        </technique>
      </profile_COMMON>
    </effect>`;
});

const materials = Object.keys(COLORS).map((name) => `    <material id="${name}" name="${name}"><instance_effect url="#${name}-effect"/></material>`);

const source = (id, name, values) =>
  `        <source id="${id}-${name}">
          <float_array id="${id}-${name}-array" count="${values.length}">${format(values)}</float_array>
          <technique_common>
            <accessor source="#${id}-${name}-array" count="${values.length / 3}" stride="3">
              <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
            </accessor>
          </technique_common>
        </source>`;

const meshes = [...geometries].map(
  ([id, {positions, normals, indices}]) => `    <geometry id="${id}" name="${id}">
      <mesh>
${source(id, 'positions', positions)}
${source(id, 'normals', normals)}
        <vertices id="${id}-vertices"><input semantic="POSITION" source="#${id}-positions"/></vertices>
        <triangles material="surface" count="${indices.length / 6}">
          <input semantic="VERTEX" source="#${id}-vertices" offset="0"/>
          <input semantic="NORMAL" source="#${id}-normals" offset="1"/>
          <p>${indices.join(' ')}</p>
        </triangles>
      </mesh>
    </geometry>`,
);

const document = `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2008/03/COLLADASchema" version="1.5.0">
  <asset>
    <contributor>
      <author>Shape-Pipe-Viewer</author>
      <authoring_tool>tools/make-sample-collada.mjs</authoring_tool>
    </contributor>
    <coverage>
      <geographic_location>
        <longitude>7.4381</longitude>
        <latitude>46.9189</latitude>
        <altitude mode="relativeToGround">0</altitude>
      </geographic_location>
    </coverage>
    <created>2026-12-30T00:00:00Z</created>
    <modified>2026-12-30T00:00:00Z</modified>
    <title>Lookout tower and hut</title>
    <unit name="meter" meter="1"/>
    <up_axis>Z_UP</up_axis>
  </asset>
  <library_effects>
${effects.join('\n')}
  </library_effects>
  <library_materials>
${materials.join('\n')}
  </library_materials>
  <library_geometries>
${meshes.join('\n')}
  </library_geometries>
  <library_visual_scenes>
    <visual_scene id="scene" name="Lookout">
${scene.map((node) => writeNode(node, '      ')).join('\n')}
    </visual_scene>
  </library_visual_scenes>
  <scene>
    <instance_visual_scene url="#scene"/>
  </scene>
</COLLADA>
`;

writeFileSync(new URL('../examples/data/lookout.dae', import.meta.url), document);
console.log(`examples/data/lookout.dae: ${geometries.size} geometries, ${(document.length / 1024).toFixed(0)} KiB`);
