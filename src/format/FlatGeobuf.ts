// Decoding of the FlatBuffers tables of a FlatGeobuf file (https://flatgeobuf.org, specification version 3): the header
// and the features. Only the few things of FlatBuffers which reading these tables needs are implemented.

export const GEOMETRY_TYPES = ['Unknown', 'Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection'] as const;

export type FlatGeobufColumn = {
  name: string;
  /** Byte, UByte, Bool, Short, UShort, Int, UInt, Long, ULong, Float, Double, String, Json, DateTime, Binary: 0 … 14. */
  type: number;
};

export type FlatGeobufHeader = {
  name: string | null;
  title: string | null;
  description: string | null;
  /** Bounding box of all features in the CRS of the file. */
  envelope: [number, number, number, number] | null;
  /** Index into `GEOMETRY_TYPES`; 0: every feature has its own. */
  geometryType: number;
  columns: FlatGeobufColumn[];
  /** 0: unknown (only possible without an index). */
  featuresCount: number;
  /** Children per node of the spatial index; 0: there is no index. */
  indexNodeSize: number;
  crs: {org: string | null; code: number; codeString: string | null; wkt: string | null} | null;
};

const textDecoder = new TextDecoder();

/** A FlatBuffers table: the fields are found through its vtable, absent ones have their default value. */
class Table {
  constructor(
    private view_: DataView,
    private position_: number,
  ) {}

  /** The root table of a buffer which begins with the offset of that table. */
  static root(bytes: Uint8Array): Table {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return new Table(view, view.getUint32(0, true));
  }

  /** Position of a field, 0 if it is absent. */
  private field_(id: number): number {
    const vtable = this.position_ - this.view_.getInt32(this.position_, true);
    const entry = 4 + 2 * id;
    if (entry >= this.view_.getUint16(vtable, true)) return 0;
    const offset = this.view_.getUint16(vtable + entry, true);
    return offset ? this.position_ + offset : 0;
  }

  /** Where the offset stored at `position` points to. */
  private follow_(position: number): number {
    return position + this.view_.getUint32(position, true);
  }

  uint8(id: number): number {
    const position = this.field_(id);
    return position ? this.view_.getUint8(position) : 0;
  }

  uint16(id: number, fallback = 0): number {
    const position = this.field_(id);
    return position ? this.view_.getUint16(position, true) : fallback;
  }

  int32(id: number): number {
    const position = this.field_(id);
    return position ? this.view_.getInt32(position, true) : 0;
  }

  uint64(id: number): number {
    const position = this.field_(id);
    return position ? Number(this.view_.getBigUint64(position, true)) : 0;
  }

  table(id: number): Table | null {
    const position = this.field_(id);
    return position ? new Table(this.view_, this.follow_(position)) : null;
  }

  /** Start and length of a vector, `null` if absent. */
  private vector_(id: number): {start: number; length: number} | null {
    const position = this.field_(id);
    if (!position) return null;
    const vector = this.follow_(position);
    return {start: vector + 4, length: this.view_.getUint32(vector, true)};
  }

  bytes(id: number): Uint8Array | null {
    const vector = this.vector_(id);
    return vector && new Uint8Array(this.view_.buffer, this.view_.byteOffset + vector.start, vector.length);
  }

  string(id: number): string | null {
    const bytes = this.bytes(id);
    return bytes && textDecoder.decode(bytes);
  }

  uint32s(id: number): number[] | null {
    const vector = this.vector_(id);
    return vector && Array.from({length: vector.length}, (_, i) => this.view_.getUint32(vector.start + 4 * i, true));
  }

  float64s(id: number): number[] | null {
    const vector = this.vector_(id);
    // not a Float64Array over the buffer: the values need not be aligned within the bytes of a request
    return vector && Array.from({length: vector.length}, (_, i) => this.view_.getFloat64(vector.start + 8 * i, true));
  }

  tables(id: number): Table[] {
    const vector = this.vector_(id);
    if (!vector) return [];
    return Array.from({length: vector.length}, (_, i) => new Table(this.view_, this.follow_(vector.start + 4 * i)));
  }
}

function readColumns(tables: Table[]): FlatGeobufColumn[] {
  return tables.map((column) => ({name: column.string(0) ?? '', type: column.uint8(1)}));
}

/** The header, out of the bytes after its size prefix. */
export function readHeader(bytes: Uint8Array): FlatGeobufHeader {
  const header = Table.root(bytes);
  const envelope = header.float64s(1);
  const crs = header.table(10);
  return {
    name: header.string(0),
    envelope: envelope && envelope.length >= 4 ? (envelope.slice(0, 4) as [number, number, number, number]) : null,
    geometryType: header.uint8(2),
    columns: readColumns(header.tables(7)),
    featuresCount: header.uint64(8),
    indexNodeSize: header.uint16(9, 16),
    crs: crs && {org: crs.string(0), code: crs.int32(1), codeString: crs.string(5), wkt: crs.string(4)},
    title: header.string(11),
    description: header.string(12),
  };
}

/** The GeoJSON geometry of a geometry table, `null` for the types without a GeoJSON equivalent (curves, surfaces). */
function readGeometry(geometry: Table, type: number): any {
  const name = GEOMETRY_TYPES[type || geometry.uint8(6)];
  if (!name || name === 'Unknown') return null;
  if (name === 'GeometryCollection') {
    const geometries = geometry.tables(7).map((part) => readGeometry(part, 0));
    return {type: name, geometries: geometries.filter(Boolean)};
  }
  if (name === 'MultiPolygon') return {type: name, coordinates: geometry.tables(7).map((part) => readGeometry(part, 3).coordinates)};

  const xy = geometry.float64s(1) ?? [];
  const z = geometry.float64s(2);
  const m = geometry.float64s(3);
  const positions: number[][] = [];
  for (let i = 0; i < xy.length / 2; i++) {
    const position = [xy[2 * i], xy[2 * i + 1]];
    if (z) position.push(z[i]);
    if (m) {
      if (!z) position.push(0);
      position.push(m[i]);
    }
    positions.push(position);
  }
  if (name === 'Point') return positions.length ? {type: name, coordinates: positions[0]} : null;
  if (name === 'LineString' || name === 'MultiPoint') return {type: name, coordinates: positions};
  // rings or lines: `ends` counts positions, and is left out for a single one
  const ends = geometry.uint32s(0) ?? [positions.length];
  return {type: name, coordinates: ends.map((end, i) => positions.slice(i ? ends[i - 1] : 0, end))};
}

/** Attribute values: for each the number of its column, followed by the value. */
function readProperties(bytes: Uint8Array, columns: FlatGeobufColumn[]): Record<string, any> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const properties: Record<string, any> = {};
  let offset = 0;
  const number = (size: number, read: () => number | bigint): number => {
    const value = Number(read());
    offset += size;
    return value;
  };
  const chunk = (): Uint8Array => {
    const length = view.getUint32(offset, true);
    const value = bytes.subarray(offset + 4, offset + 4 + length);
    offset += 4 + length;
    return value;
  };
  while (offset < bytes.length) {
    const column = columns[view.getUint16(offset, true)];
    offset += 2;
    if (!column) throw new Error('FlatGeobuf: attribute of an unknown column');
    let value: any;
    switch (column.type) {
      case 0: value = number(1, () => view.getInt8(offset)); break;
      case 1: value = number(1, () => view.getUint8(offset)); break;
      case 2: value = number(1, () => view.getUint8(offset)) !== 0; break;
      case 3: value = number(2, () => view.getInt16(offset, true)); break;
      case 4: value = number(2, () => view.getUint16(offset, true)); break;
      case 5: value = number(4, () => view.getInt32(offset, true)); break;
      case 6: value = number(4, () => view.getUint32(offset, true)); break;
      // 64 bit integers as numbers (or strings beyond 2^53), so that the features can be written as JSON
      case 7:
      case 8: {
        const big = column.type === 7 ? view.getBigInt64(offset, true) : view.getBigUint64(offset, true);
        value = Number.isSafeInteger(Number(big)) ? Number(big) : String(big);
        offset += 8;
        break;
      }
      case 9: value = number(4, () => view.getFloat32(offset, true)); break;
      case 10: value = number(8, () => view.getFloat64(offset, true)); break;
      case 11:
      case 13: value = textDecoder.decode(chunk()); break;
      case 12: value = JSON.parse(textDecoder.decode(chunk())); break;
      // a copy: a view would keep all bytes of the request alive
      case 14: value = chunk().slice(); break;
      default: throw new Error(`FlatGeobuf: unknown column type ${column.type}`);
    }
    properties[column.name] = value;
  }
  return properties;
}

/** A feature, out of the bytes after its size prefix. */
export function readFeature(bytes: Uint8Array, header: FlatGeobufHeader): {geometry: any; properties: Record<string, any>} {
  const feature = Table.root(bytes);
  const geometry = feature.table(0);
  const properties = feature.bytes(1);
  // a file whose features differ in their attributes has the columns in each of them
  const columns = header.columns.length ? header.columns : readColumns(feature.tables(2));
  return {
    geometry: geometry && readGeometry(geometry, header.geometryType),
    properties: properties ? readProperties(properties, columns) : {},
  };
}
