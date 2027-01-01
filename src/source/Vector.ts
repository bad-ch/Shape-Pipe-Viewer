import Source, {type Options as SourceOptions} from './Source';
import Feature from '../Feature';
import BaseEvent from '../events/Event';
import {all} from '../loadingstrategy';
import type {LoadingStrategy} from '../loadingstrategy';
import {containsExtent, createEmpty, equals as equalExtent, extend, intersects, type Extent} from '../extent';
import type Projection from '../proj/Projection';
import {getArrayBuffer, getJSON, fetchOk, type RequestOptions} from '../net';
import type Collection from '../Collection';
import type Geometry from '../geom/Geometry';
import {clampExtentToProjection} from './common';

export class VectorSourceEvent extends BaseEvent {
  feature?: Feature;
  features?: Feature[];
  constructor(type: string, feature?: Feature, features?: Feature[]) {
    super(type);
    this.feature = feature;
    this.features = features;
  }
}

/** Reads features from a response body (`GeoJSON`, `MVT`, ...). */
export interface FeatureFormat {
  getType(): string;
  readFeatures(source: any, options?: {extent?: Extent; featureProjection?: any; dataProjection?: any}): Feature[];
}

export type UrlFunction = (extent: Extent, resolution: number, projection: Projection) => string;

/**
 * Feature loader. It adds the loaded features itself (`this.addFeatures`) and calls `success`/`failure`, or returns a
 * promise (features it resolves with are added to the source).
 */
export type FeatureLoader = (this: VectorSource, extent: Extent, resolution: number, projection: Projection, success: (features: Feature[]) => void, failure: (error?: unknown) => void) => void | Promise<Feature[] | void>;

export type Options = SourceOptions & {
  features?: Feature[] | Collection<Feature>;
  format?: FeatureFormat;
  loader?: FeatureLoader;
  /** Default `all`. */
  strategy?: LoadingStrategy;
  url?: string | UrlFunction;
  /** Ignored: features are scanned linearly (extents are cached). */
  useSpatialIndex?: boolean;
  overlaps?: boolean;
  /** HTTP headers for requests made by the `url` + `format` loader. */
  headers?: Record<string, string>;
  /** A failed extent is not requested again for this many ms (default 30000). */
  retryDelay?: number;
  /**
   * `true`: a draped layer does not wait for the features being loaded. It draws those it has and is drawn again as
   * more arrive, so that a slow load holds back neither the features nor the layers below (default `false`).
   */
  progressive?: boolean;
};

/** Creates a loader that fetches `url` and parses the response with `format`. */
export function xhr(url: string | UrlFunction, format: FeatureFormat, request: RequestOptions = {}): FeatureLoader {
  request = {timeout: 30000, ...request};
  return async function (this: VectorSource, extent, resolution, projection, success, failure) {
    try {
      const target = typeof url === 'function' ? url(extent, resolution, projection) : url;
      const type = format.getType();
      let data: any;
      if (type === 'arraybuffer') data = await getArrayBuffer(target, request);
      else if (type === 'json') data = await getJSON(target, request);
      else data = await (await fetchOk(target, request)).text();
      const features = format.readFeatures(data, {extent, featureProjection: projection});
      this.addFeatures(features);
      success(features);
    } catch (e) {
      failure(e);
    }
  };
}

type LoadedExtent = {extent: Extent; promise: Promise<void>; partial?: boolean};

/** `spv/source/Vector` – a collection of features, optionally loaded on demand (`loader`/`url` + `strategy`). */
export default class VectorSource extends Source {
  private features_: Feature[] = [];
  private extents_ = new Map<Feature, {geometry: Geometry | undefined; revision: number; extent: Extent}>();
  private ids_ = new Map<string | number, Feature>();
  private featureListeners_ = new Map<Feature, () => void>();
  private loaded_: LoadedExtent[] = [];
  private failed_: Array<{extent: Extent; time: number}> = [];
  private retryDelay_: number;
  private loader_: FeatureLoader | undefined;
  private strategy_: LoadingStrategy;
  private url_: string | UrlFunction | undefined;
  private format_: FeatureFormat | undefined;
  private headers_: Record<string, string> | undefined;
  readonly overlaps: boolean;
  readonly progressive: boolean;

  constructor(options: Options = {}) {
    super({attributions: options.attributions, projection: undefined, wrapX: options.wrapX, interpolate: options.interpolate});
    this.overlaps = options.overlaps === undefined ? true : options.overlaps;
    this.progressive = options.progressive ?? false;
    this.retryDelay_ = options.retryDelay ?? 30000;
    this.strategy_ = options.strategy !== undefined ? options.strategy : all;
    this.format_ = options.format;
    this.headers_ = options.headers;
    this.loader_ = options.loader;
    this.url_ = options.url;
    if (options.url !== undefined) {
      if (!options.loader) this.setUrl(options.url);
    }
    if (options.features) {
      this.addFeatures(Array.isArray(options.features) ? options.features : options.features.getArray());
    }
  }

  getFormat(): FeatureFormat | undefined {
    return this.format_;
  }

  getUrl(): string | UrlFunction | undefined {
    return this.url_;
  }

  /** Sets the `url`; needs a `format` (when no custom loader was set). */
  setUrl(url: string | UrlFunction): void {
    this.url_ = url;
    if (!this.format_) throw new Error('A `format` is required to load features from a `url`');
    this.setLoader(xhr(url, this.format_, {headers: this.headers_}));
  }

  setLoader(loader: FeatureLoader): void {
    this.loader_ = loader;
  }

  getLoader(): FeatureLoader | undefined {
    return this.loader_;
  }

  addFeature(feature: Feature): void {
    if (this.addFeatureInternal(feature)) this.changed();
  }

  addFeatures(features: Feature[]): void {
    let added = false;
    for (const feature of features) {
      added = this.addFeatureInternal(feature) || added;
    }
    if (added) this.changed();
  }

  private addFeatureInternal(feature: Feature): boolean {
    if (this.extents_.has(feature)) return false;
    const id = feature.getId();
    if (id !== undefined) {
      if (this.ids_.has(id)) return false;
      this.ids_.set(id, feature);
    }
    this.features_.push(feature);
    this.extents_.set(feature, {geometry: undefined, revision: -1, extent: createEmpty()});
    const onChange = () => {
      this.dispatchEvent(new VectorSourceEvent('changefeature', feature));
      this.changed();
    };
    this.featureListeners_.set(feature, onChange);
    feature.addEventListener('change', onChange);
    feature.addEventListener('propertychange', onChange);
    this.dispatchEvent(new VectorSourceEvent('addfeature', feature));
    return true;
  }

  /** Bounding box of the feature geometry, recomputed only when the geometry (revision) changed. */
  private extentOf(feature: Feature): Extent {
    const entry = this.extents_.get(feature)!;
    const geometry = feature.getGeometry();
    const revision = geometry ? geometry.getRevision() : -1;
    if (entry.geometry !== geometry || entry.revision !== revision) {
      entry.geometry = geometry;
      entry.revision = revision;
      entry.extent = geometry ? geometry.getExtent() : createEmpty();
    }
    return entry.extent;
  }

  removeFeature(feature: Feature): void {
    if (!this.extents_.has(feature)) return;
    this.features_.splice(this.features_.indexOf(feature), 1);
    this.removeFeatureInternal(feature);
    this.changed();
  }

  /** Removes many features at once: one pass over the collection and a single `change` event. */
  removeFeatures(features: Feature[]): void {
    const removed = new Set(features.filter((feature) => this.extents_.has(feature)));
    if (!removed.size) return;
    this.features_ = this.features_.filter((feature) => !removed.has(feature));
    for (const feature of removed) this.removeFeatureInternal(feature);
    this.changed();
  }

  private removeFeatureInternal(feature: Feature): void {
    this.extents_.delete(feature);
    const id = feature.getId();
    if (id !== undefined && this.ids_.get(id) === feature) this.ids_.delete(id);
    const l = this.featureListeners_.get(feature);
    if (l) {
      feature.removeEventListener('change', l);
      feature.removeEventListener('propertychange', l);
    }
    this.featureListeners_.delete(feature);
    this.dispatchEvent(new VectorSourceEvent('removefeature', feature));
  }

  /** Removes all features (loaded extents are kept, use `refresh()` to reload). */
  clear(_fast?: boolean): void {
    for (const [feature, l] of this.featureListeners_) {
      feature.removeEventListener('change', l);
      feature.removeEventListener('propertychange', l);
    }
    this.featureListeners_.clear();
    this.features_ = [];
    this.extents_.clear();
    this.ids_.clear();
    this.dispatchEvent(new VectorSourceEvent('clear'));
    this.changed();
  }

  hasFeature(feature: Feature): boolean {
    return this.extents_.has(feature);
  }

  isEmpty(): boolean {
    return this.features_.length === 0;
  }

  getFeatures(): Feature[] {
    return this.features_.slice();
  }

  getFeatureById(id: string | number): Feature | null {
    return this.ids_.get(id) ?? null;
  }

  /** Features whose bounding box intersects `extent`. */
  getFeaturesInExtent(extent: Extent, _projection?: Projection): Feature[] {
    const out: Feature[] = [];
    for (const feature of this.features_) {
      if (intersects(this.extentOf(feature), extent)) out.push(feature);
    }
    return out;
  }

  forEachFeature<T>(callback: (feature: Feature) => T | undefined): T | undefined {
    for (const feature of this.features_.slice()) {
      const r = callback(feature);
      if (r) return r;
    }
    return undefined;
  }

  forEachFeatureInExtent<T>(extent: Extent, callback: (feature: Feature) => T | undefined): T | undefined {
    for (const feature of this.getFeaturesInExtent(extent)) {
      const r = callback(feature);
      if (r) return r;
    }
    return undefined;
  }

  forEachFeatureIntersectingExtent<T>(extent: Extent, callback: (feature: Feature) => T | undefined): T | undefined {
    for (const feature of this.getFeaturesInExtent(extent)) {
      if (!feature.getGeometry()?.intersectsExtent(extent)) continue;
      const r = callback(feature);
      if (r) return r;
    }
    return undefined;
  }

  override getExtent(extent?: Extent): Extent {
    const result = extent ?? createEmpty();
    for (const feature of this.features_) extend(result, this.extentOf(feature));
    return result;
  }

  /**
   * Loads the features needed for `extent` according to the loading strategy. Already loaded extents are not
   * requested again. Resolves when all loads settled; failures are reported with `featuresloaderror`.
   */
  async loadFeatures(extent: Extent, resolution: number, projection: Projection): Promise<void> {
    if (!this.loader_) return;
    // never request beyond the valid area of the projection (world sized requests of root tiles)
    const requested = clampExtentToProjection(extent, projection);
    const extents = this.strategy_(requested, resolution, projection);
    await Promise.all(extents.map((e) => this.loadExtent(e, resolution, projection)));
  }

  private loadExtent(extent: Extent, resolution: number, projection: Projection): Promise<void> {
    for (const l of this.loaded_) {
      // a truncated load (server limit reached) only answers the identical extent, smaller extents must be requested
      if (containsExtent(l.extent, extent) && (!l.partial || equalExtent(l.extent, extent))) return l.promise;
    }
    // a recently failed extent is not requested again before `retryDelay` has passed
    const now = Date.now();
    this.failed_ = this.failed_.filter((f) => now - f.time < this.retryDelay_);
    if (this.failed_.some((f) => containsExtent(f.extent, extent))) return Promise.resolve();
    const entry: LoadedExtent = {extent, promise: Promise.resolve()};
    // registered before the loader runs: a loader may fail synchronously and unregister the extent
    this.loaded_.push(entry);
    entry.promise = new Promise<void>((resolve) => {
      let settled = false;
      this.dispatchEvent(new VectorSourceEvent('featuresloadstart'));
      const success = (features: Feature[] = []) => {
        if (settled) return;
        settled = true;
        this.dispatchEvent(new VectorSourceEvent('featuresloadend', undefined, features));
        resolve();
      };
      const failure = (error?: unknown) => {
        if (settled) return;
        settled = true;
        this.removeLoadedExtent(extent);
        this.failed_.push({extent, time: Date.now()});
        console.warn('VectorSource: loading features failed (not retried for ' + this.retryDelay_ / 1000 + ' s)', error);
        const evt = new VectorSourceEvent('featuresloaderror');
        (evt as any).error = error;
        this.dispatchEvent(evt);
        resolve();
      };
      try {
        const r = this.loader_!.call(this, extent, resolution, projection, success, failure);
        if (r && typeof (r as Promise<unknown>).then === 'function') {
          (r as Promise<Feature[] | void>).then((features) => {
            if (Array.isArray(features)) this.addFeatures(features);
            success(Array.isArray(features) ? features : []);
          }, failure);
        }
      } catch (e) {
        failure(e);
      }
    });
    return entry.promise;
  }

  /** Loaders call this when the response for `extent` was truncated, so finer extents are requested again. */
  markExtentPartial(extent: Extent): void {
    for (const l of this.loaded_) if (equalExtent(l.extent, extent)) l.partial = true;
  }

  removeLoadedExtent(extent: Extent): void {
    this.loaded_ = this.loaded_.filter((l) => l.extent !== extent && !(l.extent[0] === extent[0] && l.extent[1] === extent[1] && l.extent[2] === extent[2] && l.extent[3] === extent[3]));
  }

  /** Forgets loaded extents and features and requests data again on the next `loadFeatures`. */
  override refresh(): void {
    this.loaded_ = [];
    this.failed_ = [];
    this.clear(true);
    super.refresh();
  }
}
