// Writes examples/data/sample-house.ifc: a small two-storey house in IFC4 with types, materials, property sets and
// quantities, georeferenced through IfcSite (latitude, longitude, true north). No dependencies: plain STEP text.
//   node tools/make-sample-ifc.mjs
import {compoundAngle, createIfc, DERIVED, enumeration, int, typed} from './ifc-writer.mjs';

const {add, root, axis, placement, style, box, prism, save} = createIfc();

const PLASTER = () => style('Plaster', [0.93, 0.9, 0.82]);
const CONCRETE = () => style('Concrete', [0.65, 0.65, 0.66]);
const TILES = () => style('Roof tiles', [0.68, 0.26, 0.19]);
const WOOD = () => style('Wood', [0.55, 0.37, 0.2]);
const FRAME = () => style('Frame', [0.97, 0.97, 0.97]);
const GLASS = () => style('Glass', [0.45, 0.7, 0.9], 0.65);
const STEEL = () => style('Steel', [0.35, 0.38, 0.42]);

// ---- project and spatial structure ---------------------------------------------------------------------------------------

const units = add('IFCUNITASSIGNMENT', [
  add('IFCSIUNIT', DERIVED, enumeration('LENGTHUNIT'), null, enumeration('METRE')),
  add('IFCSIUNIT', DERIVED, enumeration('AREAUNIT'), null, enumeration('SQUARE_METRE')),
  add('IFCSIUNIT', DERIVED, enumeration('VOLUMEUNIT'), null, enumeration('CUBIC_METRE')),
  add('IFCSIUNIT', DERIVED, enumeration('PLANEANGLEUNIT'), null, enumeration('RADIAN')),
]);
// the building is turned 20° clockwise against true north
const turn = (20 * Math.PI) / 180;
const context = add('IFCGEOMETRICREPRESENTATIONCONTEXT', null, 'Model', int(3), 1e-5, axis(), add('IFCDIRECTION', [-Math.sin(turn), Math.cos(turn)]));
const project = root('IFCPROJECT', 'Sample house', 'Demo model of Shape-Pipe-Viewer', null, null, null, [context], units);

const sitePlacement = placement(null);
const site = root('IFCSITE', 'Grosses Moos', null, null, sitePlacement, null, null, enumeration('ELEMENT'), compoundAngle(47.0045), compoundAngle(7.106), null, null, null);
const buildingPlacement = placement(sitePlacement);
const building = root('IFCBUILDING', 'House A', 'Single family house', null, buildingPlacement, null, null, enumeration('ELEMENT'), null, null, null);

function storey(name, elevation) {
  const local = placement(buildingPlacement, [0, 0, elevation]);
  return {ref: root('IFCBUILDINGSTOREY', name, null, null, local, null, null, enumeration('ELEMENT'), elevation), placement: local, elements: []};
}

const ground = storey('Ground floor', 0);
const upper = storey('Upper floor', 3);
const attic = storey('Roof', 6);

root('IFCRELAGGREGATES', null, null, project, [site]);
root('IFCRELAGGREGATES', null, null, site, [building]);
root('IFCRELAGGREGATES', null, null, building, [ground.ref, upper.ref, attic.ref]);

// ---- elements ------------------------------------------------------------------------------------------------------------

let tag = 1000;
function shape(items) {
  const representation = add('IFCSHAPEREPRESENTATION', context, 'Body', 'SweptSolid', items);
  return add('IFCPRODUCTDEFINITIONSHAPE', null, null, [representation]);
}

/** An element of a storey; `extra` are the attributes after `Tag`. `contained: false` for parts of an aggregate. */
function element(type, level, name, items, extra = [null], {description = null, objectType = null, contained = true} = {}) {
  const id = root(type, name, description, objectType, placement(level.placement), items.length ? shape(items) : null, String(++tag), ...extra);
  if (contained) level.elements.push(id);
  return id;
}

function voided(host, level, min, max) {
  const opening = element('IFCOPENINGELEMENT', level, 'Opening', [box(min, max)], [enumeration('OPENING')], {contained: false});
  root('IFCRELVOIDSELEMENT', null, null, host, opening);
  return opening;
}

const value = (v) => {
  if (typeof v === 'boolean') return typed('IFCBOOLEAN', v);
  if (typeof v === 'number') return typed('IFCREAL', v);
  if (typeof v === 'string') return typed('IFCLABEL', v);
  return v;
};

function propertySet(name, properties) {
  const values = Object.entries(properties).map(([key, v]) => add('IFCPROPERTYSINGLEVALUE', key, null, value(v), null));
  return root('IFCPROPERTYSET', name, null, values);
}

function define(objects, definition) {
  root('IFCRELDEFINESBYPROPERTIES', null, null, objects, definition);
}

function quantities(object, name, list) {
  const entries = list.map(([key, kind, v]) => add(`IFCQUANTITY${kind}`, key, null, null, v, null));
  define([object], root('IFCELEMENTQUANTITY', name, null, null, entries));
}

const material = (name, category) => add('IFCMATERIAL', name, null, category);
const concrete = material('Concrete C30/37', 'concrete');
const brick = material('Brick', 'masonry');
const insulation = material('Mineral wool', 'insulation');
const plaster = material('Lime plaster', 'plaster');
const timber = material('Spruce timber', 'wood');
const glazing = material('Triple glazing', 'glass');
const clayTiles = material('Clay roof tiles', 'ceramic');

const layer = (m, thickness) => add('IFCMATERIALLAYER', m, thickness, null, null, null, null, null);
const wallLayers = add('IFCMATERIALLAYERSET', [layer(plaster, 0.015), layer(insulation, 0.12), layer(brick, 0.15), layer(plaster, 0.015)], 'Exterior wall 300', null);
const wallUsage = add('IFCMATERIALLAYERSETUSAGE', wallLayers, enumeration('AXIS2'), enumeration('POSITIVE'), 0, null);

const walls = [];
const windows = [];
const doors = [];
const slabs = [];
const HEIGHT = 2.75;

function wall(level, name, min, max, loadBearing = true) {
  const id = element('IFCWALL', level, name, [box(min, max, PLASTER())], [enumeration('STANDARD')]);
  walls.push(id);
  const length = Math.max(max[0] - min[0], max[1] - min[1]);
  const height = max[2] - min[2];
  define([id], propertySet('Pset_WallCommon', {Reference: 'EW-300', IsExternal: true, LoadBearing: loadBearing, FireRating: 'REI 60', ThermalTransmittance: typed('IFCTHERMALTRANSMITTANCEMEASURE', 0.21)}));
  quantities(id, 'Qto_WallBaseQuantities', [
    ['Length', 'LENGTH', length],
    ['Height', 'LENGTH', height],
    ['Width', 'LENGTH', 0.3],
    ['GrossSideArea', 'AREA', length * height],
    ['GrossVolume', 'VOLUME', length * height * 0.3],
  ]);
  return id;
}

/** A window in a wall running along x (`side` 'south'/'north') or y ('west'/'east'), centred at `at`. */
function window(level, host, side, at, width = 1.4, height = 1.3, sill = 0.9) {
  const alongX = side === 'south' || side === 'north';
  const outer = {south: -4, north: 4, west: -6, east: 6}[side];
  const inward = outer < 0 ? 1 : -1;
  /** Box from `u0..u1` along the wall, `d0..d1` metres behind the facade and `z0..z1`. */
  const part = (u0, u1, d0, d1, z0, z1) => {
    const [v0, v1] = [outer + inward * d0, outer + inward * d1].sort((a, b) => a - b);
    return alongX ? [[u0, v0, z0], [u1, v1, z1]] : [[v0, u0, z0], [v1, u1, z1]];
  };
  const [u0, u1, z0, z1, f] = [at - width / 2, at + width / 2, sill, sill + height, 0.08];
  const opening = voided(host, level, ...part(u0, u1, -0.1, 0.4, z0, z1));
  const items = [
    box(...part(u0, u1, 0.1, 0.18, z0, z0 + f), FRAME()),
    box(...part(u0, u1, 0.1, 0.18, z1 - f, z1), FRAME()),
    box(...part(u0, u0 + f, 0.1, 0.18, z0 + f, z1 - f), FRAME()),
    box(...part(u1 - f, u1, 0.1, 0.18, z0 + f, z1 - f), FRAME()),
    box(...part(at - f / 2, at + f / 2, 0.1, 0.18, z0 + f, z1 - f), FRAME()),
    box(...part(u0 + f, u1 - f, 0.13, 0.15, z0 + f, z1 - f), GLASS()),
  ];
  const id = element('IFCWINDOW', level, `Window ${side} ${windows.length + 1}`, items, [height, width, enumeration('WINDOW'), enumeration('DOUBLE_PANEL_VERTICAL'), null]);
  root('IFCRELFILLSELEMENT', null, null, opening, id);
  windows.push(id);
}

for (const [level, prefix] of [[ground, 'GF'], [upper, 'UF']]) {
  const south = wall(level, `${prefix} wall south`, [-6, -4, 0], [6, -3.7, HEIGHT]);
  const north = wall(level, `${prefix} wall north`, [-6, 3.7, 0], [6, 4, HEIGHT]);
  const west = wall(level, `${prefix} wall west`, [-6, -3.7, 0], [-5.7, 3.7, HEIGHT]);
  const east = wall(level, `${prefix} wall east`, [5.7, -3.7, 0], [6, 3.7, HEIGHT]);
  for (const u of [-3.6, 3.6]) window(level, south, 'south', u, 2);
  for (const u of [-3.6, 0, 3.6]) window(level, north, 'north', u);
  window(level, west, 'west', 0);
  window(level, east, 'east', 0);
  if (level === upper) window(level, south, 'south', 0, 1);
  else {
    const opening = voided(south, level, [-0.55, -4.1, 0], [0.55, -3.6, 2.2]);
    const door = element('IFCDOOR', level, 'Front door', [box([-0.55, -3.9, 0], [0.55, -3.82, 2.2], WOOD()), box([0.3, -3.96, 1], [0.42, -3.9, 1.08], STEEL())], [2.2, 1.1, enumeration('DOOR'), enumeration('SINGLE_SWING_LEFT'), null]);
    root('IFCRELFILLSELEMENT', null, null, opening, door);
    doors.push(door);
  }
}

function slab(level, name, min, max, predefined, surface = CONCRETE()) {
  const id = element('IFCSLAB', level, name, [box(min, max, surface)], [enumeration(predefined)]);
  slabs.push(id);
  const [dx, dy, dz] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  define([id], propertySet('Pset_SlabCommon', {IsExternal: predefined !== 'FLOOR', LoadBearing: true, FireRating: 'REI 60'}));
  quantities(id, 'Qto_SlabBaseQuantities', [
    ['Width', 'LENGTH', dz],
    ['GrossArea', 'AREA', dx * dy],
    ['GrossVolume', 'VOLUME', dx * dy * dz],
  ]);
  return id;
}

slab(ground, 'Base slab', [-6, -4, -0.3], [6, 4, 0], 'BASESLAB');
const floor = slab(ground, 'Floor slab', [-6, -4, HEIGHT], [6, 4, 3], 'FLOOR');
voided(floor, ground, [1.3, 2.4, HEIGHT - 0.1], [5.7, 3.7, 3.1]);
slab(upper, 'Ceiling slab', [-6, -4, HEIGHT], [6, 4, 3], 'FLOOR');

// stair from the ground floor to the upper floor, along the north wall
const steps = Array.from({length: 16}, (_, i) => box([1 + i * 0.28, 2.5, i * 0.1875], [1.28 + i * 0.28, 3.65, (i + 1) * 0.1875], WOOD()));
const stair = element('IFCSTAIR', ground, 'Stair', steps, [enumeration('STRAIGHT_RUN_STAIR')]);
define([stair], propertySet('Pset_StairCommon', {NumberOfRiser: typed('IFCCOUNTMEASURE', 16), RiserHeight: typed('IFCPOSITIVELENGTHMEASURE', 0.1875), TreadLength: typed('IFCPOSITIVELENGTHMEASURE', 0.28)}));

// porch: two steel columns carrying a small slab
for (const x of [-1.3, 1.15]) {
  const column = element('IFCCOLUMN', ground, `Porch column ${x < 0 ? 'left' : 'right'}`, [box([x, -5.4, -0.3], [x + 0.15, -5.25, 2.5], STEEL())], [enumeration('COLUMN')]);
  define([column], propertySet('Pset_ColumnCommon', {IsExternal: true, LoadBearing: true, Reference: 'SHS 150x8'}));
}
slab(ground, 'Porch roof', [-1.4, -5.5, 2.5], [1.4, -4, 2.62], 'ROOF', TILES());

const table = element(
  'IFCFURNITURE',
  ground,
  'Dining table',
  [box([-3.6, -1, 0.72], [-1.6, 0.2, 0.77], WOOD()), ...[[-3.55, -0.95], [-1.71, -0.95], [-3.55, 0.09], [-1.71, 0.09]].map(([x, y]) => box([x, y, 0], [x + 0.06, y + 0.06, 0.72], WOOD()))],
  [enumeration('TABLE')],
);
define([table], propertySet('Pset_ManufacturerTypeInformation', {Manufacturer: 'Schreinerei Müller', ModelLabel: 'Oak 200 × 120', ProductionYear: typed('IFCINTEGER', int(2024))}));

// gables and roof
for (const [name, x0, x1] of [['Gable west', -6, -5.7], ['Gable east', 5.7, 6]]) {
  walls.push(element('IFCWALL', attic, name, [prism([[-4, 0], [4, 0], [4, 0.244], [0, 2.2], [-4, 0.244]], x0, x1, PLASTER())], [enumeration('SHEAR')]));
}
const roof = element('IFCROOF', attic, 'Gable roof', [], [enumeration('GABLE_ROOF')]);
const slopes = [
  ['Roof slope south', [[-4.5, 0], [0, 2.2], [0, 2.45], [-4.5, 0.25]]],
  ['Roof slope north', [[4.5, 0], [4.5, 0.25], [0, 2.45], [0, 2.2]]],
].map(([name, outline]) => element('IFCSLAB', attic, name, [prism(outline, -6.4, 6.4, TILES())], [enumeration('ROOF')], {contained: false}));
root('IFCRELAGGREGATES', null, null, roof, slopes);
define([roof], propertySet('Pset_RoofCommon', {IsExternal: true, FireRating: 'RE 30', ThermalTransmittance: typed('IFCTHERMALTRANSMITTANCEMEASURE', 0.15)}));

// ---- types, materials, containment ---------------------------------------------------------------------------------------

const wallType = root('IFCWALLTYPE', 'Exterior wall 300', 'Insulated brick wall', null, [propertySet('Pset_EnvironmentalImpactIndicators', {Reference: 'KBOB 2025', ExpectedServiceLife: typed('IFCINTEGER', int(60))})], null, null, null, enumeration('STANDARD'));
const windowType = root('IFCWINDOWTYPE', 'Wood-aluminium window', null, null, [propertySet('Pset_WindowCommon', {IsExternal: true, ThermalTransmittance: typed('IFCTHERMALTRANSMITTANCEMEASURE', 0.8), GlazingAreaFraction: typed('IFCPOSITIVERATIOMEASURE', 0.72)})], null, null, null, enumeration('WINDOW'), enumeration('DOUBLE_PANEL_VERTICAL'), null, null);
const doorType = root('IFCDOORTYPE', 'Oak entrance door', null, null, [propertySet('Pset_DoorCommon', {IsExternal: true, FireRating: 'EI 30', SecurityRating: 'RC 2', HandicapAccessible: true})], null, null, null, enumeration('DOOR'), enumeration('SINGLE_SWING_LEFT'), null, null);
root('IFCRELDEFINESBYTYPE', null, null, walls, wallType);
root('IFCRELDEFINESBYTYPE', null, null, windows, windowType);
root('IFCRELDEFINESBYTYPE', null, null, doors, doorType);

const assign = (objects, m) => root('IFCRELASSOCIATESMATERIAL', null, null, objects, m);
assign(walls, wallUsage);
assign(slabs, concrete);
assign(slopes, clayTiles);
assign([stair, table], timber);
assign([...windows], glazing);
assign(doors, timber);

for (const level of [ground, upper, attic]) root('IFCRELCONTAINEDINSPATIALSTRUCTURE', null, null, level.elements, level.ref);

save(new URL('../examples/data/sample-house.ifc', import.meta.url), {name: 'sample-house.ifc', application: 'tools/make-sample-ifc.mjs'});
