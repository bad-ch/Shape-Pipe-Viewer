import {asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, type AsyncBuffer, type Compressors, type FileMetaData, type RowGroup} from 'hyparquet';
import PartialVectorSource, {distanceToExtent, type Chunk, type PartialVectorOptions, type Row} from './PartialVector';
import {geoArrowToGeoJSON, isGeoArrowEncoding, type GeoArrowEncoding} from '../format/GeoArrow';
import {getCenter, intersects, type Extent} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';

export type Options = PartialVectorOptions & {
  /** A GeoParquet file on a server which answers HTTP range requests (and allows CORS). */
  url?: string;
  /** Instead of `url`: the file itself, e.g. an `ArrayBuffer` or `asyncBufferFromBlob(file)` of hyparquet. */
  file?: AsyncBuffer;
  /** Columns loaded as feature properties (default: all but the bounding box column). Fewer columns, fewer bytes. */
  columns?: string[];
  /** Column used as feature id (default: the row number in the file). */
  idColumn?: string;
  /** CRS of the coordinates, overrides the one in the file. It has to be registered (see `registerProj4`). */
  dataProjection?: ProjectionLike;
  /**
   * Max number of row groups requested per load (default 16), the ones nearest to the centre of the extent first.
   * It keeps a zoomed out view from downloading the whole file.
   */
  maxRowGroups?: number;
  /** Decompressors by codec name. Default: Snappy, and those of `hyparquet-compressors` for files which need them. */
  compressors?: Compressors;
};

export type GeoParquetRowGroup = {
  rowStart: number;
  /** Exclusive. */
  rowEnd: number;
  /** Bounding box in the CRS of the file; `null` if the file does not tell (such a group is always loaded). */
  extent: Extent | null;
};

export type GeoParquetMetadata = {
  rowCount: number;
  rowGroups: GeoParquetRowGroup[];
  geometryColumn: string;
  dataProjection: Projection;
  /** Bounding box of all data in the CRS of the file, if known. */
  extent: Extent | null;
  /** The footer of the file as read by hyparquet. */
  parquet: FileMetaData;
};

type Opened = GeoParquetMetadata & {
  file: AsyncBuffer;
  columns: string[];
  compressors: Compressors | undefined;
  /** `null`: WKB, which hyparquet decodes itself. */
  encoding: GeoArrowEncoding | null;
};

/** Bytes of the first request for the footer (hyparquet: 512 KiB); a larger footer takes a second one. */
const FOOTER_FETCH = 1 << 20;

/** Paths of the columns with the bounding box of each row, in the order xmin, ymin, xmax, ymax. */
type Covering = [string, string, string, string];

const BBOX_KEYS = ['xmin', 'ymin', 'xmax', 'ymax'] as const;

/**
 * `spv/source/GeoParquet` – features of a GeoParquet file, read partially: the footer once, then only the row groups
 * whose bounding box meets the requested extent. That works well for files which are spatially sorted, have row groups
 * of some thousand rows and a bounding box column (GeoParquet 1.1 `covering`), geospatial statistics or GeoArrow
 * geometries. The geometries are WKB or have a GeoArrow encoding (`point` … `multipolygon`). A row group is loaded as
 * a whole and unloaded as a whole when the features exceed `memoryLimit`. The features of each row group are shown as
 * soon as it has arrived (`progressive`); `getMetadata()` reads the footer ahead of the first load.
 */
export default class GeoParquet extends PartialVectorSource<Opened> {
  protected readonly label_ = 'GeoParquet';
  private fileUrl_: string | undefined;
  private file_: AsyncBuffer | undefined;
  private columns_: string[] | undefined;
  private idColumn_: string | undefined;
  private dataProjection_: ProjectionLike;
  private maxRowGroups_: number;
  private compressors_: Compressors | undefined;
  private requestHeaders_: Record<string, string> | undefined;

  constructor(options: Options) {
    super(options);
    if (!options.url && !options.file) throw new Error('GeoParquet needs a `url` or a `file`');
    this.fileUrl_ = options.url;
    this.file_ = options.file;
    this.columns_ = options.columns;
    this.idColumn_ = options.idColumn;
    this.dataProjection_ = options.dataProjection;
    this.maxRowGroups_ = options.maxRowGroups ?? 16;
    this.compressors_ = options.compressors;
    this.requestHeaders_ = options.headers;
  }

  override getUrl(): string | undefined {
    return this.fileUrl_;
  }

  /** Row groups, CRS and schema of the file (the footer is requested once). */
  getMetadata(): Promise<GeoParquetMetadata> {
    return this.open_();
  }

  protected async read_(): Promise<Opened> {
    const file = this.file_ ?? (await asyncBufferFromUrl({url: this.fileUrl_!, requestInit: {headers: this.requestHeaders_}}));
    // the footer of a file with hundreds of row groups is about 1 MiB: fetch it in one request instead of two
    const parquet = await parquetMetadataAsync(file, {initialFetchSize: FOOTER_FETCH});
    const json = parquet.key_value_metadata?.find((entry) => entry.key === 'geo')?.value;
    const geo = json ? JSON.parse(json) : undefined;

    const names = topLevelColumns(parquet);
    const geometryColumn: string =
      geo?.primary_column ?? parquet.schema.find((e) => e.logical_type?.type === 'GEOMETRY' || e.logical_type?.type === 'GEOGRAPHY')?.name ?? 'geometry';
    if (!names.includes(geometryColumn)) throw new Error(`GeoParquet: no geometry column "${geometryColumn}" in the file`);
    const column = geo?.columns?.[geometryColumn];
    const encodingName: string = column?.encoding ?? 'WKB';
    const encoding = isGeoArrowEncoding(encodingName) ? encodingName : null;
    if (!encoding && encodingName !== 'WKB') throw new Error(`GeoParquet: unsupported geometry encoding "${encodingName}" (only WKB and GeoArrow)`);

    const covering = findCovering(parquet, column);
    let rowStart = 0;
    const rowGroups = parquet.row_groups.map((group) => {
      const rowEnd = rowStart + Number(group.num_rows);
      const result = {rowStart, rowEnd, extent: groupExtent(group, covering, geometryColumn)};
      rowStart = rowEnd;
      return result;
    });

    // the bounding box columns only serve to find the row groups, they are no attributes of the features
    const boxColumns = new Set(covering?.map((path) => path.split('.')[0]));
    const columns = this.columns_ ?? names.filter((name) => !boxColumns.has(name));
    const wanted = [...new Set([...columns, geometryColumn, ...(this.idColumn_ ? [this.idColumn_] : [])])];

    return {
      file,
      parquet,
      rowCount: Number(parquet.num_rows),
      rowGroups,
      geometryColumn,
      dataProjection: this.findProjection_(column),
      extent: column?.bbox ? toExtent2D(column.bbox) : null,
      columns: wanted,
      encoding,
      compressors: this.compressors_ ?? (await compressorsFor(parquet)),
    };
  }

  /** The CRS of the file: PROJJSON with an id; without one the coordinates are longitude / latitude (OGC:CRS84). */
  private findProjection_(column: any): Projection {
    let code: ProjectionLike = this.dataProjection_;
    if (!code) {
      const id = column?.crs?.id ?? column?.crs?.ids?.[0];
      if (column?.crs && !id) throw new Error('GeoParquet: the CRS of the file has no id, set `dataProjection`');
      code = !id || id.code === 'CRS84' ? 'EPSG:4326' : `${id.authority}:${id.code}`;
    }
    const projection = getProjection(code);
    if (!projection) throw new Error(`GeoParquet: unknown projection ${String(code)}, register it with proj4`);
    return projection;
  }

  protected async findChunks_(opened: Opened, needed: Extent | null, isLoaded: (index: number) => boolean): Promise<{chunks: Chunk[]; truncated: boolean}> {
    const center = needed ? getCenter(needed) : null;
    const found: Array<Chunk & {distance: number}> = [];
    opened.rowGroups.forEach(({extent}, index) => {
      if (needed && extent && !intersects(extent, needed)) return;
      found.push({index, extent, distance: center && extent ? distanceToExtent(center, extent) : -1});
    });
    found.sort((a, b) => a.distance - b.distance);
    let requested = 0;
    const chunks = found.filter(({index, distance}) => {
      // loaded groups cost nothing, and those without a bounding box are needed in any case
      if (distance < 0 || isLoaded(index)) return true;
      return requested++ < this.maxRowGroups_;
    });
    return {chunks, truncated: chunks.length < found.length};
  }

  protected readChunks_(opened: Opened, indices: number[]): Promise<Row[]>[] {
    return indices.map(async (index) => {
      const {rowStart, rowEnd} = opened.rowGroups[index];
      const rows: Record<string, any>[] = await parquetReadObjects({
        file: opened.file,
        metadata: opened.parquet,
        columns: opened.columns,
        rowStart,
        rowEnd,
        compressors: opened.compressors,
      });
      return rows.map((row, i) => {
        const {[opened.geometryColumn]: value, ...properties} = row;
        for (const key in properties) properties[key] = plainValue(properties[key]);
        const geometry = value && opened.encoding ? geoArrowToGeoJSON(value, opened.encoding) : value;
        return {id: this.idColumn_ ? properties[this.idColumn_] : rowStart + i, geometry, properties};
      });
    });
  }
}

/** Names of the columns as hyparquet selects them (the children of the schema root). */
function topLevelColumns(parquet: FileMetaData): string[] {
  const names: string[] = [];
  const skip = (index: number): number => {
    let next = index + 1;
    for (let i = 0; i < (parquet.schema[index].num_children ?? 0); i++) next = skip(next);
    return next;
  };
  for (let i = 1; i < parquet.schema.length; i = skip(i)) names.push(parquet.schema[i].name);
  return names;
}

/** The bounding box columns: declared by `covering` (GeoParquet 1.1), else the customary `bbox` struct. */
function findCovering(parquet: FileMetaData, column: any): Covering | null {
  const paths = new Set(parquet.row_groups[0]?.columns.map((c) => c.meta_data?.path_in_schema.join('.')));
  const declared = column?.covering?.bbox;
  const covering = BBOX_KEYS.map((key) => (declared ? declared[key]?.join('.') : `bbox.${key}`)) as Covering;
  return covering.every((path) => paths.has(path)) ? covering : null;
}

/**
 * Bounding box of a row group out of the statistics of its bounding box columns or of its geometry column: geospatial
 * statistics (WKB) or those of the x and y columns (GeoArrow).
 */
function groupExtent(group: RowGroup, covering: Covering | null, geometryColumn: string): Extent | null {
  const meta = (path: string) => group.columns.find((c) => c.meta_data?.path_in_schema.join('.') === path)?.meta_data;
  if (covering) {
    const values = covering.map((path, i) => {
      const statistics = meta(path)?.statistics;
      const value = i < 2 ? statistics?.min_value : statistics?.max_value;
      return value === undefined ? NaN : Number(value);
    });
    if (values.every(Number.isFinite)) return values;
  }
  const box = meta(geometryColumn)?.geospatial_statistics?.bbox;
  if (box) return [box.xmin, box.ymin, box.xmax, box.ymax];
  const values = BBOX_KEYS.map((key) => {
    // e.g. `geometry.x` of points, `geometry.list.element.list.element.x` of polygons
    const coordinate = group.columns.find((c) => {
      const path = c.meta_data?.path_in_schema;
      return path && path.length > 1 && path[0] === geometryColumn && path[path.length - 1] === key[0];
    });
    const statistics = coordinate?.meta_data?.statistics;
    const value = key.endsWith('min') ? statistics?.min_value : statistics?.max_value;
    return value === undefined ? NaN : Number(value);
  });
  return values.every(Number.isFinite) ? values : null;
}

/** GeoParquet `bbox`: `[xmin, ymin, xmax, ymax]` or with z `[xmin, ymin, zmin, xmax, ymax, zmax]`. */
function toExtent2D(box: number[]): Extent {
  const n = box.length / 2;
  return [box[0], box[1], box[n], box[n + 1]];
}

/** 64 bit integers arrive as `bigint`, which `JSON.stringify` (and so the GeoJSON format) rejects. */
function plainValue(value: any): any {
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
  if (Array.isArray(value)) return value.map(plainValue);
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, plainValue(v)]));
  }
  return value;
}

/** hyparquet itself reads uncompressed and Snappy data; the other codecs are loaded only for files which use them. */
async function compressorsFor(parquet: FileMetaData): Promise<Compressors | undefined> {
  const builtIn = parquet.row_groups.every((g) => g.columns.every((c) => ['UNCOMPRESSED', 'SNAPPY'].includes(c.meta_data?.codec ?? 'UNCOMPRESSED')));
  return builtIn ? undefined : (await import('hyparquet-compressors')).compressors;
}
