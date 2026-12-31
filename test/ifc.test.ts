import {readFileSync} from 'node:fs';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import * as THREE from 'three';
import OlMap from '../src/Map';
import View from '../src/View';
import SelectElement from '../src/interaction/SelectElement';
import IFCLayer from '../src/layer/IFC';
import {fromLonLat} from '../src/proj';
import IFC, {type IFCElement} from '../src/source/IFC';

const data = readFileSync(new URL('../examples/data/sample-house.ifc', import.meta.url));
const source = new IFC({data: new Uint8Array(data)});

beforeAll(() => source.ready());
afterAll(() => source.dispose());

const byName = (name: string): IFCElement => source.getElements().find((e) => e.name === name)!;

/** A map looking straight down at the site of the sample house. */
function setup(options: ConstructorParameters<typeof IFCLayer>[0] = {}) {
  const view = new View({center: fromLonLat([7.106, 47.0045]), zoom: 21, projection: 'EPSG:3857'});
  view.setViewportSize([800, 600]);
  view.setVerticalScale(1.47);
  const map = new OlMap({controls: [], interactions: [], view});
  const layer = new IFCLayer({source, ...options});
  map.addLayer(layer);
  return {map, layer};
}

/** The viewport pixel above a point of the model (metres east, up, south of its origin), looking straight down. */
function pixelOf(map: OlMap, layer: IFCLayer, east: number, height: number, south: number): number[] {
  layer.getObject().updateMatrixWorld(true);
  // the turning group of ModelLayer: metres from the origin of the file
  const world = new THREE.Vector3(east, height, south).applyMatrix4(layer.getObject().children[0].matrixWorld);
  return map.getView().getPixelForPosition(map.fromScene(world))!;
}

describe('IFC source', () => {
  it('reads the elements without openings', () => {
    expect(source.getState()).toBe('ready');
    expect(Object.fromEntries(source.getElementTypes().map((t) => [t.type, t.count]))).toEqual({
      IfcColumn: 2,
      IfcDoor: 1,
      IfcFurniture: 1,
      IfcSlab: 6,
      IfcStair: 1,
      IfcWall: 10,
      IfcWindow: 15,
    });
    // frame and glass of a window have their own colours, the glass is translucent
    expect(byName('Window south 1').parts.some((p) => p.color[3] < 1)).toBe(true);
  });

  it('reads the georeference', () => {
    const site = source.getSite()!;
    expect(site.latitude).toBeCloseTo(47.0045, 6);
    expect(site.longitude).toBeCloseTo(7.106, 6);
    expect((source.getHeading()! * 180) / Math.PI).toBeCloseTo(20, 3);
  });

  it('collects the metadata of an element', () => {
    const properties = source.getElementProperties(byName('GF wall south').id)!;
    expect(properties).toMatchObject({type: 'IfcWall', name: 'GF wall south', typeObject: {type: 'IfcWallType', name: 'Exterior wall 300'}});
    expect(properties.globalId).toHaveLength(22);
    expect(properties.attributes.Tag).toBeTruthy();
    expect(properties.location.map((l) => l.name)).toEqual(['Sample house', 'Grosses Moos', 'House A', 'Ground floor']);
    expect(properties.materials.map((m) => m.name)).toEqual(['Lime plaster', 'Mineral wool', 'Brick', 'Lime plaster']);
    expect(properties.materials[2].thickness).toBeCloseTo(0.15);

    const sets = Object.fromEntries(properties.propertySets.map((s) => [s.name, s]));
    expect(sets.Pset_WallCommon.properties).toMatchObject({IsExternal: true, LoadBearing: true, FireRating: 'REI 60', ThermalTransmittance: 0.21});
    expect(sets.Qto_WallBaseQuantities).toMatchObject({quantities: true, fromType: false});
    expect(sets.Qto_WallBaseQuantities.properties.Length).toBeCloseTo(12);
    expect(sets.Qto_WallBaseQuantities.units).toMatchObject({Length: 'm', GrossSideArea: 'm²', GrossVolume: 'm³'});
    expect(sets.Pset_EnvironmentalImpactIndicators).toMatchObject({fromType: true, properties: {ExpectedServiceLife: 60}});
  });

  it('locates parts of an assembly and decodes special characters', () => {
    const slope = source.getElementProperties(byName('Roof slope south').id)!;
    expect(slope.location.at(-1)).toMatchObject({type: 'IfcRoof', name: 'Gable roof'});
    const table = source.getElementProperties(byName('Dining table').id)!;
    expect(table.propertySets[0].properties.Manufacturer).toBe('Schreinerei Müller');
    expect(source.getElementProperties(999999)).toBeNull();
  });

  it('reports files that are not IFC', async () => {
    const broken = new IFC({data: new TextEncoder().encode('<!doctype html><title>404</title>')});
    await expect(broken.ready()).rejects.toThrow('not an IFC');
    expect(broken.getState()).toBe('error');
  });
});

describe('IFCLayer', () => {
  it('places the model from IfcSite', () => {
    const {layer} = setup();
    const [x, y] = fromLonLat([7.106, 47.0045]);
    expect(layer.getPosition()[0]).toBeCloseTo(x, 1);
    expect(layer.getPosition()[1]).toBeCloseTo(y, 1);
    expect(layer.getHeading()).toBeCloseTo((20 * Math.PI) / 180, 5);
    const extent = layer.getBoundingExtent()!;
    // about 16 m wide in Web Mercator units at this latitude
    expect(extent[2] - extent[0]).toBeGreaterThan(18);
    expect(extent[2] - extent[0]).toBeLessThan(30);
  });

  it('prefers position and heading of the options', () => {
    const {layer} = setup({position: [100, 200, 30], heading: 0});
    expect(layer.getPosition()).toEqual([100, 200, 30]);
    expect(layer.getHeading()).toBe(0);
  });

  it('picks elements and skips hidden classes', () => {
    const {map, layer} = setup();
    const pixel = pixelOf(map, layer, -3, 7, -2);
    expect(layer.getElementAtPixel(pixel)!.element.name).toBe('Roof slope north');
    layer.setTypeVisible('IfcSlab', false);
    expect(layer.getElementAtPixel(pixel)).toBeNull();
    const table = pixelOf(map, layer, -2.2, 0.75, 0.3);
    expect(layer.getElementAtPixel(table)!.element.name).toBe('Dining table');
  });

  it('highlights the selected element and removes the highlight', () => {
    const {layer} = setup();
    const wall = byName('GF wall south');
    layer.setSelected(wall.id);
    expect(layer.getSelected()).toBe(wall.id);
    expect(layer.getObject().getObjectByName('selection')).toBeDefined();
    layer.setTypeVisible('IfcWall', false);
    expect(layer.getSelected()).toBeNull();
    expect(layer.getObject().getObjectByName('selection')).toBeUndefined();
    layer.setSelected(wall.id);
    expect(layer.getSelected()).toBeNull();
  });

  it('merges the parts by class, storey and colour and hides storeys', () => {
    const {layer} = setup();
    const meshes: THREE.Mesh[] = [];
    layer.getObject().traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    expect(meshes.length).toBeLessThan(30);
    // no triangle gets lost
    const parts = source.getElements().flatMap((e) => e.parts);
    expect(meshes.reduce((n, m) => n + m.geometry.index!.count, 0)).toBe(parts.reduce((n, p) => n + p.geometry.indices.length, 0));

    const upper = source.getStoreys().find((s) => s.name === 'Upper floor')!;
    const wall = byName('UF wall south');
    layer.setStoreyVisible(upper.id, false);
    expect(layer.isElementVisible(wall.id)).toBe(false);
    expect(layer.isElementVisible(byName('GF wall south').id)).toBe(true);
    expect(meshes.filter((m) => m.userData.ifcStorey === upper.id).every((m) => !m.visible && !m.userData.excavate)).toBe(true);
  });

  it('keeps elements rejected by excavateFilter in the ground', () => {
    const {layer} = setup({excavate: 'pit', excavateFilter: (element) => element.type !== 'IfcWall'});
    const excavate = (name: string) => (layer.getObject().getObjectByName(name) as THREE.Mesh).userData.excavate;
    expect(excavate('IfcSlab')).toBe(true);
    expect(excavate('IfcWall')).toBe(false);
  });

  it('hides single elements and brings them back', () => {
    const {map, layer} = setup({excavate: 'pit'});
    const triangles = () => {
      let n = 0;
      layer.getObject().traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.visible && mesh.name !== 'selection') n += mesh.geometry.index!.count / 3;
      });
      return n;
    };
    const count = (e: IFCElement) => e.parts.reduce((n, p) => n + p.geometry.indices.length / 3, 0);
    const all = triangles();
    const roof = byName('Roof slope north');
    const table = byName('Dining table');
    const pixel = pixelOf(map, layer, -3, 7, -2);

    layer.setSelected(roof.id);
    layer.setElementsVisible([roof.id, table.id], false);
    expect(layer.getHiddenElements()).toEqual([roof.id, table.id]);
    expect(layer.getSelected()).toBeNull();
    expect(triangles()).toBe(all - count(roof) - count(table));
    expect(layer.getElementAtPixel(pixel)?.element.id).not.toBe(roof.id);
    // the only table: its meshes are empty and stay hidden
    expect((layer.getObject().getObjectByName('IfcFurniture') as THREE.Mesh).visible).toBe(false);
    layer.setTypeVisible('IfcFurniture', true);
    expect(triangles()).toBe(all - count(roof) - count(table));

    layer.setElementsVisible(layer.getHiddenElements(), true);
    expect(triangles()).toBe(all);
    expect(layer.getElementAtPixel(pixel)!.element.id).toBe(roof.id);
  });

  it('selects several elements with clicks', () => {
    const {map, layer} = setup();
    const select = new SelectElement({multiple: true});
    const click = (pixel: number[], type = 'click') => select.handleEvent({type, map, pixel} as any);
    const roof = pixelOf(map, layer, -3, 7, -2);
    click(roof);
    layer.setTypeVisible('IfcSlab', false);
    expect(select.getSelection()).toEqual([]);
    const table = pixelOf(map, layer, -2.2, 0.75, 0.3);
    click(table);
    layer.setTypeVisible('IfcSlab', true);
    click(roof);
    expect(select.getSelection().map((s) => s.element.name)).toEqual(['Dining table', 'Roof slope north']);
    expect(layer.getSelection()).toHaveLength(2);
    // beside all elements nothing changes, a second click removes, a double click does not reach the map
    click([0, 0]);
    expect(select.getSelection()).toHaveLength(2);
    click(roof);
    expect(select.getSelected()!.element.name).toBe('Dining table');
    expect(click(roof, 'dblclick')).toBe(false);
    select.clear();
    expect(layer.getSelection()).toEqual([]);
  });

  it('applies the layer opacity', () => {
    const {layer} = setup();
    layer.setOpacity(0.5);
    const mesh = layer.getObject().getObjectByName('IfcWall') as THREE.Mesh;
    expect(mesh.material).toMatchObject({opacity: 0.5, transparent: true});
  });
});

describe('campus model', () => {
  const campus = new IFC({data: new Uint8Array(readFileSync(new URL('../examples/data/campus.ifc', import.meta.url)))});
  beforeAll(() => campus.ready(), 60_000);
  afterAll(() => campus.dispose());

  const find = (name: string) => campus.getElements().find((e) => e.name === name)!;

  it('has thousands of elements in the storeys of two buildings', () => {
    expect(campus.getElements().length).toBeGreaterThan(7000);
    expect(campus.getElementTypes().length).toBeGreaterThan(30);
    const storeys = campus.getStoreys();
    expect(storeys.map((s) => s.name)).toContain('Hall · Ground floor');
    expect(storeys.filter((s) => s.elevation < 0).map((s) => [s.name, s.elevation])).toEqual([
      ['Underground · Ground investigation', -30],
      ['Tower · Basement 4', -14.1],
      ['Tower · Basement 3', -9.9],
      ['Tower · Basement 2', -6.7],
      ['Tower · Basement 1', -3.5],
      ['Underground · Services', -1.5],
    ]);
    // only the outdoor area has no storey
    expect(campus.getElements().filter((e) => e.storey === null).map((e) => e.type)).toContain('IfcGeographicElement');
  });

  it('knows rooms, systems, zones and classifications', () => {
    const room = campus.getElementProperties(find('1.02').id)!;
    expect(room.type).toBe('IfcSpace');
    expect(room.attributes.LongName).toBe('Office');
    expect(room.groups).toMatchObject([{type: 'IfcZone', name: 'Tenant area Level 1'}]);
    expect(room.classifications).toEqual([{system: 'Campus asset classes', code: 'SPA.ROM', name: 'Room'}]);
    expect(room.propertySets.find((s) => s.name === 'Qto_SpaceBaseQuantities')!.units.NetFloorArea).toBe('m²');

    const sprinkler = campus.getElementProperties(find('Sprinkler 1-1').id)!;
    expect(sprinkler.groups).toMatchObject([{type: 'IfcDistributionSystem', name: 'Sprinkler'}]);
    // classification and material come from the type
    expect(sprinkler.classifications[0].code).toBe('SRV.FIR');
    expect(sprinkler.materials).toEqual([{name: 'Brass'}]);
    expect(sprinkler.propertySets.map((s) => s.name)).toEqual(expect.arrayContaining(['Pset_Warranty', 'Pset_FireSuppressionTerminalTypeSprinkler']));
  });

  it('has parking, plant and buried data below the ground', () => {
    const storeyOf = (name: string) => campus.getStoreys().find((s) => s.id === find(name).storey)!.name;
    expect(storeyOf('B1-P01')).toBe('Tower · Basement 1');
    expect(storeyOf('B3-P01')).toBe('Tower · Basement 3');
    const buried = new Set(campus.getStoreys().filter((s) => s.name.startsWith('Underground · ')).map((s) => s.id));
    const soil = campus.getElements().filter((e) => buried.has(e.storey!) && e.type === 'IfcGeographicElement');
    expect(soil.length).toBeGreaterThan(20);
    expect(campus.getElementProperties(soil[0].id)!.propertySets.map((s) => s.name)).toContain('Pset_SoilLayer');
  });

  it('places the parts of a curtain wall in its storey', () => {
    const panel = campus.getElementProperties(find('Glass panel south 3').id)!;
    expect(panel.location.map((l) => l.type)).toEqual(['IfcProject', 'IfcSite', 'IfcBuilding', 'IfcBuildingStorey', 'IfcCurtainWall']);
    expect(find('Glass panel south 3').storey).not.toBeNull();
  });
});
