import type {FlatMesh, IfcAPI} from 'web-ifc';
import Source, {type Options as SourceOptions} from './Source';
import {ResponseError} from '../net';

export type Options = SourceOptions & {
  /** URL of an `.ifc` file (IFC2x3, IFC4, IFC4x3). Either `url` or `data` is required. */
  url?: string;
  /** Content of an `.ifc` file, for example of a file dropped by the user. */
  data?: ArrayBuffer | Uint8Array;
  headers?: Record<string, string>;
  /** Extra `fetch` options. */
  fetchOptions?: RequestInit;
  /**
   * URL of `web-ifc.wasm`. Needed in the browser with a bundler; with Vite:
   * `import wasmUrl from 'web-ifc/web-ifc.wasm?url'`.
   */
  wasmUrl?: string;
  /** Segments used to approximate circles (web-ifc `CIRCLE_SEGMENTS`, default 12). */
  circleSegments?: number;
};

/** Triangles of one representation item, shared by all elements that place it. */
export type IFCGeometry = {
  id: number;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
};

export type IFCPart = {
  geometry: IFCGeometry;
  /** Column major 4x4 matrix into the model: metres, Y up, -Z is the IFC +Y axis. */
  matrix: number[];
  /** `[r, g, b, opacity]`, all 0 to 1. */
  color: number[];
};

/** A building element with geometry. */
export type IFCElement = {
  /** STEP express id, unique within the file. */
  id: number;
  /** IFC class, for example `'IfcWall'`. */
  type: string;
  name: string;
  globalId: string;
  /** Id of the building storey it belongs to, `null` for elements outside of storeys (for example on the site). */
  storey: number | null;
  parts: IFCPart[];
};

export type IFCStorey = {
  id: number;
  name: string;
  /** `Elevation` of `IfcBuildingStorey` in metres, `0` when absent. */
  elevation: number;
  /** Elements and spaces with geometry in this storey. */
  count: number;
};

export type IFCValue = string | number | boolean | null | IFCValue[];

export type IFCPropertySet = {
  name: string;
  properties: Record<string, IFCValue>;
  /** Unit symbols of the measured properties, by property name. */
  units: Record<string, string>;
  /** Defined on the type object (`IfcWallType`, …), shared by all its occurrences. */
  fromType: boolean;
  /** An `IfcElementQuantity`: lengths, areas, volumes. */
  quantities: boolean;
};

export type IFCEntity = {id: number; type: string; name: string};

/** All metadata of an element (or of any other object of the file, such as a storey). */
export type IFCProperties = IFCEntity & {
  globalId: string;
  /** Simple attributes of the object itself: `Name`, `Description`, `ObjectType`, `Tag`, `PredefinedType`, … */
  attributes: Record<string, IFCValue>;
  /** Where it is, outermost first: project, site, building, storey and possibly an assembly. */
  location: IFCEntity[];
  typeObject: IFCEntity | null;
  /** Layers of a layered material, else one entry per material. `thickness` in `lengthUnit`. */
  materials: Array<{name: string; thickness?: number}>;
  lengthUnit: string;
  /** References into classification systems (own and of the type). */
  classifications: Array<{system: string; code: string; name: string}>;
  /** Distribution systems, zones and other groups it is assigned to. */
  groups: IFCEntity[];
  /** Own property and quantity sets first, then those of the type. */
  propertySets: IFCPropertySet[];
};

/** Georeference of `IfcSite`: WGS 84 position of the model origin. */
export type IFCSite = {latitude: number; longitude: number; elevation: number | null};

type WebIFC = typeof import('web-ifc');
type Library = {ifc: WebIFC; api: IfcAPI};

const libraries = new Map<string, Promise<Library>>();

/** web-ifc is large: it is loaded on first use, once per WebAssembly URL. */
function loadLibrary(wasmUrl?: string): Promise<Library> {
  const key = wasmUrl ?? '';
  let library = libraries.get(key);
  if (!library) {
    library = (async () => {
      const ifc = await import('web-ifc');
      const api = new ifc.IfcAPI();
      // with a given URL only the single threaded build can be located
      if (wasmUrl) await api.Init(() => wasmUrl, true);
      else await api.Init();
      api.SetLogLevel(ifc.LogLevel.LOG_LEVEL_OFF);
      return {ifc, api};
    })();
    library.catch(() => libraries.delete(key));
    libraries.set(key, library);
  }
  return library;
}

/** `IfcCompoundPlaneAngleMeasure` (degrees, minutes, seconds, millionths of a second) to degrees. */
function fromCompoundAngle(angle: any): number | null {
  const parts: any[] | undefined = angle?.value ?? angle;
  if (!Array.isArray(parts) || parts.length < 3) return null;
  const [d, m, s, u = 0] = parts.map((p) => Number(p?.value ?? p));
  return d + m / 60 + (s + u / 1e6) / 3600;
}

/** Value of an attribute as returned by `GetLine`; references and empty attributes give `null`. */
function plain(v: any): IFCValue {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v !== 'object') return v;
  if (v.type === 5) return null;
  return plain(v.value);
}

const text = (v: any): string => String(plain(v) ?? '');

const PREFIXES: Record<string, [string, number]> = {MILLI: ['m', 0.001], CENTI: ['c', 0.01], DECI: ['d', 0.1], KILO: ['k', 1000]};
const UNIT_NAMES: Record<string, string> = {METRE: 'm', SQUARE_METRE: 'm²', CUBIC_METRE: 'm³', GRAM: 'g', SECOND: 's'};
const CONVERSION_UNITS: Record<string, [string, number]> = {FOOT: ['ft', 0.3048], INCH: ['in', 0.0254], 'SQUARE FOOT': ['ft²', 0.092903], 'CUBIC FOOT': ['ft³', 0.028317]};

/** Unit type of the quantity classes and of the common measure values. */
const MEASURES: Record<string, string> = {
  IFCQUANTITYLENGTH: 'LENGTHUNIT',
  IFCQUANTITYAREA: 'AREAUNIT',
  IFCQUANTITYVOLUME: 'VOLUMEUNIT',
  IFCQUANTITYWEIGHT: 'MASSUNIT',
  IFCQUANTITYTIME: 'TIMEUNIT',
  IFCLENGTHMEASURE: 'LENGTHUNIT',
  IFCPOSITIVELENGTHMEASURE: 'LENGTHUNIT',
  IFCAREAMEASURE: 'AREAUNIT',
  IFCVOLUMEMEASURE: 'VOLUMEUNIT',
};

type Relations = {
  definitions: Map<number, number[]>;
  types: Map<number, number>;
  materials: Map<number, number>;
  parents: Map<number, number>;
  classifications: Map<number, number[]>;
  groups: Map<number, number[]>;
  units: Map<string, string>;
  lengthFactor: number;
};

/**
 * A building information model in the IFC format (3D specific), parsed by [web-ifc](https://github.com/ThatOpen/engine_web-ifc).
 * The source provides the geometry of the elements for `IFCLayer` and their metadata ({@link getElementProperties}).
 */
export default class IFC extends Source {
  private url_: string | undefined;
  private data_: ArrayBuffer | Uint8Array | undefined;
  private fetchOptions_: RequestInit;
  private wasmUrl_: string | undefined;
  private circleSegments_: number;
  private library_: Library | null = null;
  private model_ = -1;
  private elements_ = new Map<number, IFCElement>();
  private offset_ = [0, 0, 0];
  private storeys_: IFCStorey[] = [];
  private relations_: Relations | null = null;
  private site_: IFCSite | null = null;
  private heading_: number | null = null;
  private error_: Error | null = null;
  private ready_: Promise<void>;
  /** Invalidates loads that are still running after `refresh` or `dispose`. */
  private generation_ = 0;

  constructor(options: Options) {
    super({...options, state: 'loading'});
    if (!options.url && !options.data) throw new Error('IFC source: `url` or `data` is required');
    this.url_ = options.url;
    this.data_ = options.data;
    this.fetchOptions_ = {...options.fetchOptions, headers: {...(options.fetchOptions?.headers as Record<string, string>), ...options.headers}};
    this.wasmUrl_ = options.wasmUrl;
    this.circleSegments_ = options.circleSegments ?? 12;
    this.ready_ = this.load_();
    this.ready_.catch(() => {});
  }

  /** Resolves when the model is parsed. */
  ready(): Promise<void> {
    return this.ready_;
  }

  getError(): Error | null {
    return this.error_;
  }

  getUrl(): string | undefined {
    return this.url_;
  }

  /** Elements and spaces (`IfcSpace`) with geometry. Openings are not among them. */
  getElements(): IFCElement[] {
    return [...this.elements_.values()];
  }

  getElement(id: number): IFCElement | null {
    return this.elements_.get(id) ?? null;
  }

  /** IFC classes of the elements with their number, sorted by name. */
  getElementTypes(): Array<{type: string; count: number}> {
    const counts = new Map<string, number>();
    for (const {type} of this.elements_.values()) counts.set(type, (counts.get(type) ?? 0) + 1);
    return [...counts].map(([type, count]) => ({type, count})).sort((a, b) => a.type.localeCompare(b.type));
  }

  /** Building storeys with elements, from the bottom up. */
  getStoreys(): IFCStorey[] {
    return this.storeys_.map((s) => ({...s}));
  }

  /**
   * Translation `[x, y, z]` (model metres, Y up) which, added to the part matrices, gives positions relative to the
   * origin of the file. The matrices are kept small for precision.
   */
  getOffset(): number[] {
    return this.offset_.slice();
  }

  /** Position of the model origin from `IfcSite`, `null` if the file is not georeferenced. */
  getSite(): IFCSite | null {
    return this.site_ && {...this.site_};
  }

  /** Direction of the model's +Y axis in radians clockwise from true north, `null` if the file does not say. */
  getHeading(): number | null {
    return this.heading_;
  }

  /** Attributes, location, type, materials, property sets and quantities of an element; `null` if unknown. */
  getElementProperties(id: number): IFCProperties | null {
    const line = this.line_(id);
    if (!line) return null;
    const relations = this.getRelations_();

    const attributes: Record<string, IFCValue> = {};
    for (const [key, value] of Object.entries(line)) {
      if (key === 'expressID' || key === 'type' || key === 'GlobalId') continue;
      const v = plain(value);
      if (v !== null && v !== '' && !(Array.isArray(v) && v.every((x) => x === null))) attributes[key] = v;
    }

    const location: IFCEntity[] = [];
    const seen = new Set([id]);
    for (let parent = relations.parents.get(id); parent !== undefined && !seen.has(parent); parent = relations.parents.get(parent)) {
      seen.add(parent);
      const entity = this.entity_(parent);
      if (entity) location.unshift(entity);
    }

    const typeId = relations.types.get(id);
    const typeLine = typeId !== undefined ? this.line_(typeId) : null;
    const propertySets = [
      ...(relations.definitions.get(id) ?? []).map((d) => this.propertySet_(d, false)),
      ...((typeLine?.HasPropertySets as any[] | null) ?? []).map((h) => this.propertySet_(h.value, true)),
    ].filter((s): s is IFCPropertySet => s !== null);

    const material = relations.materials.get(id) ?? (typeId !== undefined ? relations.materials.get(typeId) : undefined);
    return {
      ...this.entity_(id)!,
      globalId: text(line.GlobalId),
      attributes,
      location,
      typeObject: typeId !== undefined ? this.entity_(typeId) : null,
      materials: material !== undefined ? this.materials_(material) : [],
      classifications: [...(relations.classifications.get(id) ?? []), ...(typeId !== undefined ? (relations.classifications.get(typeId) ?? []) : [])].map((c) => this.classification_(c)),
      groups: (relations.groups.get(id) ?? []).map((g) => this.entity_(g)).filter((g): g is IFCEntity => g !== null),
      lengthUnit: relations.units.get('LENGTHUNIT') ?? 'm',
      propertySets,
    };
  }

  /** Reads the file again. */
  override refresh(): void {
    this.close_();
    this.setState('loading');
    this.ready_ = this.load_();
    this.ready_.catch(() => {});
  }

  protected override disposeInternal(): void {
    this.close_();
    super.disposeInternal();
  }

  // ---- loading -----------------------------------------------------------------------------------------------------------

  private close_(): void {
    this.generation_++;
    if (this.library_ && this.model_ >= 0) this.library_.api.CloseModel(this.model_);
    this.model_ = -1;
    this.elements_ = new Map();
    this.relations_ = null;
    this.site_ = null;
    this.heading_ = null;
    this.offset_ = [0, 0, 0];
    this.storeys_ = [];
  }

  private async load_(): Promise<void> {
    const generation = this.generation_;
    this.error_ = null;
    try {
      const [library, data] = await Promise.all([loadLibrary(this.wasmUrl_), this.read_()]);
      if (generation !== this.generation_) return;
      this.open_(library, data);
    } catch (err) {
      if (generation !== this.generation_) return;
      this.close_();
      this.error_ = err as Error;
      this.setState('error');
      throw err;
    }
    this.setState('ready');
  }

  private async read_(): Promise<Uint8Array> {
    if (this.data_) return this.data_ instanceof Uint8Array ? this.data_ : new Uint8Array(this.data_);
    const response = await globalThis.fetch(this.url_!, this.fetchOptions_);
    if (!response.ok) throw new ResponseError(response);
    return new Uint8Array(await response.arrayBuffer());
  }

  private open_(library: Library, data: Uint8Array): void {
    // a web server may answer a missing file with an HTML page and status 200
    if (!new TextDecoder().decode(data.subarray(0, 64)).includes('ISO-10303-21')) throw new Error('IFC source: not an IFC (STEP) file');
    const {api, ifc} = library;
    const model = api.OpenModel(data, {COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: this.circleSegments_});
    if (model < 0) throw new Error('IFC source: the file could not be opened');
    this.library_ = library;
    this.model_ = model;
    this.readElements_();
    const coordination = api.GetCoordinationMatrix(model);
    this.offset_ = [-coordination[12], -coordination[13], -coordination[14]];
    this.readStoreys_(ifc);
    this.readGeoreference_(ifc);
  }

  private readElements_(): void {
    const api = this.library_!.api;
    const model = this.model_;
    const geometries = new Map<number, IFCGeometry>();

    const geometry = (id: number): IFCGeometry => {
      let result = geometries.get(id);
      if (result) return result;
      const source = api.GetGeometry(model, id);
      // interleaved position and normal
      const vertices = api.GetVertexArray(source.GetVertexData(), source.GetVertexDataSize());
      const count = vertices.length / 6;
      const positions = new Float32Array(count * 3);
      const normals = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        positions.set(vertices.subarray(i * 6, i * 6 + 3), i * 3);
        normals.set(vertices.subarray(i * 6 + 3, i * 6 + 6), i * 3);
      }
      result = {id, positions, normals, indices: Uint32Array.from(api.GetIndexArray(source.GetIndexData(), source.GetIndexDataSize()))};
      source.delete();
      geometries.set(id, result);
      return result;
    };

    const add = (mesh: FlatMesh) => {
      const parts: IFCPart[] = [];
      for (let i = 0; i < mesh.geometries.size(); i++) {
        const placed = mesh.geometries.get(i);
        const shared = geometry(placed.geometryExpressID);
        if (!shared.indices.length) continue;
        const {x, y, z, w} = placed.color;
        parts.push({geometry: shared, matrix: [...placed.flatTransformation], color: [x, y, z, w]});
      }
      if (!parts.length) return;
      const line = api.GetLine(model, mesh.expressID);
      this.elements_.set(mesh.expressID, {
        id: mesh.expressID,
        type: api.GetNameFromTypeCode(line.type),
        name: text(line.Name),
        globalId: text(line.GlobalId),
        storey: null,
        parts,
      });
    };
    api.StreamAllMeshes(model, add);
    // rooms are not part of the default stream
    api.StreamAllMeshesWithTypes(model, [this.library_!.ifc.IFCSPACE], add);
  }

  /** Assigns every element to the storey above it in the spatial and assembly structure. */
  private readStoreys_(ifc: WebIFC): void {
    const {parents, lengthFactor} = this.getRelations_();
    const storeys = new Map<number, IFCStorey>(
      this.ids_(ifc.IFCBUILDINGSTOREY).map((id) => {
        const line = this.line_(id);
        return [id, {id, name: text(line?.Name) || `#${id}`, elevation: Number(plain(line?.Elevation) ?? 0) * lengthFactor, count: 0}];
      }),
    );
    for (const element of this.elements_.values()) {
      let id: number | undefined = element.id;
      // bounded: broken files may have cycles
      for (let depth = 0; depth < 20 && id !== undefined && !storeys.has(id); depth++) id = parents.get(id);
      const storey = id !== undefined ? storeys.get(id) : undefined;
      if (!storey) continue;
      element.storey = storey.id;
      storey.count++;
    }
    this.storeys_ = [...storeys.values()].filter((s) => s.count).sort((a, b) => a.elevation - b.elevation || a.name.localeCompare(b.name));
  }

  private readGeoreference_(ifc: WebIFC): void {
    const [siteId] = this.ids_(ifc.IFCSITE);
    const site = siteId !== undefined ? this.line_(siteId) : null;
    const latitude = fromCompoundAngle(site?.RefLatitude);
    const longitude = fromCompoundAngle(site?.RefLongitude);
    // some exporters write 0/0 when nothing is set
    if (latitude !== null && longitude !== null && (latitude || longitude)) {
      const elevation = plain(site.RefElevation);
      this.site_ = {latitude, longitude, elevation: typeof elevation === 'number' ? elevation * this.getRelations_().lengthFactor : null};
    }

    for (const id of this.ids_(ifc.IFCGEOMETRICREPRESENTATIONCONTEXT)) {
      const north = this.line_(id)?.TrueNorth;
      const ratios = north ? (plain(this.line_(north.value)?.DirectionRatios) as number[] | null) : null;
      if (ratios) {
        this.heading_ = Math.atan2(-ratios[0], ratios[1]) || 0;
        break;
      }
    }
  }

  // ---- metadata ------------------------------------------------------------------------------------------------------------

  private ids_(type: number): number[] {
    const vector = this.library_!.api.GetLineIDsWithType(this.model_, type);
    return Array.from({length: vector.size()}, (_, i) => vector.get(i));
  }

  private line_(id: number): any {
    if (!this.library_ || this.model_ < 0 || !(id > 0)) return null;
    try {
      return this.library_.api.GetLine(this.model_, id) ?? null;
    } catch {
      return null;
    }
  }

  private entity_(id: number): IFCEntity | null {
    const line = this.line_(id);
    if (!line) return null;
    return {id, type: this.library_!.api.GetNameFromTypeCode(line.type), name: text(line.Name)};
  }

  /** A classification reference with the name of the system at the end of its chain. */
  private classification_(id: number): {system: string; code: string; name: string} {
    const line = this.line_(id);
    let source = line;
    for (let depth = 0; depth < 5 && source?.ReferencedSource; depth++) source = this.line_(source.ReferencedSource.value);
    // the classification itself has no references when it is assigned directly
    return {system: text(source?.Name), code: text(line?.Identification ?? line?.ItemReference), name: text(line?.Name)};
  }

  /** The relations of the file indexed by the related object, built once. */
  private getRelations_(): Relations {
    if (this.relations_) return this.relations_;
    const ifc = this.library_!.ifc;
    const relations: Relations = {definitions: new Map(), types: new Map(), materials: new Map(), parents: new Map(), classifications: new Map(), groups: new Map(), units: new Map(), lengthFactor: 1};
    const each = (type: number, fn: (line: any) => void) => {
      for (const id of this.ids_(type)) {
        const line = this.line_(id);
        if (line) fn(line);
      }
    };
    const related = (handles: any[] | null | undefined, fn: (id: number) => void) => handles?.forEach((h) => h && fn(h.value));

    const append = (map: Map<number, number[]>, key: number, ...values: number[]) => {
      const list = map.get(key);
      if (list) list.push(...values);
      else map.set(key, values);
    };

    each(ifc.IFCRELDEFINESBYPROPERTIES, (rel) => {
      // IFC4 also allows a set of definitions
      const definitions = ([] as any[]).concat(rel.RelatingPropertyDefinition ?? []).flatMap((d) => (d.type === 5 ? [d.value] : (d.value ?? []).map((x: any) => x.value)));
      related(rel.RelatedObjects, (id) => append(relations.definitions, id, ...definitions));
    });
    each(ifc.IFCRELASSOCIATESCLASSIFICATION, (rel) => related(rel.RelatedObjects, (id) => append(relations.classifications, id, rel.RelatingClassification.value)));
    each(ifc.IFCRELASSIGNSTOGROUP, (rel) => related(rel.RelatedObjects, (id) => append(relations.groups, id, rel.RelatingGroup.value)));
    each(ifc.IFCRELDEFINESBYTYPE, (rel) => related(rel.RelatedObjects, (id) => relations.types.set(id, rel.RelatingType.value)));
    each(ifc.IFCRELASSOCIATESMATERIAL, (rel) => related(rel.RelatedObjects, (id) => relations.materials.set(id, rel.RelatingMaterial.value)));
    each(ifc.IFCRELAGGREGATES, (rel) => related(rel.RelatedObjects, (id) => relations.parents.set(id, rel.RelatingObject.value)));
    each(ifc.IFCRELCONTAINEDINSPATIALSTRUCTURE, (rel) => related(rel.RelatedElements, (id) => relations.parents.set(id, rel.RelatingStructure.value)));

    each(ifc.IFCUNITASSIGNMENT, (assignment) =>
      related(assignment.Units, (id) => {
        const unit = this.line_(id);
        const type = text(unit?.UnitType);
        if (!type) return;
        let name = text(unit.Name);
        let factor = 1;
        if (unit.ConversionFactor) {
          [name, factor] = CONVERSION_UNITS[name.toUpperCase()] ?? [name.toLowerCase(), 1];
        } else {
          const [prefix, scale] = PREFIXES[text(unit.Prefix)] ?? ['', 1];
          name = prefix + (UNIT_NAMES[name] ?? name.toLowerCase());
          factor = scale;
        }
        relations.units.set(type, name);
        if (type === 'LENGTHUNIT') relations.lengthFactor = factor;
      }),
    );
    return (this.relations_ = relations);
  }

  /** An `IfcPropertySet` or `IfcElementQuantity`; `null` for other kinds of definitions. */
  private propertySet_(id: number, fromType: boolean): IFCPropertySet | null {
    const line = this.line_(id);
    const entries: any[] | undefined = line?.HasProperties ?? line?.Quantities;
    if (!entries) return null;
    const set: IFCPropertySet = {name: text(line.Name), properties: {}, units: {}, fromType, quantities: !!line.Quantities};
    this.addProperties_(set, entries, '', 0);
    return set;
  }

  private addProperties_(set: IFCPropertySet, handles: any[], prefix: string, depth: number): void {
    const api = this.library_!.api;
    const units = this.getRelations_().units;
    for (const handle of handles) {
      const property = handle && this.line_(handle.value);
      if (!property) continue;
      const name = prefix + text(property.Name);
      const nested = property.HasProperties ?? property.HasQuantities;
      if (nested) {
        if (depth < 3) this.addProperties_(set, nested, `${name}.`, depth + 1);
        continue;
      }
      const className = api.GetNameFromTypeCode(property.type).toUpperCase();
      let value: IFCValue = null;
      let measure: string = className;
      if (className.startsWith('IFCQUANTITY')) {
        const key = Object.keys(property).find((k) => k.endsWith('Value'));
        value = key ? plain(property[key]) : null;
      } else if (property.NominalValue !== undefined) {
        value = plain(property.NominalValue);
        measure = property.NominalValue?.name ?? '';
      } else if (property.EnumerationValues !== undefined || property.ListValues !== undefined) {
        value = plain(property.EnumerationValues ?? property.ListValues);
      } else if (property.LowerBoundValue !== undefined || property.UpperBoundValue !== undefined) {
        value = [plain(property.LowerBoundValue), plain(property.UpperBoundValue)];
      }
      set.properties[name] = value;
      const unit = units.get(MEASURES[measure]);
      if (unit) set.units[name] = unit;
    }
  }

  /** Names (and layer thicknesses) behind any kind of material definition. */
  private materials_(id: number, depth = 0): Array<{name: string; thickness?: number}> {
    const line = depth < 5 ? this.line_(id) : null;
    if (!line) return [];
    const list: any[] | undefined = line.MaterialLayers ?? line.Materials ?? line.MaterialProfiles ?? line.MaterialConstituents;
    if (list) return list.flatMap((h) => (h ? this.materials_(h.value, depth + 1) : []));
    const next = line.ForLayerSet ?? line.ForProfileSet;
    if (next) return this.materials_(next.value, depth + 1);
    if (line.LayerThickness !== undefined) {
      const thickness = Number(plain(line.LayerThickness));
      const material = line.Material ? this.materials_(line.Material.value, depth + 1)[0] : undefined;
      return [{name: material?.name ?? 'Air gap', thickness}];
    }
    if (line.Material) return this.materials_(line.Material.value, depth + 1);
    return [{name: text(line.Name)}];
  }
}
