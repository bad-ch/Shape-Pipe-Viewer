import VectorSource, {type FeatureLoader, type Options as VectorOptions} from './Vector';
import Feature from '../Feature';
import {createGeometry} from '../format/GeoJSON';
import {bbox as bboxStrategy} from '../loadingstrategy';
import type {LoadingStrategy} from '../loadingstrategy';
import {intersects, type Extent} from '../extent';
import {get as getProjection, getTransform, transformExtent} from '../proj';
import type Projection from '../proj/Projection';
import {clampExtentToProjection} from './common';

export type PartialVectorOptions = Omit<VectorOptions, 'url' | 'loader' | 'format'> & {
  /** `bbox` (default) requests only the extent that is needed, `all` everything. */
  strategy?: LoadingStrategy;
  /**
   * Memory for the loaded features in MiB, as estimated from their vertices and attributes (default 256; `Infinity`:
   * nothing is ever unloaded). Above it, the parts of the file which have not been requested for the longest time are
   * unloaded; what is still requested stays, even if it alone is larger than the limit.
   */
  memoryLimit?: number;
};

/** A part of the file which is read, and unloaded, as a whole. */
export type Chunk = {
  index: number;
  /** Bounding box in the CRS of the file; `null` if the file does not tell (such a chunk is always needed). */
  extent: Extent | null;
};

/** A record of a chunk: a GeoJSON geometry in the CRS of the file and its attributes. */
export type Row = {
  id: string | number;
  geometry: any;
  properties: Record<string, any>;
};

/** A chunk which is loaded or on its way. */
type Group = {
  promise: Promise<Feature[]>;
  extent: Extent | null;
  /** `null` while loading. */
  features: Feature[] | null;
  /** Estimated memory of the features. */
  bytes: number;
  /** Number of the last request which needed the chunk. */
  request: number;
  /** Extents whose load includes the chunk: forgotten with it, so that they are loaded again. */
  extents: Set<Extent>;
  /** Had been unloaded shortly before: it may have been needed after all. */
  reloaded: boolean;
};

// times in ms for `memoryLimit`
/** Without a request for this long, the layers have asked again for all they show. */
const SETTLE = 2000;
/** While requests keep coming (or for reloaded chunks), only what was left behind this long ago is unloaded. */
const BUSY = 30000;
/** A chunk loaded again this soon after it was unloaded counts as `reloaded`. */
const REMEMBER = 60000;

// heap per feature in V8, measured: the feature with its geometry and the bookkeeping of the source, plus the vertices
const FEATURE_BYTES = 1150;
const VERTEX_BYTES = 72;
const VALUE_BYTES = 24;

/**
 * Base class of the sources which read a large file in parts: the metadata once, then only the chunks which meet the
 * requested extent (`GeoParquet`: row groups, `FlatGeobuf`: nodes of the spatial index). The features of each chunk are
 * shown as soon as it has arrived (`progressive`).
 *
 * Which chunks are still needed is told by the requests: layers ask for everything they show again after features have
 * been added. A chunk which was not asked for since then is not shown, and of those the least recently requested ones go
 * first, once the features exceed `memoryLimit`. That is done once the requests have calmed down, because redrawing
 * takes its time.
 */
export default abstract class PartialVectorSource<Opened extends {dataProjection: Projection}> extends VectorSource {
  private opened_: Promise<Opened> | null = null;
  private metadata_: Opened | null = null;
  private groups_ = new Map<number, Group>();
  private extentStrategy_: LoadingStrategy;
  private limit_: number;
  private bytes_ = 0;
  /** Counts requests and arrivals of chunks, to order them. */
  private requests_ = 0;
  /** Number of the last `loadFeatures` call. */
  private lastCall_ = 0;
  private lastCallTime_ = 0;
  /** When chunks were unloaded. */
  private unloaded_ = new Map<number, number>();
  /** When features were added, oldest first. */
  private additions_: Array<{request: number; time: number}> = [];
  private timer_: ReturnType<typeof setTimeout> | undefined;
  private warned_ = false;

  constructor(options: PartialVectorOptions) {
    super({...options, url: undefined, loader: undefined, format: undefined, strategy: options.strategy ?? bboxStrategy, progressive: options.progressive ?? true});
    this.extentStrategy_ = options.strategy ?? bboxStrategy;
    this.limit_ = (options.memoryLimit ?? 256) * 1024 * 1024;
    this.setLoader(this.createLoader_());
  }

  /** Name of the source in messages. */
  protected abstract readonly label_: string;

  /** Reads what is needed to find the chunks. */
  protected abstract read_(): Promise<Opened>;

  /**
   * The chunks which meet `needed` (CRS of the file; `null`: everything), the ones nearest to its centre first.
   * `truncated`: there are more than one load may request.
   */
  protected abstract findChunks_(opened: Opened, needed: Extent | null, isLoaded: (index: number) => boolean): Promise<{chunks: Chunk[]; truncated: boolean}>;

  /** Reads the chunks, one promise for each; requests may be shared between them. */
  protected abstract readChunks_(opened: Opened, indices: number[]): Promise<Row[]>[];

  /** The metadata, requested once. */
  protected open_(): Promise<Opened> {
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

  /** Forgets the metadata and the loaded chunks, so that a changed file is read again. */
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
      const needed = toDataExtent(e, projection, opened.dataProjection);
      for (const group of this.groups_.values()) {
        if (!needed || !group.extent || intersects(group.extent, needed)) group.request = request;
      }
    }
  }

  private schedule_(): void {
    this.timer_ ??= setTimeout(() => {
      this.timer_ = undefined;
      this.trim_();
    }, SETTLE);
  }

  /** Unloads chunks which are not shown until the features fit into the limit. */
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
      console.warn(`${this.label_}: the requested data needs ${Math.round(this.getMemoryUsage())} MiB, more than the \`memoryLimit\`; nothing of it is unloaded`);
    }
  }

  private createLoader_(): FeatureLoader {
    const source = this;
    return async function (this: VectorSource, extent, _resolution, projection, success, failure) {
      try {
        const groups = source.groups_;
        const opened = await source.open_();
        const needed = toDataExtent(extent, projection, opened.dataProjection);
        const {chunks, truncated} = await source.findChunks_(opened, needed, (index) => source.groups_.has(index));
        // `refresh()` was called while the request was running
        if (groups !== source.groups_) return success([]);
        const pending: Promise<Feature[]>[] = [];
        const missing: Chunk[] = [];
        for (const chunk of chunks) {
          const loaded = source.groups_.get(chunk.index);
          if (loaded) {
            loaded.extents.add(extent);
            pending.push(loaded.promise);
          } else missing.push(chunk);
        }
        pending.push(...source.loadChunks_(opened, missing, projection, extent));
        const features = (await Promise.all(pending)).flat();
        if (truncated) this.markExtentPartial(extent);
        success(features);
      } catch (e) {
        failure(e);
      }
    };
  }

  /** Reads chunks and adds their features; concurrent and later calls share the result. */
  private loadChunks_(opened: Opened, chunks: Chunk[], projection: Projection, extent: Extent): Promise<Feature[]>[] {
    if (!chunks.length) return [];
    const groups = this.groups_;
    const reads = this.readChunks_(opened, chunks.map((chunk) => chunk.index));
    return chunks.map(({index, extent: box}, i) => {
      const group: Group = {promise: Promise.resolve([]), extent: box, features: null, bytes: 0, request: this.requests_, extents: new Set([extent]), reloaded: Date.now() - (this.unloaded_.get(index) ?? -Infinity) < REMEMBER};
      group.promise = reads[i].then((rows) => {
        // `refresh()` was called while the request was running
        if (groups !== this.groups_) return [];
        const {features, bytes} = this.createFeatures_(rows, opened, projection);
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
    });
  }

  private createFeatures_(rows: Row[], opened: Opened, projection: Projection): {features: Feature[]; bytes: number} {
    const transform = getProjection(projection)!.getCode() === opened.dataProjection.getCode() ? null : getTransform(opened.dataProjection, projection);
    const features: Feature[] = [];
    let bytes = 0;
    for (const {id, geometry: object, properties} of rows) {
      if (!object) continue;
      const geometry = createGeometry(object);
      if (!geometry) continue;
      if (transform) geometry.applyTransform(transform);
      const feature = new Feature();
      feature.setId(id);
      feature.setProperties(properties, true);
      feature.setGeometry(geometry);
      features.push(feature);
      bytes += FEATURE_BYTES + VERTEX_BYTES * countVertices(object) + valueBytes(properties);
    }
    return {features, bytes};
  }
}

/** `extent` in the CRS of the file; `null` stands for everything. */
function toDataExtent(extent: Extent, projection: Projection, dataProjection: Projection): Extent | null {
  return extent.every(Number.isFinite) ? transformExtent(extent, projection, dataProjection) : null;
}

export function distanceToExtent([x, y]: number[], extent: Extent): number {
  return Math.hypot(Math.max(extent[0] - x, 0, x - extent[2]), Math.max(extent[1] - y, 0, y - extent[3]));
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
