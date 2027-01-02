import VectorSource, {type Options as VectorOptions} from './Vector';
import type {Attribution} from './Source';
import Feature from '../Feature';
import {Point} from '../geom/geometries';
import type {Coordinate, Extent} from '../extent';
import type Projection from '../proj/Projection';
import type {ViewState} from '../render/FrameState';
import {clamp, snapResolution} from '../math';

export type Options = Pick<VectorOptions, 'attributions' | 'wrapX'> & {
  /** The source whose point features are clustered. */
  source?: VectorSource;
  /** Points closer than this many px to each other form a cluster (default 20). */
  distance?: number;
  /** Minimum distance in px between clusters (default 0); at most `distance`. */
  minDistance?: number;
  /** The point by which a feature is clustered, or `null` to leave it out. Default: its geometry if that is a `Point`. */
  geometryFunction?: (feature: Feature) => Point | null;
  /** Builds the feature of a cluster. Default: a point feature with the property `features`. */
  createCluster?: (point: Point, features: Feature[]) => Feature;
};

const pointOf = (feature: Feature): Point | null => {
  const geometry = feature.getGeometry();
  return geometry instanceof Point ? geometry : null;
};

/**
 * `spv/source/Cluster` – groups the point features of another vector source by their distance on screen. Every feature
 * of this source is a point with the clustered features in its property `features`, also a cluster of one. It is a
 * `VectorSource`, so it can be used wherever the wrapped source could (`VectorLayer`, `Vector3DLayer`).
 *
 * On a map the clusters follow the zoom of the view (in half zoom steps), not the resolutions at which the terrain
 * tiles load the data. Without a map they follow the resolution of `loadFeatures` or `setResolution`.
 */
export default class Cluster extends VectorSource {
  private source_: VectorSource | null = null;
  private distance_: number;
  private minDistance_: number;
  private resolution_: number | undefined;
  /** A map sets the resolution: those of `loadFeatures` (drape tiles) are ignored then. */
  private followsView_ = false;
  private geometryFunction_: (feature: Feature) => Point | null;
  private createCluster_: ((point: Point, features: Feature[]) => Feature) | undefined;
  private sourceListener_ = () => this.refresh();

  constructor(options: Options = {}) {
    super({attributions: options.attributions, wrapX: options.wrapX, progressive: options.source?.progressive});
    this.distance_ = options.distance ?? 20;
    this.minDistance_ = options.minDistance ?? 0;
    this.geometryFunction_ = options.geometryFunction ?? pointOf;
    this.createCluster_ = options.createCluster;
    this.setSource(options.source ?? null);
  }

  getSource(): VectorSource | null {
    return this.source_;
  }

  setSource(source: VectorSource | null): void {
    this.source_?.removeEventListener('change', this.sourceListener_);
    this.source_ = source;
    source?.addEventListener('change', this.sourceListener_);
    this.refresh();
  }

  getDistance(): number {
    return this.distance_;
  }

  setDistance(distance: number): void {
    this.distance_ = distance;
    this.refresh();
  }

  getMinDistance(): number {
    return this.minDistance_;
  }

  setMinDistance(minDistance: number): void {
    this.minDistance_ = minDistance;
    this.refresh();
  }

  getResolution(): number | undefined {
    return this.resolution_;
  }

  /** Clusters for `resolution` (map units per px). */
  setResolution(resolution: number): void {
    if (resolution === this.resolution_) return;
    this.resolution_ = resolution;
    this.refresh();
  }

  override prepareFrame(viewState: ViewState): void {
    this.source_?.prepareFrame(viewState);
    this.followsView_ = true;
    this.setResolution(snapResolution(viewState.resolution));
  }

  override getAttributions(): Attribution | null {
    return super.getAttributions() ?? this.source_?.getAttributions() ?? null;
  }

  /** Loads the wrapped source. */
  override async loadFeatures(extent: Extent, resolution: number, projection: Projection): Promise<void> {
    if (!this.followsView_) this.setResolution(resolution);
    await this.source_?.loadFeatures(extent, resolution, projection);
  }

  /** Clusters the features of the wrapped source again; it does not reload them. */
  override refresh(): void {
    const clusters = this.cluster_();
    if (!this.isEmpty()) this.clear();
    this.addFeatures(clusters);
  }

  private cluster_(): Feature[] {
    const resolution = this.resolution_;
    if (resolution === undefined || !this.source_) return [];
    const radius = this.distance_ * resolution;
    // neighbours are looked up in a grid of cells as large as the search radius
    const size = radius > 0 ? radius : 1;
    const cellOf = (value: number) => Math.floor(value / size);
    type Entry = {feature: Feature; coordinate: Coordinate; taken: boolean};
    const entries: Entry[] = [];
    const grid = new Map<string, Entry[]>();
    for (const feature of this.source_.getFeatures()) {
      const coordinate = this.geometryFunction_(feature)?.getCoordinates();
      if (!coordinate) continue;
      const entry = {feature, coordinate, taken: false};
      entries.push(entry);
      const key = `${cellOf(coordinate[0])},${cellOf(coordinate[1])}`;
      const cell = grid.get(key);
      if (cell) cell.push(entry);
      else grid.set(key, [entry]);
    }
    const ratio = this.distance_ > 0 ? clamp(this.minDistance_ / this.distance_, 0, 1) : 0;
    const clusters: Feature[] = [];
    for (const seed of entries) {
      if (seed.taken) continue;
      const [x, y] = seed.coordinate;
      const features: Feature[] = [];
      let sumX = 0;
      let sumY = 0;
      for (let i = cellOf(x - radius); i <= cellOf(x + radius); ++i) {
        for (let j = cellOf(y - radius); j <= cellOf(y + radius); ++j) {
          for (const entry of grid.get(`${i},${j}`) ?? []) {
            if (entry.taken || Math.abs(entry.coordinate[0] - x) > radius || Math.abs(entry.coordinate[1] - y) > radius) continue;
            entry.taken = true;
            features.push(entry.feature);
            sumX += entry.coordinate[0];
            sumY += entry.coordinate[1];
          }
        }
      }
      // between the centroid and the seed: the higher `minDistance`, the closer to the seed
      const point = new Point([(sumX / features.length) * (1 - ratio) + x * ratio, (sumY / features.length) * (1 - ratio) + y * ratio]);
      clusters.push(this.createCluster_ ? this.createCluster_(point, features) : new Feature({geometry: point, features}));
    }
    return clusters;
  }
}
