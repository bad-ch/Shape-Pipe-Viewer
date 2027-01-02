import PartialVectorSource, {distanceToExtent, type Chunk, type PartialVectorOptions, type Row} from './PartialVector';
import {GEOMETRY_TYPES, readFeature, readHeader, type FlatGeobufHeader} from '../format/FlatGeobuf';
import {containsExtent, getCenter, intersects, type Extent} from '../extent';
import {get as getProjection, type ProjectionLike} from '../proj';
import type Projection from '../proj/Projection';

/** The bytes of a file: an `ArrayBuffer`, a `Blob` / `File`, or anything which reads a range of bytes. */
export type FlatGeobufFile = ArrayBuffer | Blob | {slice(start: number, end?: number): ArrayBuffer | Promise<ArrayBuffer>};

export type Options = PartialVectorOptions & {
  /** A FlatGeobuf file on a server which answers HTTP range requests (and allows CORS). */
  url?: string;
  /** Instead of `url`: the file itself, e.g. the `File` a user has chosen. */
  file?: FlatGeobufFile;
  /** Attributes kept as feature properties (default: all). The others are read nevertheless: features are stored whole. */
  columns?: string[];
  /** Attribute used as feature id (default: the number of the feature in the file). */
  idColumn?: string;
  /** CRS of the coordinates, overrides the one in the file. It has to be registered (see `registerProj4`). */
  dataProjection?: ProjectionLike;
  /**
   * Number of features requested per load (default 50 000), those nearest to the centre of the extent first. It keeps a
   * zoomed out view from downloading the whole file.
   */
  maxFeatures?: number;
  /**
   * Features which are requested and unloaded together (default 256), rounded down to a level of the spatial index.
   * Fewer follow the extent more closely and take more requests.
   */
  chunkSize?: number;
};

export type FlatGeobufMetadata = {
  /** 0 if the file does not tell. */
  featureCount: number;
  /** `Unknown`: every feature has its own type. */
  geometryType: string;
  dataProjection: Projection;
  /** Bounding box of all data in the CRS of the file, if known. */
  extent: Extent | null;
  /** Without a spatial index the whole file is read. */
  indexed: boolean;
  header: FlatGeobufHeader;
};

type Opened = FlatGeobufMetadata & {
  read: ReadBytes;
  /** Node ranges of the levels of the index, from the leaves (one per feature) to the root. */
  levels: Array<[number, number]>;
  /** Level of the index whose nodes are the chunks. */
  chunkLevel: number;
  /** Features per chunk. */
  chunkFeatures: number;
  /** Bytes where the index and the features start. */
  indexStart: number;
  featuresStart: number;
  /** Blocks of sibling nodes of the index which have been read, by the number of their first node. */
  nodes: Map<number, Promise<DataView>>;
};

/** Reads the bytes from `start` to `end` (exclusive; without: to the end of the file). Fewer at the end of the file. */
type ReadBytes = (start: number, end?: number) => Promise<Uint8Array>;

/** Bytes of the first request: the header and the upper levels of the index. */
const HEAD_FETCH = 1 << 16;
/** Bytes of a node of the index: bounding box and offset. */
const NODE_BYTES = 40;
/** Index blocks closer than this are read with one request. */
const NODE_GAP = 1 << 15;
/** Max number of blocks kept. */
const NODE_CACHE = 4096;
/** Neighbouring chunks are read with one request, up to this many. */
const CHUNK_RUN = 4;

/**
 * `spv/source/FlatGeobuf` – features of a FlatGeobuf file, read partially with HTTP range requests: the header once,
 * then the nodes of the packed Hilbert R-tree which meet the requested extent, then only the features below them. The
 * features are loaded and, above `memoryLimit`, unloaded in chunks of neighbouring features (the nodes of one level of
 * the index); each chunk is shown as soon as it has arrived (`progressive`). A file without a spatial index is read as a
 * whole. `getMetadata()` reads the header ahead of the first load.
 */
export default class FlatGeobuf extends PartialVectorSource<Opened> {
  protected readonly label_ = 'FlatGeobuf';
  private fileUrl_: string | undefined;
  private file_: FlatGeobufFile | undefined;
  private columns_: string[] | undefined;
  private idColumn_: string | undefined;
  private dataProjection_: ProjectionLike;
  private maxFeatures_: number;
  private chunkSize_: number;
  private requestHeaders_: Record<string, string> | undefined;

  constructor(options: Options) {
    super(options);
    if (!options.url && !options.file) throw new Error('FlatGeobuf needs a `url` or a `file`');
    this.fileUrl_ = options.url;
    this.file_ = options.file;
    this.columns_ = options.columns;
    this.idColumn_ = options.idColumn;
    this.dataProjection_ = options.dataProjection;
    this.maxFeatures_ = options.maxFeatures ?? 50000;
    this.chunkSize_ = options.chunkSize ?? 256;
    this.requestHeaders_ = options.headers;
  }

  override getUrl(): string | undefined {
    return this.fileUrl_;
  }

  /** Columns, CRS and size of the data (the header is requested once). */
  getMetadata(): Promise<FlatGeobufMetadata> {
    return this.open_();
  }

  protected async read_(): Promise<Opened> {
    const source = this.file_ ? fileReader(this.file_) : urlReader(this.fileUrl_!, this.requestHeaders_);
    let head = await source(0, HEAD_FETCH);
    if (head.length < 12 || head[0] !== 0x66 || head[1] !== 0x67 || head[2] !== 0x62) throw new Error('FlatGeobuf: not a FlatGeobuf file');
    if (head[3] !== 3) throw new Error(`FlatGeobuf: unsupported version ${head[3]}`);
    const headerEnd = 12 + new DataView(head.buffer, head.byteOffset).getUint32(8, true);
    if (headerEnd > head.length) head = await source(0, headerEnd);
    const header = readHeader(head.subarray(12, headerEnd));
    // what came with the first request is not requested again
    const read: ReadBytes = async (start, end) => (end !== undefined && end <= head.length ? head.subarray(start, end) : source(start, end));

    const {featuresCount, indexNodeSize} = header;
    const indexed = indexNodeSize > 1 && featuresCount > 0;
    const levels = indexed ? levelBounds(featuresCount, indexNodeSize) : [];
    const nodeCount = levels.length ? levels[0][1] : 0;
    let chunkLevel = 0;
    while (chunkLevel < levels.length - 1 && indexNodeSize ** (chunkLevel + 1) <= this.chunkSize_) chunkLevel++;

    return {
      read,
      header,
      featureCount: featuresCount,
      geometryType: GEOMETRY_TYPES[header.geometryType] ?? 'Unknown',
      dataProjection: this.findProjection_(header),
      extent: header.envelope,
      indexed,
      levels,
      chunkLevel,
      chunkFeatures: indexNodeSize ** chunkLevel,
      indexStart: headerEnd,
      featuresStart: headerEnd + nodeCount * NODE_BYTES,
      nodes: new Map(),
    };
  }

  /** The CRS of the file; without one the coordinates are taken as longitude / latitude. */
  private findProjection_({crs}: FlatGeobufHeader): Projection {
    let code: ProjectionLike = this.dataProjection_;
    if (!code) {
      const id = crs?.codeString || crs?.code;
      if (!id && crs?.wkt) throw new Error('FlatGeobuf: the CRS of the file has no code, set `dataProjection`');
      code = !id || id === 'CRS84' ? 'EPSG:4326' : `${crs!.org || 'EPSG'}:${id}`;
    }
    const projection = getProjection(code);
    if (!projection) throw new Error(`FlatGeobuf: unknown projection ${String(code)}, register it with proj4`);
    return projection;
  }

  /**
   * Walks the index from the root to the chunk level. Of a zoomed out view only the nearest nodes are followed: as soon
   * as the nodes which lie completely inside of the extent hold `maxFeatures`, the farther ones are left out.
   */
  protected async findChunks_(opened: Opened, needed: Extent | null): Promise<{chunks: Chunk[]; truncated: boolean}> {
    const {levels, chunkLevel, header, indexed} = opened;
    if (!indexed) return {chunks: [{index: 0, extent: opened.extent}], truncated: false};
    const size = header.indexNodeSize;
    const center = needed ? getCenter(needed) : null;
    const maxChunks = needed ? Math.max(1, Math.ceil(this.maxFeatures_ / opened.chunkFeatures)) : Infinity;
    const chunkCount = levels[chunkLevel][1] - levels[chunkLevel][0];
    let truncated = false;
    // numbers of the nodes within their level
    let candidates = [0];
    for (let level = levels.length - 1; ; level--) {
      const views = await this.readNodes_(opened, level, candidates);
      const perNode = size ** (level - chunkLevel);
      const found: Array<{index: number; extent: Extent; distance: number; chunks: number}> = [];
      for (const index of candidates) {
        const view = views.get(index - (index % size))!;
        const at = (index % size) * NODE_BYTES;
        const extent = [0, 8, 16, 24].map((offset) => view.getFloat64(at + offset, true));
        if (needed && !intersects(extent, needed)) continue;
        // chunks which are needed for sure; at the chunk level the node is one
        const chunks = level === chunkLevel ? 1 : !needed || containsExtent(needed, extent) ? Math.min(perNode, chunkCount - index * perNode) : 0;
        found.push({index, extent, distance: center ? distanceToExtent(center, extent) : 0, chunks});
      }
      found.sort((a, b) => a.distance - b.distance || a.index - b.index);
      let sum = 0;
      let keep = 0;
      while (keep < found.length && sum < maxChunks) sum += found[keep++].chunks;
      if (keep < found.length || sum > maxChunks) truncated = true;
      const kept = found.slice(0, keep);
      if (level === chunkLevel) return {chunks: kept.map(({index, extent}) => ({index, extent})), truncated};
      const childCount = levels[level - 1][1] - levels[level - 1][0];
      candidates = kept.flatMap(({index}) => Array.from({length: Math.min(size, childCount - index * size)}, (_, i) => index * size + i));
    }
  }

  /**
   * The blocks of sibling nodes which contain the nodes `indices` of a level, by the number of their first node within
   * the level. Missing blocks are read, neighbouring ones with one request.
   */
  private async readNodes_(opened: Opened, level: number, indices: number[]): Promise<Map<number, DataView>> {
    const {levels, header, nodes, indexStart, read} = opened;
    const size = header.indexNodeSize;
    const [first, end] = levels[level];
    const blocks = [...new Set(indices.map((index) => index - (index % size)))].sort((a, b) => a - b);
    const blockEnd = (block: number) => Math.min(first + block + size, end);
    const missing = blocks.filter((block) => !nodes.has(first + block));
    for (let i = 0; i < missing.length; ) {
      let j = i + 1;
      while (j < missing.length && (first + missing[j] - blockEnd(missing[j - 1])) * NODE_BYTES <= NODE_GAP) j++;
      const start = first + missing[i];
      const request = read(indexStart + start * NODE_BYTES, indexStart + blockEnd(missing[j - 1]) * NODE_BYTES);
      for (const block of missing.slice(i, j)) {
        const from = (first + block - start) * NODE_BYTES;
        const promise = request.then((bytes) => {
          const length = (blockEnd(block) - first - block) * NODE_BYTES;
          if (bytes.length < from + length) throw new Error('FlatGeobuf: the file ends within its index');
          return new DataView(bytes.buffer, bytes.byteOffset + from, length);
        });
        // a failed request is made again
        promise.catch(() => nodes.delete(first + block));
        nodes.set(first + block, promise);
      }
      i = j;
    }
    const result = new Map<number, DataView>();
    const views = await Promise.all(blocks.map((block) => nodes.get(first + block)!));
    blocks.forEach((block, i) => result.set(block, views[i]));
    // the oldest make room; the upper levels are read again soon if they were among them
    for (const key of nodes.keys()) {
      if (nodes.size <= NODE_CACHE) break;
      nodes.delete(key);
    }
    return result;
  }

  /** Where the features of each chunk start and end (`undefined`: the end of the file), out of the leaves of the index. */
  private async chunkRanges_(opened: Opened, chunks: number[]): Promise<Map<number, [number, number | undefined]>> {
    const {header, featureCount, chunkFeatures, featuresStart} = opened;
    const size = header.indexNodeSize;
    const leaves = [...new Set(chunks.flatMap((chunk) => [chunk * chunkFeatures, (chunk + 1) * chunkFeatures]))].filter((leaf) => leaf < featureCount);
    const views = await this.readNodes_(opened, 0, leaves);
    const offset = (leaf: number) => featuresStart + Number(views.get(leaf - (leaf % size))!.getBigUint64((leaf % size) * NODE_BYTES + 32, true));
    return new Map(chunks.map((chunk) => {
      const next = (chunk + 1) * chunkFeatures;
      return [chunk, [offset(chunk * chunkFeatures), next < featureCount ? offset(next) : undefined]];
    }));
  }

  protected readChunks_(opened: Opened, indices: number[]): Promise<Row[]>[] {
    const {read, indexed, featuresStart, indexStart, header, featureCount, chunkFeatures} = opened;
    // without an index the features follow the header (or an index which cannot be used)
    if (!indexed) {
      const skip = header.indexNodeSize > 1 && featureCount ? featuresStart : indexStart;
      return indices.map(async () => this.decode_(opened, await read(skip), 0, featureCount || Infinity));
    }
    const ranges = this.chunkRanges_(opened, indices);
    // runs of consecutive chunks: their features are adjacent in the file
    const sorted = [...indices].sort((a, b) => a - b);
    const runs = new Map<number, number[]>();
    let run: number[] = [];
    for (const chunk of sorted) {
      if (run.length === CHUNK_RUN || (run.length && chunk !== run[run.length - 1] + 1)) run = [];
      run.push(chunk);
      runs.set(chunk, run);
    }
    const requests = new Map<number[], Promise<{bytes: Uint8Array; start: number}>>();
    return indices.map(async (chunk) => {
      const offsets = await ranges;
      const members = runs.get(chunk)!;
      let request = requests.get(members);
      if (!request) {
        const start = offsets.get(members[0])![0];
        request = read(start, offsets.get(members[members.length - 1])![1]).then((bytes) => ({bytes, start}));
        requests.set(members, request);
      }
      const {bytes, start} = await request;
      const [from, to] = offsets.get(chunk)!;
      const first = chunk * chunkFeatures;
      return this.decode_(opened, bytes.subarray(from - start, to === undefined ? undefined : to - start), first, Math.min(chunkFeatures, featureCount - first));
    });
  }

  /** `count` features (`Infinity`: as many as there are), each preceded by its size; `first` is the number of the first. */
  private decode_(opened: Opened, bytes: Uint8Array, first: number, count: number): Row[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rows: Row[] = [];
    let offset = 0;
    for (let i = 0; i < count; i++) {
      if (count === Infinity && offset === bytes.length) break;
      const size = offset + 4 <= bytes.length ? view.getUint32(offset, true) : Infinity;
      if (offset + 4 + size > bytes.length) throw new Error('FlatGeobuf: the file ends within a feature');
      const feature = readFeature(bytes.subarray(offset + 4, offset + 4 + size), opened.header);
      offset += 4 + size;
      let properties = feature.properties;
      const id = this.idColumn_ ? properties[this.idColumn_] : first + i;
      if (this.columns_) properties = Object.fromEntries(this.columns_.filter((name) => name in properties).map((name) => [name, properties[name]]));
      rows.push({id, geometry: feature.geometry, properties});
    }
    return rows;
  }
}

/** First and last (exclusive) node of each level of a packed R-tree; level 0 holds the leaves, at the end of the index. */
function levelBounds(features: number, nodeSize: number): Array<[number, number]> {
  const counts = [features];
  do counts.push(Math.ceil(counts[counts.length - 1] / nodeSize));
  while (counts[counts.length - 1] > 1);
  let end = counts.reduce((sum, count) => sum + count, 0);
  return counts.map((count) => [end - count, (end -= count) + count]);
}

function fileReader(file: FlatGeobufFile): ReadBytes {
  return async (start, end) => {
    const part = await file.slice(start, end);
    return new Uint8Array(part instanceof ArrayBuffer ? part : await part.arrayBuffer());
  };
}

function urlReader(url: string, headers: Record<string, string> | undefined): ReadBytes {
  return async (start, end) => {
    // not through the HTTP cache: Chrome fails some of the parallel range requests of one file with it
    // (ERR_CACHE_OPERATION_NOT_SUPPORTED)
    const response = await fetch(url, {headers: {...headers, Range: `bytes=${start}-${end === undefined ? '' : end - 1}`}, cache: 'no-store'});
    if (response.status !== 206) {
      // not read: a server which ignores the range would send the whole file
      await response.body?.cancel();
      throw new Error(response.ok ? `FlatGeobuf: ${url} does not answer range requests` : `FlatGeobuf: ${url} responded ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  };
}
