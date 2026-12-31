// Writes examples/data/campus.ifc: a large IFC4 model of an invented campus, with an office tower (structure,
// foundations, curtain wall, rooms, stairs, lifts, furniture, heating, ventilation, sprinklers, lighting), four basement
// floors (car park, storage, plant and technical rooms), a PV roof, a steel workshop hall, the outdoor area and the
// underground: utilities, a service tunnel, boreholes with their soil layers and geothermal probes.
// Types, materials, classifications, property sets, quantities, distribution systems and zones come with it.
//   node tools/make-campus-ifc.mjs
import {compoundAngle, createIfc, DERIVED, enumeration, int, typed} from './ifc-writer.mjs';

const ifc = createIfc();
const {add, root, point, direction, axis, placement, style, styled, box, cylinder, tube, bar, ibeam, ball} = ifc;

// ---- colours -------------------------------------------------------------------------------------------------------------

const look = (name, rgb, transparency) => () => style(name, rgb, transparency);
const CONCRETE = look('Concrete', [0.66, 0.66, 0.67]);
const SCREED = look('Screed', [0.76, 0.74, 0.7]);
const PLASTER = look('Plaster', [0.94, 0.93, 0.89]);
const GLASS = look('Glass', [0.42, 0.66, 0.82], 0.68);
const SPANDREL = look('Spandrel', [0.2, 0.3, 0.38]);
const ALUMINIUM = look('Aluminium', [0.55, 0.58, 0.62]);
const STEEL = look('Steel', [0.36, 0.39, 0.45]);
const RED_STEEL = look('Coated steel', [0.62, 0.2, 0.17]);
const WOOD = look('Wood', [0.66, 0.48, 0.28]);
const FABRIC = look('Fabric', [0.2, 0.32, 0.5]);
const SOFA = look('Upholstery', [0.75, 0.42, 0.2]);
const WHITE = look('White', [0.97, 0.97, 0.97]);
const DARK = look('Dark', [0.17, 0.18, 0.2]);
const LIGHT = look('Light', [1, 0.95, 0.7]);
const SUPPLY_AIR = look('Supply air', [0.25, 0.6, 0.9]);
const EXTRACT_AIR = look('Extract air', [0.45, 0.72, 0.45]);
const HEAT_FLOW = look('Heating flow', [0.88, 0.25, 0.2]);
const HEAT_RETURN = look('Heating return', [0.2, 0.35, 0.85]);
const COLD_WATER = look('Cold water', [0.1, 0.65, 0.7]);
const SPRINKLER = look('Sprinkler', [0.85, 0.12, 0.12]);
const WASTE = look('Waste water', [0.5, 0.35, 0.2]);
const DISTRICT = look('District heating', [0.9, 0.5, 0.1]);
const TRAY = look('Cable tray', [0.9, 0.75, 0.15]);
const PV = look('PV module', [0.07, 0.12, 0.3]);
const CEILING = look('Ceiling', [0.9, 0.9, 0.88], 0.25);
const ROOM = look('Room', [0.35, 0.75, 0.95], 0.75);
const PARKING = look('Parking bay', [0.95, 0.85, 0.2], 0.6);
const PAVING = look('Paving', [0.56, 0.54, 0.52]);
const ASPHALT = look('Asphalt', [0.26, 0.27, 0.29]);
const BARK = look('Bark', [0.4, 0.28, 0.18]);
const LEAVES = look('Leaves', [0.28, 0.52, 0.22]);
const CAR_PAINTS = [look('Car red', [0.7, 0.14, 0.12]), look('Car blue', [0.13, 0.3, 0.6]), look('Car silver', [0.72, 0.74, 0.77]), look('Car black', [0.1, 0.1, 0.11])];

// ---- properties -------------------------------------------------------------------------------------------------------------

const value = (v) => {
  if (typeof v === 'boolean') return typed('IFCBOOLEAN', v);
  if (typeof v === 'number') return typed('IFCREAL', v);
  if (typeof v === 'string') return typed('IFCLABEL', v);
  return v;
};
const count = (v) => typed('IFCINTEGER', int(v));
const uValue = (v) => typed('IFCTHERMALTRANSMITTANCEMEASURE', v);
const ratio = (v) => typed('IFCPOSITIVERATIOMEASURE', v);
const power = (v) => typed('IFCPOWERMEASURE', v);
const date = (v) => typed('IFCLABEL', v);

/** Property and quantity sets with the same content are written once and shared. */
const definitions = new Map();
function assignDefinition(object, key, create) {
  let entry = definitions.get(key);
  if (!entry) definitions.set(key, (entry = {definition: create(), objects: []}));
  entry.objects.push(object);
}

function propertySet(name, properties) {
  const values = Object.entries(properties).map(([key, v]) => add('IFCPROPERTYSINGLEVALUE', key, null, value(v), null));
  return root('IFCPROPERTYSET', name, null, values);
}

const describe = (object, name, properties) => assignDefinition(object, name + JSON.stringify(properties), () => propertySet(name, properties));

/** `list`: `[name, 'LENGTH' | 'AREA' | 'VOLUME' | 'COUNT' | 'WEIGHT', value]`. */
function quantities(object, name, list) {
  const rounded = list.map(([key, kind, v]) => [key, kind, Math.round(v * 1000) / 1000]);
  assignDefinition(object, name + JSON.stringify(rounded), () => {
    const entries = rounded.map(([key, kind, v]) => add(`IFCQUANTITY${kind}`, key, null, null, v, null));
    return root('IFCELEMENTQUANTITY', name, null, null, entries);
  });
}

// ---- materials and classification ------------------------------------------------------------------------------------

const materials = new Map();
const material = (name) => {
  if (!materials.has(name)) materials.set(name, {ref: add('IFCMATERIAL', name, null, null), objects: []});
  return materials.get(name);
};
/** A layered material: `[[name, thickness], …]`. */
function layered(name, layers) {
  if (!materials.has(name)) {
    const set = layers.map(([m, thickness]) => add('IFCMATERIALLAYER', material(m).ref, thickness, null, null, null, null, null));
    materials.set(name, {ref: add('IFCMATERIALLAYERSET', set, name, null), objects: []});
  }
  return materials.get(name);
}

const classification = add('IFCCLASSIFICATION', 'Shape-Pipe-Viewer', '1.0', null, 'Campus asset classes', 'Invented for this demo model', null, null);
const classes = new Map();
function classify(object, code, name) {
  if (!classes.has(code)) classes.set(code, {ref: add('IFCCLASSIFICATIONREFERENCE', null, code, name, classification, null, null), objects: []});
  classes.get(code).objects.push(object);
}

// ---- project, site, buildings, storeys -------------------------------------------------------------------------------

const units = add('IFCUNITASSIGNMENT', [
  add('IFCSIUNIT', DERIVED, enumeration('LENGTHUNIT'), null, enumeration('METRE')),
  add('IFCSIUNIT', DERIVED, enumeration('AREAUNIT'), null, enumeration('SQUARE_METRE')),
  add('IFCSIUNIT', DERIVED, enumeration('VOLUMEUNIT'), null, enumeration('CUBIC_METRE')),
  add('IFCSIUNIT', DERIVED, enumeration('MASSUNIT'), enumeration('KILO'), enumeration('GRAM')),
  add('IFCSIUNIT', DERIVED, enumeration('POWERUNIT'), null, enumeration('WATT')),
  add('IFCSIUNIT', DERIVED, enumeration('PLANEANGLEUNIT'), null, enumeration('RADIAN')),
]);
const turn = (-12 * Math.PI) / 180;
const context = add('IFCGEOMETRICREPRESENTATIONCONTEXT', null, 'Model', int(3), 1e-5, axis(), add('IFCDIRECTION', [-Math.sin(turn), Math.cos(turn)]));
const project = root('IFCPROJECT', 'Seeland Campus', 'Large demo model of Shape-Pipe-Viewer', null, null, null, [context], units);

const sitePlacement = placement(null);
const site = root('IFCSITE', 'Campus site', null, null, sitePlacement, null, null, enumeration('ELEMENT'), compoundAngle(47.006), compoundAngle(7.11), null, null, null);
root('IFCRELAGGREGATES', null, null, project, [site]);

/** A spatial container of elements. */
const containers = [];
function container(spatial, local, name, elevation = 0) {
  const result = {ref: spatial, placement: local, name, elevation, elements: [], spaces: []};
  containers.push(result);
  return result;
}
const outdoor = container(site, sitePlacement, 'Site');

const buildings = [];
function building(name, description, origin) {
  const local = placement(sitePlacement, origin);
  const reference = root('IFCBUILDING', name, description, null, local, null, null, enumeration('ELEMENT'), null, null, null);
  const result = {ref: reference, placement: local, name, storeys: []};
  buildings.push(result);
  return result;
}
/** `z`: height of the origin of its elements. */
function storey(of, name, elevation, height, z = elevation) {
  const local = placement(of.placement, [0, 0, z]);
  const title = `${of.name} · ${name}`;
  const result = container(root('IFCBUILDINGSTOREY', title, null, null, local, null, null, enumeration('ELEMENT'), elevation), local, title, elevation);
  result.height = height;
  of.storeys.push(result);
  return result;
}

// ---- types ----------------------------------------------------------------------------------------------------------------

function representation(items, type = 'SweptSolid') {
  return add('IFCSHAPEREPRESENTATION', context, 'Body', type, items);
}
const productShape = (rep) => add('IFCPRODUCTDEFINITIONSHAPE', null, null, [rep]);

const types = new Map();
/**
 * A type object with its occurrences. `items()` gives geometry which all occurrences share (`IfcMappedItem`), without
 * it every occurrence brings its own.
 */
function type(key, cls, name, predefined, {items, psets = {}, made, code, extra, system} = {}) {
  const sets = Object.entries(psets).map(([setName, properties]) => propertySet(setName, properties));
  let map = null;
  let shape = null;
  if (items) {
    const list = items();
    const rep = representation(list, list.faceted ? 'Tessellation' : 'SweptSolid');
    map = add('IFCREPRESENTATIONMAP', axis(), rep);
    const operator = add('IFCCARTESIANTRANSFORMATIONOPERATOR3D', null, null, point(0, 0, 0), null, null);
    shape = productShape(representation([add('IFCMAPPEDITEM', map, operator)], 'MappedRepresentation'));
  }
  const tail = extra ?? [enumeration(predefined)];
  const object = root(`IFC${cls}TYPE`, name, null, null, sets.length ? sets : null, map && [map], null, null, ...tail);
  if (made) made.objects.push(object);
  if (code) classify(object, ...code);
  const result = {cls, ref: object, shape, predefined, system, occurrences: []};
  types.set(key, result);
  return result;
}

// ---- elements -------------------------------------------------------------------------------------------------------------

let tag = 10000;
const systems = new Map();
function assignSystem(object, name, kind) {
  if (!systems.has(name)) systems.set(name, {kind, objects: []});
  systems.get(name).objects.push(object);
}

/** An occurrence of the type `key` in `level`, with its origin at `at` (storey coordinates). */
function place(level, key, name, at = [0, 0, 0], {items, angle = 0, tail, contained = true, system, description = null} = {}) {
  const t = types.get(key);
  const shape = items ? productShape(representation(items)) : t.shape;
  const extra = tail ?? [enumeration(t.predefined)];
  const object = root(`IFC${t.cls}`, name, description, null, placement(level.placement, at, angle), shape, String(++tag), ...extra);
  t.occurrences.push(object);
  if (contained) level.elements.push(object);
  const into = system ?? t.system;
  if (into) assignSystem(object, ...into);
  return object;
}

function hole(level, host, min, max) {
  const opening = root('IFCOPENINGELEMENT', 'Opening', null, null, placement(level.placement), productShape(representation([box(min, max)])), null, enumeration('OPENING'));
  root('IFCRELVOIDSELEMENT', null, null, host, opening);
  return opening;
}

const fill = (opening, object) => root('IFCRELFILLSELEMENT', null, null, opening, object);

function room(level, number, use, min, max, {predefined = 'SPACE', surface = ROOM, people = 0, temperature = 21} = {}) {
  const [dx, dy, dz] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const shape = productShape(representation([box([0, 0, 0], [dx, dy, dz], surface())]));
  const space = root('IFCSPACE', number, null, null, placement(level.placement, min), shape, use, enumeration('ELEMENT'), enumeration(predefined), min[2]);
  level.spaces.push(space);
  describe(space, 'Pset_SpaceCommon', {Reference: use, PubliclyAccessible: use === 'Lobby', HandicapAccessible: true});
  if (people) describe(space, 'Pset_SpaceOccupancyRequirements', {OccupancyNumber: count(people), OccupancyType: use});
  if (predefined !== 'PARKING') {
    describe(space, 'Pset_SpaceThermalRequirements', {SpaceTemperatureWinter: typed('IFCTHERMODYNAMICTEMPERATUREMEASURE', 273.15 + temperature), AirConditioning: use !== 'Stair'});
  }
  quantities(space, 'Qto_SpaceBaseQuantities', [
    ['Height', 'LENGTH', dz],
    ['NetPerimeter', 'LENGTH', 2 * (dx + dy)],
    ['NetFloorArea', 'AREA', dx * dy],
    ['NetVolume', 'VOLUME', dx * dy * dz],
  ]);
  classify(space, predefined === 'PARKING' ? 'SPA.PRK' : 'SPA.ROM', predefined === 'PARKING' ? 'Parking bay' : 'Room');
  return space;
}

// ---- type catalogue -------------------------------------------------------------------------------------------------------

const STRUCTURE = ['STR.FRM', 'Structural frame'];
const FACADE = ['ENV.FAC', 'Facade'];
const INTERIOR = ['FIT.INT', 'Interior construction'];
const FURNISHING = ['FIT.FUR', 'Furnishing'];
const HVAC = ['SRV.VEN', 'Ventilation'];
const HEATING = ['SRV.HEA', 'Heating'];
const PLUMBING = ['SRV.WAT', 'Water'];
const ELECTRICAL = ['SRV.ELE', 'Electrical'];
const OUTDOOR = ['EXT.LAN', 'Landscaping'];

const maker = (Manufacturer, ModelLabel, ProductionYear = 2025) => ({Pset_ManufacturerTypeInformation: {Manufacturer, ModelLabel, ProductionYear: count(ProductionYear)}});

type('footing', 'FOOTING', 'Pad footing 1800 × 1800', 'PAD_FOOTING', {items: () => [box([-0.9, -0.9, -0.8], [0.9, 0.9, 0], CONCRETE())], made: material('Concrete C30/37'), code: ['STR.FND', 'Foundations'], psets: {Pset_FootingCommon: {LoadBearing: true}}});
const pileType = root('IFCPILETYPE', 'Bored pile Ø600', null, null, null, null, null, null, enumeration('BORED'));
material('Concrete C30/37').objects.push(pileType);
classify(pileType, 'STR.FND', 'Foundations');
types.set('pile', {cls: 'PILE', ref: pileType, shape: productShape(representation([cylinder([0, 0, -8], 0.3, 8, CONCRETE())])), predefined: 'BORED', occurrences: []});

type('column', 'COLUMN', 'Concrete column 400 × 400', 'COLUMN', {made: material('Concrete C40/50'), code: STRUCTURE, psets: {Pset_ColumnCommon: {LoadBearing: true, FireRating: 'R 90'}}});
type('beam', 'BEAM', 'Concrete downstand beam 300 × 400', 'BEAM', {made: material('Concrete C40/50'), code: STRUCTURE, psets: {Pset_BeamCommon: {LoadBearing: true, FireRating: 'R 90'}}});
type('steelColumn', 'COLUMN', 'HEA 400 portal column', 'COLUMN', {made: material('Steel S355'), code: STRUCTURE, psets: {Pset_ColumnCommon: {LoadBearing: true, FireRating: 'R 30'}}});
type('rafter', 'BEAM', 'IPE 450 rafter', 'BEAM', {made: material('Steel S355'), code: STRUCTURE, psets: {Pset_BeamCommon: {LoadBearing: true}}});
type('craneRail', 'BEAM', 'HEB 300 runway beam', 'BEAM', {made: material('Steel S355'), code: STRUCTURE});
type('purlin', 'MEMBER', 'Purlin 100 × 160', 'PURLIN', {made: material('Glued laminated timber'), code: STRUCTURE});
type('brace', 'MEMBER', 'Wind bracing Ø30', 'BRACE', {made: material('Steel S355'), code: STRUCTURE});

type('slab', 'SLAB', 'Flat slab 300', 'FLOOR', {made: material('Concrete C30/37'), code: STRUCTURE, psets: {Pset_SlabCommon: {LoadBearing: true, FireRating: 'REI 90', IsExternal: false}}});
type('baseSlab', 'SLAB', 'Waterproof base slab 500', 'BASESLAB', {made: material('Waterproof concrete'), code: ['STR.FND', 'Foundations'], psets: {Pset_SlabCommon: {LoadBearing: true, IsExternal: true}}});
type('roofSlab', 'SLAB', 'Roof slab 300 with insulation', 'ROOF', {made: layered('Flat roof', [['Gravel', 0.05], ['Roof membrane', 0.005], ['PIR insulation', 0.2], ['Concrete C30/37', 0.3]]), code: ['ENV.ROF', 'Roof'], psets: {Pset_SlabCommon: {LoadBearing: true, IsExternal: true, ThermalTransmittance: uValue(0.11)}}});
type('hallRoof', 'SLAB', 'Sandwich roof panel 120', 'ROOF', {made: material('Sandwich panel'), code: ['ENV.ROF', 'Roof'], psets: {Pset_SlabCommon: {IsExternal: true, ThermalTransmittance: uValue(0.18)}}});
type('paving', 'SLAB', 'Concrete paving', 'FLOOR', {made: material('Paving stone'), code: OUTDOOR});
type('road', 'SLAB', 'Asphalt surface', 'FLOOR', {made: material('Asphalt'), code: OUTDOOR});

type('retaining', 'WALL', 'Basement wall 350', 'RETAININGWALL', {made: material('Waterproof concrete'), code: ['STR.FND', 'Foundations'], psets: {Pset_WallCommon: {IsExternal: true, LoadBearing: true, FireRating: 'REI 90'}}});
type('coreWall', 'WALL', 'Core wall 250', 'SHEAR', {made: material('Concrete C40/50'), code: STRUCTURE, psets: {Pset_WallCommon: {IsExternal: false, LoadBearing: true, FireRating: 'REI 90'}}});
type('partition', 'WALL', 'Gypsum partition 150', 'PARTITIONING', {made: layered('Partition 150', [['Gypsum board', 0.025], ['Mineral wool', 0.1], ['Gypsum board', 0.025]]), code: INTERIOR, psets: {Pset_WallCommon: {IsExternal: false, LoadBearing: false, FireRating: 'EI 30', AcousticRating: 'Rw 48 dB'}}});
type('parapet', 'WALL', 'Parapet 250', 'PARAPET', {made: material('Concrete C30/37'), code: FACADE, psets: {Pset_WallCommon: {IsExternal: true, LoadBearing: false}}});
type('cladding', 'WALL', 'Sandwich wall panel 100', 'ELEMENTEDWALL', {made: material('Sandwich panel'), code: FACADE, psets: {Pset_WallCommon: {IsExternal: true, LoadBearing: false, ThermalTransmittance: uValue(0.2)}}});

type('curtainWall', 'CURTAINWALL', 'Aluminium curtain wall', 'NOTDEFINED', {code: FACADE, psets: {Pset_CurtainWallCommon: {IsExternal: true, ThermalTransmittance: uValue(0.9), AcousticRating: 'Rw 42 dB'}}});
for (const [suffix, h] of [['Ground', 4.5], ['Typical', 3.6]]) {
  type(`mullion${suffix}`, 'MEMBER', `Mullion 60 × 160, ${h} m`, 'MULLION', {items: () => [box([-0.03, -0.08, 0], [0.03, 0.08, h], ALUMINIUM())], made: material('Aluminium EN AW-6060'), code: FACADE});
  type(`glass${suffix}`, 'PLATE', `Triple glazing 1500 × ${Math.round((h - 0.9) * 1000)}`, 'CURTAIN_PANEL', {
    items: () => [box([0.03, -0.02, 0.3], [1.47, 0.02, h - 0.6], GLASS())],
    made: material('Triple glazing'),
    code: FACADE,
    psets: {Pset_PlateCommon: {IsExternal: true, ThermalTransmittance: uValue(0.6)}, ...maker('Glas Trösch', 'Silverstar E3')},
  });
}
type('spandrel', 'PLATE', 'Spandrel panel 1500 × 600', 'CURTAIN_PANEL', {items: () => [box([0.03, -0.03, 0], [1.47, 0.03, 0.6], SPANDREL())], made: material('Enamelled glass'), code: FACADE, psets: {Pset_PlateCommon: {IsExternal: true, ThermalTransmittance: uValue(0.25)}}});
type('transom', 'MEMBER', 'Transom 60 × 80', 'MEMBER', {made: material('Aluminium EN AW-6060'), code: FACADE});

const doorType = (key, name, items, psets, code) =>
  type(key, 'DOOR', name, 'DOOR', {items, psets, code, made: material(key === 'entrance' ? 'Triple glazing' : 'Spruce timber'), extra: [enumeration('DOOR'), enumeration('SINGLE_SWING_LEFT'), null, null]});
doorType('door', 'Interior door 900 × 2100', () => [box([0, -0.03, 0], [0.96, 0.03, 2.1], WOOD()), box([0.78, -0.08, 1], [0.9, -0.03, 1.06], STEEL())], {Pset_DoorCommon: {IsExternal: false, FireRating: 'EI 30', HandicapAccessible: true, AcousticRating: 'Rw 37 dB'}}, INTERIOR);
doorType('liftDoor', 'Lift landing door', () => [box([0, -0.03, 0], [1.1, 0.03, 2.1], STEEL()), box([0.54, -0.04, 0], [0.56, 0.04, 2.1], DARK())], {Pset_DoorCommon: {IsExternal: false, FireRating: 'E 90'}}, INTERIOR);
doorType('entrance', 'Glass entrance door', () => [box([0.03, -0.04, 0], [1.47, 0.04, 2.6], GLASS()), box([0.03, -0.05, 0], [1.47, 0.05, 0.08], STEEL()), box([1.3, -0.12, 0.9], [1.36, -0.06, 1.5], STEEL())], {Pset_DoorCommon: {IsExternal: true, SecurityRating: 'RC 3', HandicapAccessible: true}}, FACADE);
doorType('rollDoor', 'Sectional door 4000 × 4500', () => [box([0, -0.05, 0], [4, 0.05, 4.5], ALUMINIUM())], {Pset_DoorCommon: {IsExternal: true, ThermalTransmittance: uValue(1.3)}}, FACADE);

type('stair', 'STAIR', 'Precast half turn stair', 'HALF_TURN_STAIR', {made: material('Concrete C30/37'), code: STRUCTURE, psets: {Pset_StairCommon: {FireRating: 'R 90', HandicapAccessible: false}}});
type('railing', 'RAILING', 'Steel handrail', 'HANDRAIL', {made: material('Stainless steel'), code: INTERIOR});
type('bikeRack', 'RAILING', 'Bicycle stand', 'NOTDEFINED', {items: () => [tube([-0.4, 0, 0], [-0.4, 0, 0.8], 0.03, STEEL()), tube([0.4, 0, 0], [0.4, 0, 0.8], 0.03, STEEL()), tube([-0.4, 0, 0.8], [0.4, 0, 0.8], 0.03, STEEL())], made: material('Stainless steel'), code: OUTDOOR});
type('lift', 'TRANSPORTELEMENT', 'Passenger lift 1000 kg', 'ELEVATOR', {made: material('Stainless steel'), code: ['SRV.TRA', 'Conveying'], psets: {Pset_TransportElementElevator: {ClearWidth: typed('IFCPOSITIVELENGTHMEASURE', 1.1), ClearHeight: typed('IFCPOSITIVELENGTHMEASURE', 2.3), FireFightingLift: false}, ...maker('Schindler', '5500')}});
type('crane', 'TRANSPORTELEMENT', 'Overhead crane 5 t', 'CRANEWAY', {made: material('Steel S355'), code: ['SRV.TRA', 'Conveying'], psets: maker('Demag', 'EKKE 5000', 2024)});
type('ceiling', 'COVERING', 'Acoustic metal ceiling', 'CEILING', {made: material('Perforated steel'), code: INTERIOR, psets: {Pset_CoveringCommon: {AcousticRating: 'alpha w 0.75', FireRating: 'EI 30'}}});

const chair = () => [box([-0.24, -0.24, 0.44], [0.24, 0.24, 0.5], FABRIC()), box([-0.24, 0.2, 0.5], [0.24, 0.25, 0.95], FABRIC()), cylinder([0, 0, 0.04], 0.035, 0.4, STEEL()), box([-0.25, -0.03, 0], [0.25, 0.03, 0.04], STEEL()), box([-0.03, -0.25, 0], [0.03, 0.25, 0.04], STEEL())];
const furniture = (key, name, predefined, items, psets) => type(key, 'FURNITURE', name, predefined, {items, psets, code: FURNISHING, made: material('Spruce timber'), extra: [enumeration('NOTDEFINED'), enumeration(predefined)]});
furniture('chair', 'Task chair', 'CHAIR', chair, maker('Girsberger', 'Camiro'));
furniture('desk', 'Height adjustable desk 1600 × 800', 'DESK', () => [box([-0.8, -0.4, 0.72], [0.8, 0.4, 0.75], WOOD()), box([-0.76, -0.3, 0], [-0.7, 0.3, 0.72], STEEL()), box([0.7, -0.3, 0], [0.76, 0.3, 0.72], STEEL()), box([-0.28, 0.12, 0.75], [0.28, 0.16, 1.16], DARK())], maker('USM', 'Kitos M'));
furniture('meetingTable', 'Meeting table 3600 × 1200', 'TABLE', () => [box([-1.8, -0.6, 0.72], [1.8, 0.6, 0.76], WOOD()), box([-1.2, -0.1, 0], [-1.05, 0.1, 0.72], STEEL()), box([1.05, -0.1, 0], [1.2, 0.1, 0.72], STEEL())], maker('Vitra', 'Joyn'));
furniture('cafeTable', 'Café table Ø800', 'TABLE', () => [cylinder([0, 0, 0.72], 0.4, 0.03, WHITE()), cylinder([0, 0, 0], 0.04, 0.72, STEEL()), cylinder([0, 0, 0], 0.25, 0.02, STEEL())], maker('Embru', 'Bistro'));
furniture('sofa', 'Lounge sofa', 'SOFA', () => [box([-1, -0.45, 0], [1, 0.45, 0.42], SOFA()), box([-1, 0.25, 0.42], [1, 0.45, 0.85], SOFA()), box([-1, -0.45, 0.42], [-0.82, 0.25, 0.62], SOFA()), box([0.82, -0.45, 0.42], [1, 0.25, 0.62], SOFA())], maker('de Sede', 'DS-600'));
furniture('shelf', 'Filing shelf', 'SHELF', () => [0, 0.45, 0.9, 1.35, 1.8].map((z) => box([-0.6, -0.2, z], [0.6, 0.2, z + 0.03], WOOD())).concat([box([-0.62, -0.2, 0], [-0.6, 0.2, 1.83], WOOD()), box([0.6, -0.2, 0], [0.62, 0.2, 1.83], WOOD())]));
furniture('reception', 'Reception desk', 'DESK', () => [box([-2, -0.4, 0], [2, -0.3, 1.1], WOOD()), box([-2, -0.45, 1.1], [2, 0.3, 1.14], WHITE()), box([-2, -0.3, 0], [-1.9, 0.3, 1.1], WOOD()), box([1.9, -0.3, 0], [2, 0.3, 1.1], WOOD())]);
furniture('bench', 'Outdoor bench', 'CHAIR', () => [box([-0.9, -0.22, 0.42], [0.9, 0.22, 0.48], WOOD()), box([-0.9, 0.2, 0.55], [0.9, 0.24, 0.9], WOOD()), box([-0.8, -0.18, 0], [-0.72, 0.18, 0.42], STEEL()), box([0.72, -0.18, 0], [0.8, 0.18, 0.42], STEEL())]);
furniture('workbench', 'Workbench 2000 × 800', 'TABLE', () => [box([-1, -0.4, 0.86], [1, 0.4, 0.92], WOOD()), box([-0.95, -0.35, 0], [-0.87, 0.35, 0.86], STEEL()), box([0.87, -0.35, 0], [0.95, 0.35, 0.86], STEEL()), box([-1, 0.34, 0.92], [1, 0.4, 1.7], STEEL())], maker('Lista', '41.020'));

type('toilet', 'SANITARYTERMINAL', 'Wall hung WC', 'TOILETPAN', {items: () => [box([-0.18, -0.3, 0.2], [0.18, 0.2, 0.42], WHITE()), box([-0.2, 0.2, 0.2], [0.2, 0.3, 1], WHITE())], code: PLUMBING, made: material('Sanitary ceramic'), psets: maker('Laufen', 'Pro S'), system: ['Waste water', 'WASTEWATER']});
type('basin', 'SANITARYTERMINAL', 'Washbasin 600', 'WASHHANDBASIN', {items: () => [box([-0.3, -0.22, 0.75], [0.3, 0.22, 0.9], WHITE()), cylinder([0, 0.16, 0.9], 0.025, 0.2, STEEL())], code: PLUMBING, made: material('Sanitary ceramic'), psets: maker('Laufen', 'Val'), system: ['Cold water', 'DOMESTICCOLDWATER']});

type('luminaire', 'LIGHTFIXTURE', 'LED pendant 1200', 'DIRECTIONSOURCE', {items: () => [box([-0.6, -0.1, 0], [0.6, 0.1, 0.05], LIGHT())], code: ELECTRICAL, made: material('Aluminium EN AW-6060'), system: ['Lighting', 'LIGHTING'], psets: {Pset_LightFixtureTypeCommon: {TotalWattage: power(32), NumberOfSources: count(1)}, ...maker('Regent', 'Purelite')}});
type('streetLamp', 'LIGHTFIXTURE', 'Path luminaire 4 m', 'DIRECTIONSOURCE', {items: () => [cylinder([0, 0, 0], 0.07, 4, STEEL()), box([-0.3, -0.15, 4], [0.3, 0.15, 4.15], LIGHT())], code: ELECTRICAL, made: material('Steel S355'), system: ['Lighting', 'LIGHTING'], psets: {Pset_LightFixtureTypeCommon: {TotalWattage: power(45), NumberOfSources: count(1)}}});
type('sprinkler', 'FIRESUPPRESSIONTERMINAL', 'Pendent sprinkler K80', 'SPRINKLER', {items: () => [cylinder([0, 0, 0], 0.015, 0.16, STEEL()), cylinder([0, 0, -0.03], 0.055, 0.03, SPRINKLER())], code: ['SRV.FIR', 'Fire protection'], made: material('Brass'), system: ['Sprinkler', 'FIREPROTECTION'], psets: {Pset_FireSuppressionTerminalTypeSprinkler: {ActivationTemperature: typed('IFCTHERMODYNAMICTEMPERATUREMEASURE', 341.15), CoverageArea: typed('IFCAREAMEASURE', 12)}}});
type('diffuser', 'AIRTERMINAL', 'Swirl diffuser 600', 'DIFFUSER', {items: () => [box([-0.3, -0.3, -0.04], [0.3, 0.3, 0], WHITE()), cylinder([0, 0, 0], 0.12, 0.12, ALUMINIUM())], code: HVAC, made: material('Perforated steel'), system: ['Supply air', 'VENTILATION'], psets: {Pset_AirTerminalTypeCommon: {Shape: 'square', FaceType: 'swirl'}, ...maker('Trox', 'XARTO')}});
type('supplyDuct', 'DUCTSEGMENT', 'Galvanised supply duct', 'RIGIDSEGMENT', {code: HVAC, made: material('Galvanised steel'), system: ['Supply air', 'VENTILATION']});
type('extractDuct', 'DUCTSEGMENT', 'Galvanised extract duct', 'RIGIDSEGMENT', {code: HVAC, made: material('Galvanised steel'), system: ['Extract air', 'EXHAUST']});
const pipeType = (key, name, made, code, system) => type(key, 'PIPESEGMENT', name, 'RIGIDSEGMENT', {made: material(made), code, system});
pipeType('flowPipe', 'Heating flow pipe DN50', 'Black steel', HEATING, ['Heating flow', 'HEATING']);
pipeType('returnPipe', 'Heating return pipe DN50', 'Black steel', HEATING, ['Heating return', 'HEATING']);
pipeType('waterPipe', 'Drinking water pipe DN40', 'Stainless steel', PLUMBING, ['Cold water', 'DOMESTICCOLDWATER']);
pipeType('sprinklerPipe', 'Sprinkler pipe', 'Black steel', ['SRV.FIR', 'Fire protection'], ['Sprinkler', 'FIREPROTECTION']);
pipeType('wastePipe', 'Waste water pipe', 'PE-HD', PLUMBING, ['Waste water', 'WASTEWATER']);
pipeType('waterMain', 'Water main DN200', 'Ductile iron', PLUMBING, ['Site water main', 'WATERSUPPLY']);
pipeType('sewer', 'Sewer DN400', 'Vitrified clay', PLUMBING, ['Site sewer', 'SEWAGE']);
pipeType('districtPipe', 'District heating pipe DN150', 'Pre-insulated steel', HEATING, ['District heating', 'HEATING']);
type('tray', 'CABLECARRIERSEGMENT', 'Cable tray 300 × 60', 'CABLETRAYSEGMENT', {code: ELECTRICAL, made: material('Galvanised steel'), system: ['Power distribution', 'ELECTRICAL']});
type('radiator', 'SPACEHEATER', 'Trench convector 1800', 'CONVECTOR', {items: () => [box([-0.9, -0.12, 0], [0.9, 0.12, 0.18], ALUMINIUM())], code: HEATING, made: material('Aluminium EN AW-6060'), system: ['Heating flow', 'HEATING'], psets: {Pset_SpaceHeaterTypeCommon: {OutputCapacity: power(850)}, ...maker('Zehnder', 'Terraline')}});

type('boiler', 'BOILER', 'Heat pump 240 kW', 'WATER', {items: () => [box([-0.9, -0.6, 0], [0.9, 0.6, 1.8], HEAT_FLOW())], code: HEATING, made: material('Black steel'), system: ['Heating flow', 'HEATING'], psets: {Pset_BoilerTypeCommon: {NominalEfficiency: ratio(0.96)}, ...maker('CTA', 'Optiheat Duo')}});
type('pump', 'PUMP', 'Circulation pump', 'CIRCULATOR', {items: () => [box([-0.3, -0.2, 0], [0.3, 0.2, 0.25], DARK()), cylinder([0, 0, 0.25], 0.18, 0.4, COLD_WATER())], code: HEATING, made: material('Cast iron'), system: ['Heating flow', 'HEATING'], psets: maker('Biral', 'ModulA')});
type('tank', 'TANK', 'Buffer tank 3000 l', 'STORAGE', {items: () => [cylinder([0, 0, 0], 0.8, 2.4, ALUMINIUM())], code: HEATING, made: material('Black steel'), system: ['Heating return', 'HEATING'], psets: {Pset_TankTypeCommon: {NominalCapacity: typed('IFCVOLUMEMEASURE', 3)}}});
type('ahu', 'UNITARYEQUIPMENT', 'Air handling unit 24000 m³/h', 'AIRHANDLER', {items: () => [box([-2.4, -1, 0], [2.4, 1, 2], ALUMINIUM()), box([-2.3, -1.03, 0.2], [-1.2, -1, 1.8], DARK()), box([1.2, -1.03, 0.2], [2.3, -1, 1.8], DARK())], code: HVAC, made: material('Galvanised steel'), system: ['Supply air', 'VENTILATION'], psets: maker('Swegon', 'Gold RX')});
type('switchboard', 'ELECTRICDISTRIBUTIONBOARD', 'Main switchboard', 'SWITCHBOARD', {items: () => [box([-1.5, -0.3, 0], [1.5, 0.3, 2.1], TRAY())], code: ELECTRICAL, made: material('Galvanised steel'), system: ['Power distribution', 'ELECTRICAL']});
type('pv', 'SOLARDEVICE', 'PV module 430 Wp', 'SOLARPANEL', {code: ['SRV.PV', 'Photovoltaics'], made: material('Monocrystalline silicon'), system: ['Photovoltaics', 'ELECTRICAL'], psets: {Pset_SolarDeviceTypeCommon: {PeakPower: power(430)}, ...maker('Meyer Burger', 'White 430')}});
type('manhole', 'DISTRIBUTIONCHAMBERELEMENT', 'Precast manhole Ø1000', 'MANHOLE', {items: () => [cylinder([0, 0, -2.6], 0.6, 2.6, CONCRETE()), cylinder([0, 0, 0], 0.4, 0.06, DARK())], code: OUTDOOR, made: material('Concrete C30/37'), system: ['Site sewer', 'SEWAGE']});

const tree = (key, name, radius, trunk) => type(key, 'GEOGRAPHICELEMENT', name, 'NOTDEFINED', {items: () => Object.assign([ball([0, 0, trunk + radius * 0.8], radius, LEAVES(), 1.2)], {faceted: true}), code: OUTDOOR});
tree('crownLarge', 'Lime tree crown', 2.2, 2.6);
tree('crownSmall', 'Rowan crown', 1.4, 1.8);
type('trunk', 'GEOGRAPHICELEMENT', 'Tree trunk', 'NOTDEFINED', {items: () => [cylinder([0, 0, 0], 0.16, 2.8, BARK())], code: OUTDOOR});

const car = (paint) => () => [
  box([-0.9, -2.1, 0.3], [0.9, 2.1, 0.85], paint()),
  box([-0.82, -0.9, 0.85], [0.82, 1.2, 1.45], paint()),
  ...[-1.35, 1.35].flatMap((y) => [-0.95, 0.72].map((x) => tube([x, y, 0.33], [x + 0.23, y, 0.33], 0.33, DARK()))),
];
CAR_PAINTS.forEach((paint, i) => type(`car${i}`, 'BUILDINGELEMENTPROXY', `Parked car ${i + 1}`, 'ELEMENT', {items: car(paint)}));
type('machine', 'BUILDINGELEMENTPROXY', 'Machining centre', 'ELEMENT', {items: () => [box([-1.4, -0.9, 0], [1.4, 0.9, 1.9], WHITE()), box([-1, -0.93, 0.8], [0.4, -0.9, 1.6], GLASS()), box([0.7, -1.05, 1], [1.2, -0.9, 1.5], DARK())], made: material('Cast iron'), code: ['EQP.WSH', 'Workshop equipment'], psets: maker('Mikron', 'MILL S 600')});

type('ramp', 'RAMP', 'Car park ramp', 'STRAIGHT_RUN_RAMP', {made: material('Concrete C30/37'), code: STRUCTURE, psets: {Pset_RampCommon: {FireRating: 'R 90', HandicapAccessible: false}}});
pipeType('gasMain', 'Gas main DN100', 'PE-HD', ['SRV.GAS', 'Gas'], ['Gas supply', 'GAS']);
pipeType('stormPipe', 'Storm water pipe DN300', 'PE-HD', PLUMBING, ['Storm water', 'STORMWATER']);
pipeType('probe', 'Geothermal probe PE 40', 'PE-HD', HEATING, ['Geothermal', 'HEATING']);
type('powerCable', 'CABLESEGMENT', 'Medium voltage cable 3 × 150', 'CABLESEGMENT', {made: material('Copper'), code: ELECTRICAL, system: ['Power distribution', 'ELECTRICAL']});
type('fibreCable', 'CABLESEGMENT', 'Fibre optic duct 4 × 50', 'CABLESEGMENT', {made: material('PE-HD'), code: ['SRV.ICT', 'Communications'], system: ['Data network', 'DATA']});
type('transformer', 'TRANSFORMER', 'Cast resin transformer 1000 kVA', 'VOLTAGE', {items: () => [box([-1, -0.6, 0], [1, 0.6, 1.9], TRAY())], code: ELECTRICAL, made: material('Copper'), system: ['Power distribution', 'ELECTRICAL'], psets: maker('Rauscher & Stoecklin', 'Tera 1000')});
type('generator', 'ELECTRICGENERATOR', 'Standby generator 500 kVA', 'ENGINEGENERATOR', {items: () => [box([-1.8, -0.8, 0], [1.8, 0.8, 1.7], DARK()), tube([1.2, 0, 1.7], [1.2, 0, 3], 0.15, STEEL())], code: ELECTRICAL, made: material('Cast iron'), system: ['Power distribution', 'ELECTRICAL'], psets: maker('Liebherr', 'G9508')});
type('rack', 'COMMUNICATIONSAPPLIANCE', 'Server rack 42 U', 'NETWORKAPPLIANCE', {items: () => [box([-0.3, -0.5, 0], [0.3, 0.5, 2], DARK()), box([-0.26, -0.53, 0.2], [0.26, -0.5, 1.9], SPANDREL())], code: ['SRV.ICT', 'Communications'], made: material('Galvanised steel'), system: ['Data network', 'DATA'], psets: maker('Rittal', 'TS IT')});
type('retention', 'TANK', 'Storm water retention tank 80 m³', 'STORAGE', {items: () => [tube([-5, 0, 0], [5, 0, 0], 1.6, CONCRETE())], code: PLUMBING, made: material('Concrete C30/37'), system: ['Storm water', 'STORMWATER'], psets: {Pset_TankTypeCommon: {NominalCapacity: typed('IFCVOLUMEMEASURE', 80)}}});
const SOILS = [
  ['Topsoil', 'OH', [0.36, 0.26, 0.15], '1e-5 m/s', '-'],
  ['Clayey silt', 'ML', [0.62, 0.52, 0.34], '1e-7 m/s', '150 kPa'],
  ['Sandy gravel', 'GW', [0.76, 0.69, 0.55], '1e-3 m/s', '350 kPa'],
  ['Lake clay', 'CL', [0.45, 0.52, 0.55], '1e-9 m/s', '120 kPa'],
  ['Moraine', 'GM', [0.55, 0.45, 0.4], '1e-6 m/s', '450 kPa'],
  ['Molasse sandstone', 'Rock', [0.6, 0.56, 0.4], '1e-8 m/s', '1500 kPa'],
];
SOILS.forEach(([name], i) => type(`soil${i}`, 'GEOGRAPHICELEMENT', `Soil layer: ${name}`, 'NOTDEFINED', {made: material(name), code: ['GEO.STR', 'Soil layer']}));

// ---- helpers for repeated parts -------------------------------------------------------------------------------------------

/** A horizontal run split into segments, with length quantities. */
function run(level, key, name, from, to, segments, section, surface, {system} = {}) {
  for (let i = 0; i < segments; i++) {
    const at = (t) => from.map((v, k) => v + (to[k] - v) * t);
    const [a, b] = [at(i / segments), at((i + 1) / segments)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const item = Array.isArray(section) ? bar(a, b, section[0], section[1], surface()) : tube(a, b, section, surface());
    const segment = place(level, key, segments > 1 ? `${name} ${i + 1}` : name, [0, 0, 0], {items: [item], system});
    const area = Array.isArray(section) ? 2 * (section[0] + section[1]) * length : 2 * Math.PI * section * length;
    describe(segment, Array.isArray(section) ? 'Pset_DuctSegmentTypeCommon' : 'Pset_PipeSegmentTypeCommon', Array.isArray(section)
      ? {NominalWidth: typed('IFCPOSITIVELENGTHMEASURE', section[0]), NominalHeight: typed('IFCPOSITIVELENGTHMEASURE', section[1])}
      : {NominalDiameter: typed('IFCPOSITIVELENGTHMEASURE', section * 2)});
    quantities(segment, 'Qto_SegmentBaseQuantities', [['Length', 'LENGTH', length], ['OuterSurfaceArea', 'AREA', area]]);
  }
}

function column(level, name, x, y, height, size = 0.4) {
  const object = place(level, 'column', name, [x, y, 0], {items: [box([-size / 2, -size / 2, 0], [size / 2, size / 2, height], CONCRETE())]});
  quantities(object, 'Qto_ColumnBaseQuantities', [['Length', 'LENGTH', height], ['CrossSectionArea', 'AREA', size * size], ['NetVolume', 'VOLUME', size * size * height], ['NetWeight', 'WEIGHT', size * size * height * 2500]]);
}

function beam(level, name, from, to) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const object = place(level, 'beam', name, [0, 0, 0], {items: [bar(from, to, 0.3, 0.4, CONCRETE())]});
  quantities(object, 'Qto_BeamBaseQuantities', [['Length', 'LENGTH', length], ['CrossSectionArea', 'AREA', 0.12], ['NetVolume', 'VOLUME', 0.12 * length]]);
}

function wall(level, key, name, min, max, surface = CONCRETE) {
  const object = place(level, key, name, [0, 0, 0], {items: [box(min, max, surface())]});
  const [dx, dy, height] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const [length, width] = dx > dy ? [dx, dy] : [dy, dx];
  quantities(object, 'Qto_WallBaseQuantities', [['Length', 'LENGTH', length], ['Height', 'LENGTH', height], ['Width', 'LENGTH', width], ['GrossSideArea', 'AREA', length * height], ['GrossVolume', 'VOLUME', length * height * width]]);
  return object;
}

function slab(level, key, name, min, max, surface = SCREED) {
  const object = place(level, key, name, [0, 0, 0], {items: [box(min, max, surface())]});
  const [dx, dy, dz] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  quantities(object, 'Qto_SlabBaseQuantities', [['Width', 'LENGTH', dz], ['Perimeter', 'LENGTH', 2 * (dx + dy)], ['GrossArea', 'AREA', dx * dy], ['GrossVolume', 'VOLUME', dx * dy * dz]]);
  return object;
}

/** A door of the type `key` with its opening in `host`, `width` along +x (`angle` 0) or +y (π/2). */
function door(level, key, name, host, at, width, height, angle = 0) {
  const [x, y, z] = at;
  const opening = angle ? hole(level, host, [x - 0.3, y, z], [x + 0.3, y + width, z + height]) : hole(level, host, [x, y - 0.3, z], [x + width, y + 0.3, z + height]);
  const object = place(level, key, name, at, {angle, tail: [height, width, enumeration('DOOR'), enumeration('SINGLE_SWING_LEFT'), null]});
  fill(opening, object);
  describe(object, 'Pset_ManufacturerOccurrence', {BarCode: `DR-${tag}`, AssemblyPlace: 'site'});
  return object;
}

function equipment(level, key, name, at, options) {
  const object = place(level, key, name, at, options);
  describe(object, 'Pset_ManufacturerOccurrence', {SerialNumber: `SN-${String(tag).padStart(7, '0')}`, BarCode: `AS-${tag}`});
  describe(object, 'Pset_Condition', {AssessmentDate: date('2026-11-15'), AssessmentCondition: tag % 9 === 0 ? 'service due' : 'good'});
  describe(object, 'Pset_Warranty', {WarrantyIdentifier: 'GW-2025', WarrantyEndDate: date('2030-12-31'), IsExtendedWarranty: false});
  return object;
}

// ---- office tower -------------------------------------------------------------------------------------------------------

const tower = building('Tower', 'Office building with basement car park', [0, 0, 0]);
const levels = [
  storey(tower, 'Basement 4', -14.1, 4.2),
  storey(tower, 'Basement 3', -9.9, 3.2),
  storey(tower, 'Basement 2', -6.7, 3.2),
  storey(tower, 'Basement 1', -3.5, 3.5),
  storey(tower, 'Ground floor', 0, 4.5),
  ...Array.from({length: 6}, (_, i) => storey(tower, `Level ${i + 1}`, 4.5 + i * 3.6, 3.6)),
  storey(tower, 'Roof', 26.1, 1.2),
];
const basements = levels.slice(0, 4);
const [b4, b3, b2, b1] = basements;
const officeLevels = levels.slice(4, -1);
const roof = levels.at(-1);

const GRID_X = Array.from({length: 9}, (_, i) => -23.7 + (i * 47.4) / 8);
const GRID_Y = Array.from({length: 5}, (_, i) => -11.7 + (i * 23.4) / 4);
const AXES = 'ABCDE';

/** Openings for both stairs and the two lift shafts. */
function shafts(level, floor) {
  for (const x of [-23.6, 18.4]) hole(level, floor, [x, 4.2, -0.5], [x + 5.2, 11.2, 0.2]);
  for (const x of [-5.6, -2.9]) hole(level, floor, [x, 5, -0.5], [x + 2.5, 7.6, 0.2]);
}

/** A half turn stair from this level to the next one. */
function stair(level, x, label) {
  const rise = level.height / 2 / 10;
  const items = [];
  for (let i = 0; i < 10; i++) {
    items.push(box([x, 4.3 + i * 0.4, i * rise], [x + 2.4, 4.7 + i * 0.4, (i + 1) * rise], CONCRETE()));
    items.push(box([x + 2.6, 7.9 - i * 0.4, level.height / 2 + i * rise], [x + 5, 8.3 - i * 0.4, level.height / 2 + (i + 1) * rise], CONCRETE()));
  }
  items.push(box([x, 8.3, level.height / 2 - 0.2], [x + 5, 10.8, level.height / 2], CONCRETE()));
  const object = place(level, 'stair', `Stair ${label}`, [0, 0, 0], {items});
  describe(object, 'Pset_StairCommon', {NumberOfRiser: count(20), RiserHeight: typed('IFCPOSITIVELENGTHMEASURE', Math.round(rise * 1000) / 1000), TreadLength: typed('IFCPOSITIVELENGTHMEASURE', 0.4)});
  const rail = (from, to) => tube(from, to, 0.03, STEEL());
  place(level, 'railing', `Handrail ${label}`, [0, 0, 0], {
    items: [rail([x + 2.45, 4.3, 0.95], [x + 2.45, 8.3, level.height / 2 + 0.95]), rail([x + 2.55, 8.3, level.height / 2 + 0.95], [x + 2.55, 4.3, level.height + 0.95])],
  });
}

// columns, core and stairs run through all levels up to the roof
for (const level of [...basements, ...officeLevels]) {
  const h = level.height;
  GRID_Y.forEach((y, j) => GRID_X.forEach((x, i) => column(level, `Column ${AXES[j]}${i + 1} · ${level.name.split(' · ')[1]}`, x, y, h - 0.3)));
  stair(level, -23.5, 'west');
  stair(level, 18.5, 'east');
  wall(level, 'coreWall', 'Core wall west', [-6, 3.75, 0], [-5.75, 11.85, h - 0.3]);
  wall(level, 'coreWall', 'Core wall back', [-5.75, 8, 0], [-0.25, 8.25, h - 0.3]);
  wall(level, 'coreWall', 'Core wall middle', [-3.1, 4.75, 0], [-2.9, 8, h - 0.3]);
  wall(level, 'coreWall', 'Core wall east', [-0.25, 3.75, 0], [0, 11.85, h - 0.3]);
  const front = wall(level, 'coreWall', 'Lift front wall', [-5.75, 4.5, 0], [-0.25, 4.75, h - 0.3]);
  [-5, -2.3].forEach((x, i) => door(level, 'liftDoor', `Lift ${i + 1} door`, front, [x, 4.62, 0], 1.1, 2.1));
}

// lifts with their guide rails over the whole height
[-5.4, -2.7].forEach((x, i) => {
  const items = [box([x, 5.2, 0.02], [x + 2.1, 7.4, 2.6], STEEL()), tube([x + 0.1, 7.55, -14.1], [x + 0.1, 7.55, 27], 0.05, DARK()), tube([x + 2, 7.55, -14.1], [x + 2, 7.55, 27], 0.05, DARK())];
  const lift = equipment(officeLevels[0], 'lift', `Lift ${i + 1}`, [0, 0, 0], {items});
  describe(lift, 'Pset_TransportElementCommon', {CapacityPeople: count(13), CapacityWeight: typed('IFCMASSMEASURE', 1000)});
});

// risers in the shaft behind the lifts
for (const level of [...basements, ...officeLevels]) {
  const h = level.height;
  const up = (key, name, x, y, section, surface, system) => run(level, key, `${name} riser`, [x, y, 0], [x, y, h], 1, section, surface, {system});
  up('supplyDuct', 'Supply air', -4.8, 9.3, [0.8, 0.5], SUPPLY_AIR);
  up('extractDuct', 'Extract air', -3.6, 9.3, [0.8, 0.5], EXTRACT_AIR);
  up('flowPipe', 'Heating flow', -2.6, 9.2, 0.08, HEAT_FLOW);
  up('returnPipe', 'Heating return', -2.2, 9.2, 0.08, HEAT_RETURN);
  up('waterPipe', 'Cold water', -1.8, 9.2, 0.05, COLD_WATER);
  up('sprinklerPipe', 'Sprinkler', -1.4, 9.2, 0.07, SPRINKLER);
  up('wastePipe', 'Waste water', -0.9, 9.2, 0.1, WASTE);
}

/** Curtain wall of one side: mullions, glass and spandrel panels every 1.5 m between two transoms. */
function curtainWall(level, side, {entrance = false} = {}) {
  const ground = level.height > 4;
  const alongX = side === 'south' || side === 'north';
  const offset = {south: -12, north: 12, west: -24, east: 24}[side];
  const [start, bays] = alongX ? [-24, 32] : [-12, 16];
  const at = (u, z = 0) => (alongX ? [u, offset, z] : [offset, u, z]);
  const angle = alongX ? 0 : Math.PI / 2;
  const whole = place(level, 'curtainWall', `Curtain wall ${side} · ${level.name.split(' · ')[1]}`, [0, 0, 0], {items: [bar(at(start, level.height - 0.04), at(start + bays * 1.5, level.height - 0.04), 0.1, 0.08, ALUMINIUM())]});
  const parts = [];
  const part = (key, name, u, z) => parts.push(place(level, key, name, at(u, z), {angle, contained: false}));
  for (let i = 0; i < bays; i++) {
    const u = start + i * 1.5;
    const label = `${side} ${i + 1}`;
    part(`mullion${ground ? 'Ground' : 'Typical'}`, `Mullion ${label}`, u, 0);
    part('spandrel', `Spandrel ${label}`, u, level.height - 0.6);
    if (entrance && (i === 15 || i === 16)) {
      const d = place(level, 'entrance', `Entrance door ${i - 14}`, at(u, 0), {tail: [2.6, 1.5, enumeration('DOOR'), enumeration('SINGLE_SWING_LEFT'), null]});
      describe(d, 'Pset_ManufacturerOccurrence', {BarCode: `DR-${tag}`, AssemblyPlace: 'site'});
    } else {
      part(`glass${ground ? 'Ground' : 'Typical'}`, `Glass panel ${label}`, u, 0);
    }
  }
  parts.push(place(level, 'transom', `Transom ${side}`, [0, 0, 0], {items: [bar(at(start, 0.3), at(start + bays * 1.5, 0.3), 0.06, 0.08, ALUMINIUM())], contained: false}));
  root('IFCRELAGGREGATES', null, null, whole, parts);
}

const zones = new Map();
function zone(name, space) {
  if (!zones.has(name)) zones.set(name, []);
  zones.get(name).push(space);
}

officeLevels.forEach((level, floor) => {
  const h = level.height;
  const short = level.name.split(' · ')[1];
  const ground = floor === 0;

  // structure: floor slab and the downstand beams below the slab above
  const floorSlab = slab(level, 'slab', `Floor slab · ${short}`, [-23.95, -11.95, -0.3], [23.95, 11.95, 0]);
  shafts(level, floorSlab);
  const z = h - 0.5;
  for (const y of GRID_Y) for (let i = 0; i < 8; i++) beam(level, `Beam ${AXES[GRID_Y.indexOf(y)]}${i + 1}-${i + 2}`, [GRID_X[i], y, z], [GRID_X[i + 1], y, z]);
  GRID_X.forEach((x, i) => {
    for (let j = 0; j < 4; j++) if (!(i === 4 && j === 3)) beam(level, `Beam ${i + 1} ${AXES[j]}-${AXES[j + 1]}`, [x, GRID_Y[j], z], [x, GRID_Y[j + 1], z]);
  });
  for (const side of ['south', 'north', 'east', 'west']) curtainWall(level, side, {entrance: ground && side === 'south'});

  // rooms along the north side, corridor, open area to the south
  const uses = ground ? ['Stair', 'Café', 'Café', 'Lift shaft', 'Restrooms', 'Meeting room', 'Meeting room', 'Stair'] : ['Stair', 'Office', 'Office', 'Lift shaft', 'Restrooms', 'Meeting room', 'Meeting room', 'Stair'];
  const number = (i) => `${floor}.${String(i).padStart(2, '0')}`;
  uses.forEach((use, i) => {
    const x = -24 + i * 6;
    const space = room(level, number(i + 1), use, [x + 0.1, 3.6, 0], [x + 5.9, 11.8, h - 0.3], {people: use === 'Office' ? 2 : use === 'Meeting room' ? 8 : 0, temperature: use === 'Stair' ? 17 : 21});
    zone(use === 'Office' || use === 'Meeting room' ? `Tenant area ${short}` : 'Common area', space);
    if (use !== 'Lift shaft') {
      const corridorWall = wall(level, 'partition', `Corridor wall ${number(i + 1)}`, [x + (i === 4 ? 0 : 0.1), 3.45, 0], [x + 6 - 0.1, 3.6, h - 0.3], PLASTER);
      door(level, 'door', `Door ${number(i + 1)}`, corridorWall, [x + 3.9, 3.52, 0], 0.96, 2.1);
    }
  });
  for (const x of [-18, -12, 6, 12, 18]) wall(level, 'partition', `Partition at x ${x}`, [x - 0.075, 3.6, 0], [x + 0.075, 11.85, h - 0.3], PLASTER);
  zone('Common area', room(level, number(9), 'Corridor', [-23.8, 1.5, 0], [23.8, 3.4, h - 0.3], {temperature: 19}));
  for (const [i, x0, x1] of [[10, -23.8, 0], [11, 0, 23.8]]) {
    const use = ground ? 'Lobby' : 'Open office';
    zone(ground ? 'Common area' : `Tenant area ${short}`, room(level, number(i), use, [x0, -11.8, 0], [x1, 1.4, h - 0.3], {people: ground ? 0 : 28}));
  }

  // furniture
  const chairAt = (x, y, angle, name) => place(level, 'chair', name, [x, y, 0], {angle});
  if (ground) {
    place(level, 'reception', 'Reception', [0, -3, 0]);
    chairAt(0, -2.2, 0, 'Reception chair');
    [[-10, -8], [-6, -8], [-8, -5.5], [8, -5.5], [6, -8], [10, -8]].forEach(([x, y], i) => place(level, 'sofa', `Lounge sofa ${i + 1}`, [x, y, 0], {angle: y > -7 ? 0 : Math.PI}));
    for (let i = 0; i < 10; i++) {
      const [x, y] = [-22 + (i % 5) * 2.2, i < 5 ? 6 : 9];
      place(level, 'cafeTable', `Café table ${i + 1}`, [x + 6.5, y, 0]);
      for (let k = 0; k < 4; k++) chairAt(x + 6.5 + 0.6 * Math.cos((k * Math.PI) / 2), y + 0.6 * Math.sin((k * Math.PI) / 2), (k * Math.PI) / 2 - Math.PI / 2, `Café chair ${i * 4 + k + 1}`);
    }
  } else {
    let n = 0;
    for (const row of [-8.3, -2.8]) {
      for (let x = -21; x <= 21; x += 3.5) {
        for (const side of [-1, 1]) {
          place(level, 'desk', `Desk ${floor}-${++n}`, [x, row + side * 0.45, 0], {angle: side < 0 ? 0 : Math.PI});
          chairAt(x, row + side * 1.2, side < 0 ? Math.PI : 0, `Chair ${floor}-${n}`);
        }
      }
    }
    for (const x of [-15, -9]) {
      for (const [i, dy] of [[1, 6.2], [2, 9]]) {
        place(level, 'desk', `Desk ${floor}-${++n}`, [x - 1, dy, 0]);
        chairAt(x - 1, dy - 0.75, Math.PI, `Chair ${floor}-${n}`);
      }
      place(level, 'shelf', `Shelf ${floor}-${x}`, [x + 1.8, 11.4, 0]);
    }
  }
  for (const x of [9, 15]) {
    place(level, 'meetingTable', `Meeting table ${floor}-${x}`, [x, 7.6, 0]);
    for (let k = 0; k < 4; k++) {
      chairAt(x - 1.35 + k * 0.9, 6.6, Math.PI, `Meeting chair ${floor}-${x}-${k + 1}`);
      chairAt(x - 1.35 + k * 0.9, 8.6, 0, `Meeting chair ${floor}-${x}-${k + 5}`);
    }
  }
  for (let i = 0; i < 3; i++) place(level, 'toilet', `WC ${floor}-${i + 1}`, [1 + i * 1.4, 11.4, 0]);
  for (let i = 0; i < 3; i++) place(level, 'basin', `Washbasin ${floor}-${i + 1}`, [1 + i * 1.4, 4, 0], {angle: Math.PI});
  run(level, 'waterPipe', 'Cold water to restrooms', [-0.9, 3.9, 0.55], [3.8, 3.9, 0.55], 1, 0.025, COLD_WATER);
  run(level, 'wastePipe', 'Waste from restrooms', [-0.9, 11.7, 0.15], [3.8, 11.7, 0.15], 1, 0.06, WASTE);

  // ceilings
  const ceiling = (name, x0, y0, x1, y1) => {
    const object = place(level, 'ceiling', name, [0, 0, 0], {items: [box([x0, y0, h - 0.95], [x1, y1, h - 0.93], CEILING())]});
    quantities(object, 'Qto_CoveringBaseQuantities', [['GrossArea', 'AREA', (x1 - x0) * (y1 - y0)]]);
  };
  for (let i = 0; i < 8; i++) {
    if (uses[i] !== 'Stair' && uses[i] !== 'Lift shaft') ceiling(`Ceiling ${number(i + 1)}`, -23.9 + i * 6, 3.6, -18.1 + i * 6, 11.8);
    ceiling(`Ceiling south ${i + 1}`, -23.8 + i * 5.95, -11.8, -17.9 + i * 5.95, 1.4);
  }

  // lighting and sprinklers
  let lamp = 0;
  for (let y = -10; y <= 10; y += 4) for (let x = -22; x <= 22; x += 4) if (!(x < -18 && y > 4) && !(x > 18 && y > 4) && !(x > -6 && x < 0 && y > 4)) place(level, 'luminaire', `Luminaire ${floor}-${++lamp}`, [x, y, h - 1]);
  const sprinklerZ = h - 0.92;
  run(level, 'sprinklerPipe', 'Sprinkler main', [-21, 2.2, h - 0.72], [21, 2.2, h - 0.72], 7, 0.05, SPRINKLER);
  let head = 0;
  for (let x = -21; x <= 21; x += 3.5) {
    run(level, 'sprinklerPipe', `Sprinkler branch ${Math.round((x + 21) / 3.5) + 1}`, [x, -9.5, h - 0.76], [x, 9.5, h - 0.76], 1, 0.022, SPRINKLER);
    for (const y of [-9, -4.5, 0, 4.5, 9]) equipment(level, 'sprinkler', `Sprinkler ${floor}-${++head}`, [x, y, sprinklerZ]);
  }

  // ventilation: mains along the corridor, branches into the bays
  run(level, 'supplyDuct', 'Supply main', [-21, 2.8, h - 0.5], [21, 2.8, h - 0.5], 7, [0.6, 0.35], SUPPLY_AIR);
  run(level, 'extractDuct', 'Extract main', [-21, 1.8, h - 0.5], [21, 1.8, h - 0.5], 7, [0.5, 0.3], EXTRACT_AIR);
  run(level, 'supplyDuct', 'Supply connection', [-4.8, 9, h - 0.5], [-4.8, 2.8, h - 0.5], 1, [0.6, 0.35], SUPPLY_AIR);
  let outlet = 0;
  for (let i = 0; i < 8; i++) {
    const x = -20 + i * 5.7;
    run(level, 'supplyDuct', `Supply branch south ${i + 1}`, [x, 2.5, h - 0.55], [x, -9, h - 0.55], 2, [0.3, 0.2], SUPPLY_AIR);
    run(level, 'extractDuct', `Extract branch north ${i + 1}`, [x + 1.2, 2, h - 0.55], [x + 1.2, 9.5, h - 0.55], 1, [0.3, 0.2], EXTRACT_AIR);
    for (const y of [-8, -3]) equipment(level, 'diffuser', `Supply diffuser ${floor}-${++outlet}`, [x, y, h - 0.82]);
    equipment(level, 'diffuser', `Extract grille ${floor}-${++outlet}`, [x + 1.2, 9, h - 0.82], {system: ['Extract air', 'EXHAUST']});
  }

  // heating along both long facades, cable trays along the corridor
  for (const [side, y] of [['south', -11.55], ['north', 11.55]]) {
    run(level, 'flowPipe', `Heating flow ${side}`, [-23.4, y, -0.02], [23.4, y, -0.02], 8, 0.03, HEAT_FLOW);
    run(level, 'returnPipe', `Heating return ${side}`, [-23.4, y - Math.sign(y) * 0.12, -0.02], [23.4, y - Math.sign(y) * 0.12, -0.02], 8, 0.03, HEAT_RETURN);
    for (let i = 0; i < 16; i++) equipment(level, 'radiator', `Convector ${floor} ${side} ${i + 1}`, [-22.5 + i * 3, y - Math.sign(y) * 0.02, 0]);
  }
  run(level, 'tray', 'Cable tray', [-22, 2.2, h - 0.42], [22, 2.2, h - 0.42], 8, [0.3, 0.06], TRAY);
});

// basements: car park to the south, ramps at both ends, stores and plant to the north
/** Where the ramp from a basement floor to the one above runs. */
const rampX = new Map([[b4, -21], [b3, 21], [b2, -21]]);
let bay = 0;
for (const [index, level] of basements.entries()) {
  const short = level.name.split(' · ')[1];
  const h = level.height - 0.3;
  const floor = level === b4
    ? slab(level, 'baseSlab', 'Base slab', [-24.35, -12.35, -0.5], [24.35, 12.35, 0], CONCRETE)
    : slab(level, 'slab', `Floor slab · ${short}`, [-23.95, -11.95, -0.3], [23.95, 11.95, 0], CONCRETE);
  if (level === b4) describe(floor, 'Pset_EnvironmentalImpactIndicators', {Reference: 'KBOB 2025', ExpectedServiceLife: count(80)});
  else shafts(level, floor);
  // the opening above the ramp coming from below
  const below = rampX.get(basements[index - 1]);
  if (below !== undefined) hole(level, floor, [below - 2, -11.4, -0.5], [below + 2, 2.4, 0.2]);
  if (rampX.has(level)) {
    const x = rampX.get(level);
    const ramp = place(level, 'ramp', `Ramp · ${short}`, [0, 0, 0], {items: [bar([x, -11.2, 0], [x, 2.2, level.height], 3.8, 0.25, ASPHALT())]});
    describe(ramp, 'Pset_RampFlightCommon', {Slope: typed('IFCPOSITIVERATIOMEASURE', Math.round((level.height / 13.4) * 1000) / 1000)});
  }
  wall(level, 'retaining', `Basement wall south · ${short}`, [-24.35, -12.35, 0], [24.35, -12, h]);
  wall(level, 'retaining', `Basement wall north · ${short}`, [-24.35, 12, 0], [24.35, 12.35, h]);
  wall(level, 'retaining', `Basement wall west · ${short}`, [-24.35, -12, 0], [-24, 12, h]);
  wall(level, 'retaining', `Basement wall east · ${short}`, [24, -12, 0], [24.35, 12, h]);
  for (let x = -15; x <= 15; x += 6) for (const y of [-5.3, 3]) place(level, 'luminaire', `Basement light ${short} ${x} ${y}`, [x, y, level.height - 0.6]);
  run(level, 'sprinklerPipe', 'Car park sprinkler main', [-17, -5.3, level.height - 0.45], [17, -5.3, level.height - 0.45], 6, 0.05, SPRINKLER);
  run(level, 'extractDuct', 'Car park extract duct', [-17, 2.4, level.height - 0.65], [17, 2.4, level.height - 0.65], 6, [0.7, 0.35], EXTRACT_AIR);
  if (level !== b4) {
    let n = 0;
    for (const [y, angle] of [[-9, 0], [-1.6, Math.PI]]) {
      for (let i = 0; i < 13; i++) {
        const x = -16.2 + i * 2.7;
        const number = `B${basements.length - index}-P${String(++n).padStart(2, '0')}`;
        const space = room(level, number, 'Parking', [x - 1.25, y - 2.5, 0], [x + 1.25, y + 2.5, 0.02], {predefined: 'PARKING', surface: PARKING});
        zone(`Car park ${short}`, space);
        if (++bay % 4) {
          const vehicle = place(level, `car${bay % 4}`, `Car in ${number}`, [x, y, 0], {angle});
          describe(vehicle, 'Pset_Parking', {Bay: number, Electric: bay % 5 === 0});
        }
      }
    }
  }
}

// plant room on the first basement floor
[[-19.5, 9], [-17, 9]].forEach(([x, y], i) => equipment(b1, 'boiler', `Heat pump ${i + 1}`, [x, y, 0]));
[[-14.5, 9], [-12.5, 9]].forEach(([x, y], i) => equipment(b1, 'tank', `Buffer tank ${i + 1}`, [x, y, 0]));
for (let i = 0; i < 6; i++) equipment(b1, 'pump', `Pump ${i + 1}`, [-19.5 + i * 1.5, 6.5, 0]);
equipment(b1, 'ahu', 'Air handling unit basement', [9, 9.5, 0]);
equipment(b1, 'switchboard', 'Main switchboard', [16, 11.4, 0]);
run(b1, 'flowPipe', 'Heating flow header', [-19.5, 8, 2.4], [-2.6, 8, 2.4], 4, 0.09, HEAT_FLOW);
run(b1, 'returnPipe', 'Heating return header', [-19.5, 7.6, 2.4], [-2.2, 7.6, 2.4], 4, 0.09, HEAT_RETURN);
run(b1, 'supplyDuct', 'Basement supply duct', [6.6, 9.5, 2.5], [-4.8, 9.5, 2.5], 3, [0.8, 0.45], SUPPLY_AIR);
run(b1, 'waterPipe', 'House water entry', [-1.8, -12, 2.6], [-1.8, 9.2, 2.6], 3, 0.06, COLD_WATER);
run(b1, 'wastePipe', 'Sewer connection', [-0.9, 9.2, 0.3], [-0.9, -12, 0.3], 3, 0.12, WASTE);
run(b1, 'tray', 'Basement cable tray', [16, 10.6, 2.6], [-20, 10.6, 2.6], 6, [0.4, 0.06], TRAY);
const entry = place(b1, 'ramp', 'Car park entry ramp', [0, 0, 0], {items: [bar([-24.4, 8, 0], [-38, 8, 3.5], 4, 0.25, ASPHALT())]});
describe(entry, 'Pset_RampFlightCommon', {Slope: typed('IFCPOSITIVERATIOMEASURE', 0.257)});

// bicycles on the second, stores on the third basement floor
for (let i = 0; i < 16; i++) place(b2, 'bikeRack', `Basement bicycle stand ${i + 1}`, [2 + i * 0.95, 9.5, 0]);
for (let i = 0; i < 16; i++) place(b3, 'shelf', `Storage rack ${i + 1}`, [(i < 8 ? -16 : 4) + (i % 8) * 1.5, 10.6, 0]);

// technical floor at the bottom
equipment(b4, 'tank', 'Sprinkler water tank', [-15, 8.5, 0], {system: ['Sprinkler', 'FIREPROTECTION']});
for (const [i, x] of [-12.6, -10.6].entries()) equipment(b4, 'pump', `Sprinkler pump ${i + 1}`, [x, 8.5, 0], {system: ['Sprinkler', 'FIREPROTECTION']});
for (const [i, x] of [3, 6].entries()) equipment(b4, 'transformer', `Transformer ${i + 1}`, [x, 9.5, 0]);
equipment(b4, 'generator', 'Standby generator', [11.5, 9, 0]);
for (let i = 0; i < 18; i++) equipment(b4, 'rack', `Server rack ${i + 1}`, [-12 + (i % 9) * 1.1 + (i < 9 ? 0 : 14), -7, 0]);
for (const [i, x] of [-19, -17].entries()) equipment(b4, 'pump', `Drainage pump ${i + 1}`, [x, -9, 0], {system: ['Storm water', 'STORMWATER']});
run(b4, 'tray', 'Technical floor cable tray', [-17, -6, 3], [17, -6, 3], 6, [0.4, 0.06], TRAY);

// foundations below the columns
GRID_Y.forEach((y, j) => GRID_X.forEach((x, i) => {
  const mark = `${AXES[j]}${i + 1}`;
  const footing = place(b4, 'footing', `Footing ${mark}`, [x, y, -0.5]);
  quantities(footing, 'Qto_FootingBaseQuantities', [['NetVolume', 'VOLUME', 1.8 * 1.8 * 0.8]]);
  for (const [k, dx] of [[1, -0.5], [2, 0.5]]) {
    const pile = place(b4, 'pile', `Pile ${mark}-${k}`, [x + dx, y, -1.3], {tail: [enumeration('BORED'), enumeration('CAST_IN_PLACE')]});
    quantities(pile, 'Qto_PileBaseQuantities', [['Length', 'LENGTH', 8], ['CrossSectionArea', 'AREA', Math.PI * 0.09]]);
  }
}));

// roof: slab, parapet, photovoltaics and plant
const roofFloor = slab(roof, 'roofSlab', 'Roof slab', [-23.95, -11.95, -0.3], [23.95, 11.95, 0], CONCRETE);
shafts(roof, roofFloor);
for (const x of [-23.6, 18.4]) slab(roof, 'roofSlab', `Stair hatch ${x < 0 ? 'west' : 'east'}`, [x, 4.2, 0.9], [x + 5.2, 11.2, 1.05], CONCRETE);
wall(roof, 'parapet', 'Parapet south', [-24.15, -12.15, -0.3], [24.15, -11.9, 0.9]);
wall(roof, 'parapet', 'Parapet north', [-24.15, 11.9, -0.3], [24.15, 12.15, 0.9]);
wall(roof, 'parapet', 'Parapet west', [-24.15, -11.9, -0.3], [-23.9, 11.9, 0.9]);
wall(roof, 'parapet', 'Parapet east', [23.9, -11.9, -0.3], [24.15, 11.9, 0.9]);
let module = 0;
for (let y = -10.4; y < 1; y += 2.2) {
  for (let x = -22; x <= 22; x += 1.3) {
    const panel = place(roof, 'pv', `PV module ${++module}`, [0, 0, 0], {items: [bar([x, y, 0.25], [x, y + 1.6, 0.75], 1.14, 0.04, PV())]});
    describe(panel, 'Pset_ManufacturerOccurrence', {SerialNumber: `PV-${String(module).padStart(5, '0')}`, AssemblyPlace: 'factory'});
    describe(panel, 'Pset_SolarDeviceString', {String: `S${Math.ceil(module / 18)}`, Inverter: `INV-${Math.ceil(module / 72)}`});
  }
}
[-11, 7].forEach((x, i) => equipment(roof, 'ahu', `Roof air handling unit ${i + 1}`, [x, 7.5, 0.1]));
run(roof, 'supplyDuct', 'Roof supply duct', [-8.6, 7.5, 1.2], [-4.8, 7.5, 1.2], 1, [0.8, 0.5], SUPPLY_AIR);
run(roof, 'extractDuct', 'Roof extract duct', [-3.6, 9.3, 0.5], [4.6, 7.5, 0.5], 1, [0.8, 0.5], EXTRACT_AIR);

// ---- workshop hall ------------------------------------------------------------------------------------------------------

const hall = building('Hall', 'Steel framed workshop', [52, 0, 0]);
const floorLevel = storey(hall, 'Ground floor', 0, 9);
slab(floorLevel, 'slab', 'Hall floor', [-18, -12, -0.3], [18, 12, 0]);
const eaves = 7;
const ridge = 8.8;
/** Height of the roof at `y`. */
const roofZ = (y) => ridge - (Math.abs(y) / 11.7) * (ridge - eaves);
for (let i = 0; i <= 6; i++) {
  const x = -17.7 + i * 5.9;
  for (const side of [-1, 1]) {
    const post = place(floorLevel, 'steelColumn', `Portal column ${i + 1}${side < 0 ? 'S' : 'N'}`, [0, 0, 0], {items: [ibeam([x, side * 11.7, 0], [x, side * 11.7, eaves], 0.3, 0.4, RED_STEEL())]});
    quantities(post, 'Qto_ColumnBaseQuantities', [['Length', 'LENGTH', eaves], ['NetWeight', 'WEIGHT', eaves * 125]]);
    const rafter = place(floorLevel, 'rafter', `Rafter ${i + 1}${side < 0 ? 'S' : 'N'}`, [0, 0, 0], {items: [ibeam([x, side * 11.7, eaves], [x, 0, ridge], 0.19, 0.45, RED_STEEL())]});
    quantities(rafter, 'Qto_BeamBaseQuantities', [['Length', 'LENGTH', Math.hypot(11.7, ridge - eaves)], ['NetWeight', 'WEIGHT', Math.hypot(11.7, ridge - eaves) * 77.6]]);
  }
}
for (let i = 0; i < 6; i++) {
  const x0 = -17.7 + i * 5.9;
  for (const side of [-1, 1]) {
    for (let k = 0; k <= 5; k++) {
      const y = side * (0.4 + k * 2.26);
      place(floorLevel, 'purlin', `Purlin ${i + 1}-${side < 0 ? 'S' : 'N'}${k + 1}`, [0, 0, 0], {items: [bar([x0, y, roofZ(y) + 0.3], [x0 + 5.9, y, roofZ(y) + 0.3], 0.1, 0.16, WOOD())]});
    }
    const panel = place(floorLevel, 'hallRoof', `Roof panel ${i + 1}${side < 0 ? 'S' : 'N'}`, [0, 0, 0], {items: [bar([x0 + 2.95, side * 12.2, roofZ(12.2) + 0.45], [x0 + 2.95, 0, ridge + 0.45], 5.9, 0.12, ALUMINIUM())]});
    quantities(panel, 'Qto_SlabBaseQuantities', [['GrossArea', 'AREA', 5.9 * Math.hypot(12.2, ridge - roofZ(12.2))]]);
  }
}
for (const i of [0, 5]) {
  for (const side of [-1, 1]) {
    const [x0, x1] = [-17.7 + i * 5.9, -17.7 + (i + 1) * 5.9];
    place(floorLevel, 'brace', `Wall bracing ${i + 1}${side < 0 ? 'S' : 'N'} a`, [0, 0, 0], {items: [tube([x0, side * 11.7, 0], [x1, side * 11.7, eaves], 0.03, STEEL())]});
    place(floorLevel, 'brace', `Wall bracing ${i + 1}${side < 0 ? 'S' : 'N'} b`, [0, 0, 0], {items: [tube([x1, side * 11.7, 0], [x0, side * 11.7, eaves], 0.03, STEEL())]});
  }
}
for (let i = 0; i < 12; i++) {
  const x = -18 + i * 3;
  for (const [side, y] of [['south', -12], ['north', 11.9]]) {
    wall(floorLevel, 'cladding', `Cladding ${side} ${i + 1}`, [x + 0.02, y, 0], [x + 2.98, y + 0.1, eaves], ALUMINIUM);
  }
}
for (let i = 0; i < 8; i++) {
  const y = -12 + i * 3;
  const top = Math.min(roofZ(y), roofZ(y + 3));
  for (const [side, x] of [['west', -18], ['east', 17.9]]) {
    const panel = wall(floorLevel, 'cladding', `Cladding ${side} ${i + 1}`, [x, y + 0.02, 0], [x + 0.1, y + 2.98, top], SPANDREL);
    if (side === 'west' && (i === 1 || i === 5)) continue;
    if (side === 'east' && i === 3) door(floorLevel, 'door', 'Hall side door', panel, [x + 0.05, y + 1, 0], 0.96, 2.1, Math.PI / 2);
  }
}
// sectional doors in the west gable, placed in front of the cladding
[-8.8, 3.2].forEach((y, i) => {
  const object = place(floorLevel, 'rollDoor', `Sectional door ${i + 1}`, [-18.08, y, 0], {angle: Math.PI / 2, tail: [4.5, 4, enumeration('GATE'), enumeration('ROLLINGUP'), null]});
  describe(object, 'Pset_ManufacturerOccurrence', {BarCode: `DR-${tag}`, AssemblyPlace: 'site'});
});
for (const y of [-10.9, 10.9]) place(floorLevel, 'craneRail', `Crane runway ${y < 0 ? 'south' : 'north'}`, [0, 0, 0], {items: [ibeam([-17.5, y, 5.6], [17.5, y, 5.6], 0.3, 0.3, STEEL())]});
equipment(floorLevel, 'crane', 'Overhead crane', [0, 0, 0], {items: [box([-4.3, -10.9, 5.75], [-3.7, 10.9, 6.25], TRAY()), box([-4.3, -2, 5.2], [-3.7, -1.2, 5.75], DARK()), tube([-4, -1.6, 2.5], [-4, -1.6, 5.2], 0.02, DARK())]});
for (let i = 0; i < 10; i++) equipment(floorLevel, 'machine', `Machine ${i + 1}`, [-12 + (i % 5) * 6, i < 5 ? -6.5 : 2.5, 0]);
for (let i = 0; i < 12; i++) place(floorLevel, 'workbench', `Workbench ${i + 1}`, [-13 + (i % 6) * 5, i < 6 ? 8.6 : -10.4, 0], {angle: i < 6 ? 0 : Math.PI});
run(floorLevel, 'extractDuct', 'Workshop extraction', [-14, -3.5, 4.4], [16, -3.5, 4.4], 6, 0.2, EXTRACT_AIR);
run(floorLevel, 'waterPipe', 'Compressed air ring', [-17, 10.5, 3.2], [17, 10.5, 3.2], 6, 0.03, COLD_WATER);
run(floorLevel, 'tray', 'Hall cable tray', [-17, -10.6, 4], [17, -10.6, 4], 6, [0.3, 0.06], TRAY);
for (let x = -14; x <= 14; x += 7) for (let y = -7; y <= 7; y += 7) place(floorLevel, 'luminaire', `High bay light ${x} ${y}`, [x, y, 6.6]);

// ---- outdoor area and utilities -------------------------------------------------------------------------------------------

slab(outdoor, 'paving', 'Forecourt', [-24, -22, -0.1], [24, -12.4, 0.03], PAVING);
slab(outdoor, 'paving', 'Path to the hall', [24.4, -16, -0.1], [34, -12.4, 0.03], PAVING);
slab(outdoor, 'paving', 'Hall yard', [24.4, -12.4, -0.1], [33.9, 12, 0.02], PAVING);
slab(outdoor, 'road', 'Access road', [-40, -32, -0.1], [84, -25, 0.02], ASPHALT);
slab(outdoor, 'road', 'Visitor car park', [34, -23.5, -0.1], [78, -13, 0.02], ASPHALT);
for (let i = 0; i < 16; i++) {
  const x = 36 + i * 2.7;
  if (i % 3 !== 1) place(outdoor, `car${(i * 3) % 4}`, `Visitor car ${i + 1}`, [x, -18.2, 0]);
}
let trees = 0;
function plant(x, y, small) {
  const n = ++trees;
  for (const [key, part] of [['trunk', 'trunk'], [small ? 'crownSmall' : 'crownLarge', 'crown']]) {
    const object = place(outdoor, key, `Tree ${n} ${part}`, [x, y, 0]);
    describe(object, 'Pset_Planting', {TreeNumber: `T-${String(n).padStart(3, '0')}`, PlantingYear: count(2023 + (n % 3))});
  }
}
for (let x = -36; x <= 80; x += 6) plant(x, -35, x % 4 === 0);
for (let y = -20; y <= 24; y += 6.5) plant(-33, y, false);
for (let x = -26; x <= 76; x += 8.5) plant(x, 20, x > 20);
for (let x = -20; x <= 20; x += 8) plant(x, -19.5, true);
for (let x = -36; x <= 80; x += 12) equipment(outdoor, 'streetLamp', `Path luminaire ${Math.round((x + 36) / 12) + 1}`, [x, -23.8, 0]);
for (let i = 0; i < 8; i++) place(outdoor, 'bench', `Bench ${i + 1}`, [-17.5 + i * 5, -16.5, 0], {angle: Math.PI});
for (let i = 0; i < 12; i++) place(outdoor, 'bikeRack', `Bicycle stand ${i + 1}`, [-30, -10 + i * 1.1, 0]);

// ---- underground ------------------------------------------------------------------------------------------------------------

const underground = building('Underground', 'Buried services and ground investigation', [0, 0, 0]);
// heights of their elements count from the ground, not from the elevation of the storey
const services = storey(underground, 'Services', -1.5, 3, 0);
const geology = storey(underground, 'Ground investigation', -30, 60, 0);

run(services, 'waterMain', 'Water main', [-40, -27, -1.6], [84, -27, -1.6], 20, 0.1, COLD_WATER);
run(services, 'sewer', 'Sewer', [-40, -29, -2.4], [84, -29, -2.4], 20, 0.2, WASTE);
run(services, 'districtPipe', 'District heating flow', [-40, -30.6, -1.4], [84, -30.6, -1.4], 20, 0.14, DISTRICT);
run(services, 'districtPipe', 'District heating return', [-40, -31.2, -1.4], [84, -31.2, -1.4], 20, 0.14, HEAT_RETURN);
run(services, 'gasMain', 'Gas main', [-40, -25.8, -1.2], [84, -25.8, -1.2], 20, 0.06, TRAY);
run(services, 'powerCable', 'Power cable', [-40, -24.6, -0.9], [84, -24.6, -0.9], 20, 0.07, SPRINKLER);
run(services, 'fibreCable', 'Fibre duct', [-40, -23.8, -0.7], [84, -23.8, -0.7], 20, 0.05, LEAVES);
run(services, 'powerCable', 'Tower power feed', [8, -24.6, -0.9], [8, -12.4, -1.2], 2, 0.07, SPRINKLER);
run(services, 'fibreCable', 'Tower fibre feed', [10, -23.8, -0.7], [10, -12.4, -1], 2, 0.05, LEAVES);
run(services, 'waterMain', 'Tower water service', [-1.8, -27, -1.2], [-1.8, -12.4, -1], 2, 0.06, COLD_WATER);
run(services, 'sewer', 'Tower drain', [-0.9, -12.4, -2.2], [-0.9, -29, -2.4], 2, 0.15, WASTE);
run(services, 'districtPipe', 'Tower heating service', [-10, -30.6, -1.4], [-10, -12.4, -1.4], 3, 0.1, DISTRICT);
run(services, 'districtPipe', 'Hall heating service', [30, -30.6, -1.4], [30, -12, -1.4], 3, 0.08, DISTRICT);
for (let x = -36; x <= 80; x += 16) equipment(services, 'manhole', `Manhole ${Math.round((x + 36) / 16) + 1}`, [x, -29, 0.02]);

run(services, 'stormPipe', 'Storm water north', [-30, 22, -1.8], [55, 22, -2.6], 14, 0.15, DARK);
for (const [x, y] of [[-24, 13], [0, 13], [24, 13], [52, 13]]) run(services, 'stormPipe', `Roof drain ${x}`, [x, y, -1], [x, 22, -2], 2, 0.1, DARK);
equipment(services, 'retention', 'Retention tank', [61, 22, -3.4]);
for (let x = -20; x <= 40; x += 20) equipment(services, 'manhole', `Storm manhole ${(x + 20) / 20 + 1}`, [x, 22, 0.02], {system: ['Storm water', 'STORMWATER']});

// service tunnel from the tower basement to the hall
wall(services, 'retaining', 'Tunnel wall south', [24.35, -7.3, -3.5], [33.9, -7, -1.1]);
wall(services, 'retaining', 'Tunnel wall north', [24.35, -4, -3.5], [33.9, -3.7, -1.1]);
slab(services, 'slab', 'Tunnel floor', [24.35, -7.3, -3.8], [33.9, -3.7, -3.5], CONCRETE);
slab(services, 'slab', 'Tunnel roof', [24.35, -7.3, -1.1], [33.9, -3.7, -0.85], CONCRETE);
run(services, 'flowPipe', 'Tunnel heating flow', [24.4, -6.8, -2.6], [33.8, -6.8, -2.6], 2, 0.09, HEAT_FLOW);
run(services, 'returnPipe', 'Tunnel heating return', [24.4, -6.8, -3], [33.8, -6.8, -3], 2, 0.09, HEAT_RETURN);
run(services, 'waterPipe', 'Tunnel water pipe', [24.4, -4.3, -2.8], [33.8, -4.3, -2.8], 2, 0.06, COLD_WATER);
run(services, 'tray', 'Tunnel cable tray', [24.4, -4.35, -1.7], [33.8, -4.35, -1.7], 2, [0.4, 0.06], TRAY);
for (const x of [26.5, 31.5]) place(services, 'luminaire', `Tunnel light ${x}`, [x, -5.5, -1.2]);

// boreholes with their soil layers
const BOREHOLES = [[-30, -16], [-30, 18], [12, 26], [44, 18], [74, -4], [42, -20]];
BOREHOLES.forEach(([x, y], n) => {
  // the layers dip differently at every borehole
  const bottoms = [0.6, 4, 11, 21, 29, 42].map((d, i) => (i ? Math.round((d + ((n * 7 + i * 3) % 5) * 0.6) * 10) / 10 : d));
  bottoms.forEach((bottom, i) => {
    const top = i ? bottoms[i - 1] : 0;
    const [soil, code, rgb, permeability, bearing] = SOILS[i];
    const layer = place(geology, `soil${i}`, `BH-${n + 1} ${soil}`, [0, 0, 0], {items: [cylinder([x, y, -bottom], 0.8, bottom - top, style(`Soil ${soil}`, rgb))]});
    describe(layer, 'Pset_SoilLayer', {Borehole: `BH-${n + 1}`, SoilType: soil, SoilClass: code, TopDepth: typed('IFCPOSITIVELENGTHMEASURE', top || 0.001), BottomDepth: typed('IFCPOSITIVELENGTHMEASURE', bottom), Permeability: permeability, AllowableBearingPressure: bearing});
    describe(layer, 'Pset_Borehole', {GroundwaterDepth: typed('IFCPOSITIVELENGTHMEASURE', 3.2 + (n % 3) * 0.4), DrillingDate: date(`2025-0${(n % 6) + 3}-12`)});
    quantities(layer, 'Qto_SoilLayerQuantities', [['Thickness', 'LENGTH', bottom - top]]);
  });
});

// geothermal probes of the heat pumps, north of the tower
let probe = 0;
for (const y of [15, 19]) {
  for (let x = -18; x <= 18; x += 7.2) {
    probe++;
    run(geology, 'probe', `Probe ${probe} flow`, [x - 0.3, y, -1.8], [x - 0.3, y, -50], 1, 0.08, COLD_WATER);
    run(geology, 'probe', `Probe ${probe} return`, [x + 0.3, y, -50], [x + 0.3, y, -1.8], 1, 0.08, HEAT_FLOW);
    run(geology, 'probe', `Probe ${probe} foot`, [x - 0.3, y, -50], [x + 0.3, y, -50], 1, 0.08, HEAT_FLOW);
  }
  run(services, 'probe', `Probe header ${y === 15 ? 'south' : 'north'}`, [-18, y, -1.8], [18, y, -1.8], 5, 0.09, COLD_WATER);
}
run(services, 'probe', 'Probe connection', [-18, 19, -1.8], [-18, 12.4, -2.4], 2, 0.09, COLD_WATER);

// ---- relations ------------------------------------------------------------------------------------------------------------

root('IFCRELAGGREGATES', null, null, site, buildings.map((b) => b.ref));
for (const b of buildings) root('IFCRELAGGREGATES', null, null, b.ref, b.storeys.map((s) => s.ref));
for (const c of containers) {
  if (c.spaces.length) root('IFCRELAGGREGATES', null, null, c.ref, c.spaces);
  if (c.elements.length) root('IFCRELCONTAINEDINSPATIALSTRUCTURE', null, null, c.elements, c.ref);
}
for (const t of types.values()) if (t.occurrences.length) root('IFCRELDEFINESBYTYPE', null, null, t.occurrences, t.ref);
for (const {definition, objects} of definitions.values()) root('IFCRELDEFINESBYPROPERTIES', null, null, objects, definition);
for (const {ref, objects} of materials.values()) if (objects.length) root('IFCRELASSOCIATESMATERIAL', null, null, objects, ref);
for (const {ref, objects} of classes.values()) root('IFCRELASSOCIATESCLASSIFICATION', null, null, objects, ref);
for (const [name, {kind, objects}] of systems) {
  const system = root('IFCDISTRIBUTIONSYSTEM', name, null, null, null, enumeration(kind));
  root('IFCRELASSIGNSTOGROUP', null, null, objects, null, system);
}
for (const [name, spaces] of zones) {
  const group = root('IFCZONE', name, null, null, null);
  root('IFCRELASSIGNSTOGROUP', null, null, spaces, null, group);
}

ifc.save(new URL('../examples/data/campus.ifc', import.meta.url), {name: 'campus.ifc', application: 'tools/make-campus-ifc.mjs'});
