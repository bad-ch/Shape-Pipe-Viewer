import {asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, type AsyncBuffer, type Compressors, type FileMetaData, type RowGroup} from 'hyparquet';
import VectorSource, {type FeatureLoader, type Options as VectorOptions} from './Vector';
import Feature from '../Feature';
import {geoArrowToGeoJSON, isGeoArrowEncoding, type GeoArrowEncoding} from '../format/GeoArrow';
import {createGeometry} from '../format/GeoJSON';
import {bbox as bboxStrategy} from '../loadingstrategy';
import type {LoadingStrategy} from '../loadingstrategy';
import {getCenter, intersects, type Extent} from '../extent';
import {get as getProjection, getTransform, transformExtent, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';
import {clampExtentToProjection} from './common';

export type Options = Omit<VectorOptions, 'url' | 'loader' | 'format'> & {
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
  /** `bbox` (default) requests only the extent that is needed, `all` everything. */
  strategy?: LoadingStrategy;
  /**
   * Memory for the loaded features in MiB, as estimated from their vertices and attributes (default 256; `Infinity`:
   * nothing is ever unloaded). Above it, the row groups which have not been requested for the longest time are unloaded;
   * what is still requested stays, even if it alone is larger than the limit.
   */
  memoryLimit?: number;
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

/** A row group which is loaded or on its way. */
type Group = {
  promise: Promise<Feature[]>;
  /** `null` while loading. */
  features: Feature[] | null;
  /** Estimated memory of the features. */
  bytes: number;
  /** Number of the last request which needed the group. */
  request: number;
  /** Extents whose load includes the group: forgotten with it, so that they are loaded again. */
  extents: Set<Extent>;
  /** Had been unloaded shortly before: it may have been needed after all. */
  reloaded: boolean;
};

/** Bytes of the first request for the footer (hyparquet: 512 KiB); a larger footer takes a second one. */
const FOOTER_FETCH = 1 << 20;

// times in ms for `memoryLimit`
/** Without a request for this long, the layers have asked again for all they show. */
const SETTLE = 2000;
/** While requests keep coming (or for reloaded groups), only what was left behind this long ago is unloaded. */
const BUSY = 30000;
/** A group loaded again this soon after it was unloaded counts as `reloaded`. */
const REMEMBER = 60000;

/** Paths of the columns with the bounding box of each row, in the order xmin, ymin, xmax, ymax. */
type Covering = [string, string, string, string];

const BBOX_KEYS = ['xmin', 'ymin', 'xmax', 'ymax'] as const;

// heap per feature in V8, measured: the feature with its geometry and the bookkeeping of the source, plus the vertices
const FEATURE_BYTES = 1150;
const VERTEX_BYTES = 72;
const VALUE_BYTES = 24;

/**
 * `spv/source/GeoParquet` – features of a GeoParquet file, read partially: the footer once, then only the row groups
 * whose bounding box meets the requested extent. That works well for files which are spatially sorted, have row groups
 * of some thousand rows and a bounding box column (GeoParquet 1.1 `covering`), geospatial statistics or GeoArrow
 * geometries. The geometries are WKB or have a GeoArrow encoding (`point` … `multipolygon`). A row group is loaded as
 * a whole and unloaded as a whole when the features exceed `memoryLimit`. The features of each row group are shown as
 * soon as it has arrived (`progressive`); `getMetadata()` reads the footer ahead of the first load.
 *
 * Which row groups are still needed is told by the requests: layers ask for everything they show again after features
 * have been added. A row group which was not asked for since then is not shown, and of those the least recently
 * requested ones go first. That is done once the requests have calmed down, because redrawing takes its time.
 */
export default class GeoParquet extends VectorSource {
  private fileUrl_: string | undefined;
  private file_: AsyncBuffer | undefined;
  private columns_: string[] | undefined;
  private idColumn_: string | undefined;
  private dataProjection_: ProjectionLike;
  private maxRowGroups_: number;
  private compressors_: Compressors | undefined;
  private requestHeaders_: Record<string, string> | undefined;
  private opened_: Promise<Opened> | null = null;
  private metadata_: Opened | null = null;
  private groups_ = new Map<number, Group>();
  private extentStrategy_: LoadingStrategy;
  private limit_: number;
  private bytes_ = 0;
  /** Counts requests and arrivals of row groups, to order them. */
  private requests_ = 0;
  /** Number of the last `loadFeatures` call. */
  private lastCall_ = 0;
  private lastCallTime_ = 0;
  /** When row groups were unloaded. */
  private unloaded_ = new Map<number, number>();
  /** When features were added, oldest first. */
  private additions_: Array<{request: number; time: number}> = [];
  private timer_: ReturnType<typeof setTimeout> | undefined;
  private warned_ = false;

  constructor(options: Options) {
    super({...options, url: undefined, strategy: options.strategy ?? bboxStrategy, progressive: options.progressive ?? true});
    if (!options.url && !options.file) throw new Error('GeoParquet needs a `url` or a `file`');
    this.fileUrl_ = options.url;
    this.file_ = options.file;
    this.columns_ = options.columns;
    this.idColumn_ = options.idColumn;
    this.dataProjection_ = options.dataProjection;
    this.maxRowGroups_ = options.maxRowGroups ?? 16;
    this.extentStrategy_ = options.strategy ?? bboxStrategy;
    this.limit_ = (options.memoryLimit ?? 256) * 1024 * 1024;
    this.compressors_ = options.compressors;
    this.requestHeaders_ = options.headers;
    this.setLoader(this.createLoader());
  }

  override getUrl(): string | undefined {
    return this.fileUrl_;
  }

  /** Row groups, CRS and schema of the file (the footer is requested once). */
  getMetadata(): Promise<GeoParquetMetadata> {
    return this.open_();
  }

  /** Estimated memory of the loaded features in MiB, which `memoryLimit` is compared with. */
  getMemoryUsage(): number {
    return this.bytes_ / 1024 / 1024;
  }

  override loadFeatures(extent: Extent, resolution: number, projection: Projection): Promise<void> {
    // also what is loaded already counts as requested; the base class does not call the loader for it
    this.touch_(extent, resolution, projection);
    if (this.bytes_ > this.limit_) this.schedule_();
    return super.loadFeatures(extent, resolution, projection);
  }

  /** Removes all features; as for every vector source, `refresh()` is needed to load them again. */
  override clear(fast?: boolean): void {
    for (const group of this.groups_.values()) {
      if (group.features) group.features = [];
      group.bytes = 0;
    }
    this.bytes_ = 0;
    super.clear(fast);
  }

  /** Forgets the footer and the loaded row groups, so that a changed file is read again. */
  override refresh(): void {
    this.opened_ = null;
    this.metadata_ = null;
    this.groups_ = new Map();
    this.additions_ = [];
    this.unloaded_.clear();
    this.bytes_ = 0;
    clearTimeout(this.timer_);
    this.timer_ = undefined;
    super.refresh();
  }

  private touch_(extent: Extent, resolution: number, projection: Projection): void {
    const extents = this.extentStrategy_(clampExtentToProjection(extent, projection), resolution, projection);
    // e.g. a strategy which leaves out coarse tiles: they keep nothing in memory
    if (!extents.length) return;
    const request = (this.lastCall_ = ++this.requests_);
    this.lastCallTime_ = Date.now();
    const opened = this.metadata_;
    if (!opened) return;
    for (const e of extents) {
      const needed = toDataExtent(e, projection, opened);
      for (const [index, group] of this.groups_) {
        const box = opened.rowGroups[index].extent;
        if (!needed || !box || intersects(box, needed)) group.request = request;
      }
    }
  }

  private schedule_(): void {
    this.timer_ ??= setTimeout(() => {
      this.timer_ = undefined;
      this.trim_();
    }, SETTLE);
  }

  /** Unloads row groups which are not shown until the features fit into the limit. */
  private trim_(): void {
    if (this.bytes_ <= this.limit_) return;
    const now = Date.now();
    const quiet = now - this.lastCallTime_ >= SETTLE && [...this.groups_.values()].every((group) => group.features);
    // the latest addition at least `age` ago after which something was requested; what was not, is not shown
    const markBefore = (age: number) => {
      for (let i = this.additions_.length - 1; i >= 0; i--) {
        const {request, time} = this.additions_[i];
        if (time <= now - age && request < this.lastCall_) return request;
      }
      return -1;
    };
    const careful = markBefore(BUSY);
    const mark = quiet ? markBefore(SETTLE) : careful;
    const stale = [...this.groups_]
      .filter(([, group]) => group.features && group.request <= (group.reloaded ? careful : mark))
      .sort((a, b) => a[1].request - b[1].request);
    const removed: Feature[] = [];
    for (const [index, group] of stale) {
      if (this.bytes_ <= this.limit_) break;
      this.groups_.delete(index);
      this.unloaded_.set(index, now);
      this.bytes_ -= group.bytes;
      for (const feature of group.features!) removed.push(feature);
      for (const extent of group.extents) this.removeLoadedExtent(extent);
    }
    this.removeFeatures(removed);
    if (this.bytes_ <= this.limit_) return;
    // try again later, unless all that is left is needed
    const waiting = !quiet || this.additions_.some(({time}) => time > now - SETTLE) || [...this.groups_.values()].some((group) => group.reloaded && group.request <= mark);
    if (waiting) {
      this.schedule_();
    } else if (mark >= 0 && !this.warned_) {
      this.warned_ = true;
      console.warn(`GeoParquet: the requested data needs ${Math.round(this.getMemoryUsage())} MiB, more than the \`memoryLimit\`; nothing of it is unloaded`);
    }
  }

  private open_(): Promise<Opened> {
    if (!this.opened_) {
      const opened = this.read_();
      opened.then(
        (metadata) => {
          if (this.opened_ === opened) this.metadata_ = metadata;
        },
        () => {
          if (this.opened_ === opened) this.opened_ = null;
        },
      );
      this.opened_ = opened;
    }
    return this.opened_;
  }

  private async read_(): Promise<Opened> {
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

  private createLoader(): FeatureLoader {
    const source = this;
    return async function (this: VectorSource, extent, _resolution, projection, success, failure) {
      try {
        const opened = await source.open_();
        const needed = toDataExtent(extent, projection, opened);
        const center = needed ? getCenter(needed) : null;
        const pending: Promise<Feature[]>[] = [];
        const missing: Array<{index: number; distance: number}> = [];
        opened.rowGroups.forEach((group, index) => {
          if (needed && group.extent && !intersects(group.extent, needed)) return;
          const loaded = source.groups_.get(index);
          if (loaded) {
            loaded.extents.add(extent);
            pending.push(loaded.promise);
          } else missing.push({index, distance: center && group.extent ? distanceToExtent(center, group.extent) : -1});
        });
        missing.sort((a, b) => a.distance - b.distance);
        let requested = 0;
        let truncated = false;
        for (const {index, distance} of missing) {
          // groups without a bounding box are needed in any case
          if (distance >= 0 && requested >= source.maxRowGroups_) {
            truncated = true;
            continue;
          }
          if (distance >= 0) requested++;
          pending.push(source.loadGroup_(opened, index, projection, extent));
        }
        const features = (await Promise.all(pending)).flat();
        if (truncated) this.markExtentPartial(extent);
        success(features);
      } catch (e) {
        failure(e);
      }
    };
  }

  /** Reads one row group and adds its features; concurrent and later calls share the result. */
  private loadGroup_(opened: Opened, index: number, projection: Projection, extent: Extent): Promise<Feature[]> {
    const groups = this.groups_;
    const {rowStart, rowEnd} = opened.rowGroups[index];
    const group: Group = {promise: Promise.resolve([]), features: null, bytes: 0, request: this.requests_, extents: new Set([extent]), reloaded: Date.now() - (this.unloaded_.get(index) ?? -Infinity) < REMEMBER};
    group.promise = parquetReadObjects({
      file: opened.file,
      metadata: opened.parquet,
      columns: opened.columns,
      rowStart,
      rowEnd,
      compressors: opened.compressors,
    }).then((rows) => {
      // `refresh()` was called while the request was running
      if (groups !== this.groups_) return [];
      const {features, bytes} = this.createFeatures_(rows, rowStart, opened, projection);
      group.features = features;
      group.bytes = bytes;
      group.request = ++this.requests_;
      this.bytes_ += bytes;
      this.addFeatures(features);
      this.additions_.push({request: group.request, time: Date.now()});
      if (this.additions_.length > 100) this.additions_.shift();
      // not at once: the layers have to redraw and ask again first
      if (this.bytes_ > this.limit_) this.schedule_();
      return features;
    });
    group.promise.catch(() => groups.delete(index));
    groups.set(index, group);
    return group.promise;
  }

  private createFeatures_(rows: Record<string, any>[], rowStart: number, opened: Opened, projection: Projection): {features: Feature[]; bytes: number} {
    const transform = getProjection(projection)!.getCode() === opened.dataProjection.getCode() ? null : getTransform(opened.dataProjection, projection);
    const features: Feature[] = [];
    let bytes = 0;
    rows.forEach((row, i) => {
      const {[opened.geometryColumn]: value, ...properties} = row;
      if (!value) return;
      const object = opened.encoding ? geoArrowToGeoJSON(value, opened.encoding) : value;
      const geometry = createGeometry(object);
      if (!geometry) return;
      if (transform) geometry.applyTransform(transform);
      for (const key in properties) properties[key] = plainValue(properties[key]);
      const feature = new Feature();
      feature.setId(this.idColumn_ ? properties[this.idColumn_] : rowStart + i);
      feature.setProperties(properties, true);
      feature.setGeometry(geometry);
      features.push(feature);
      bytes += FEATURE_BYTES + VERTEX_BYTES * countVertices(object) + valueBytes(properties);
    });
    return {features, bytes};
  }
}

/** `extent` in the CRS of the file; `null` stands for everything. */
function toDataExtent(extent: Extent, projection: Projection, opened: Opened): Extent | null {
  return extent.every(Number.isFinite) ? transformExtent(extent, projection, opened.dataProjection) : null;
}

/** Number of positions of a GeoJSON geometry. */
function countVertices(geometry: any): number {
  if (geometry.type === 'GeometryCollection') return geometry.geometries.reduce((sum: number, g: any) => sum + countVertices(g), 0);
  const count = (c: any): number => (typeof c[0] === 'number' ? 1 : c.reduce((sum: number, part: any) => sum + count(part), 0));
  return count(geometry.coordinates);
}

/** Estimated memory of attribute values. */
function valueBytes(value: any): number {
  if (typeof value === 'string') return VALUE_BYTES + value.length;
  if (!value || typeof value !== 'object') return VALUE_BYTES;
  if (ArrayBuffer.isView(value)) return VALUE_BYTES + value.byteLength;
  return Object.values(value).reduce((sum: number, v) => sum + valueBytes(v), VALUE_BYTES);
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

function distanceToExtent([x, y]: number[], extent: Extent): number {
  return Math.hypot(Math.max(extent[0] - x, 0, x - extent[2]), Math.max(extent[1] - y, 0, y - extent[3]));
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
