import * as THREE from 'three';
import ModelLayer, {type Options as ModelOptions} from './Model';
import type {Options as LayerOptions} from './Layer';
import type {Extent} from '../extent';
import type SpvMap from '../Map';
import type {FrameState} from '../render/FrameState';
import {getUnitsPerMeter, transform} from '../proj';

export type Options = LayerOptions &
  Pick<ModelOptions, 'heading' | 'scale' | 'excavate' | 'walls' | 'wallColor' | 'excavationResolution'> & {
    /**
     * `[x, y]` or `[x, y, height]` of the model (view projection, metres above sea level). Without it the georeference of
     * the file is used, else the view centre. Without a height the model stands on the terrain.
     */
    position?: number[];
    /**
     * What goes to `position`: `'origin'` the origin of the file, `'center'` the middle of the model's footprint.
     * `'auto'` (default) takes the origin unless the model is more than 10 km away from it.
     */
    anchor?: 'auto' | 'origin' | 'center';
  };

/** Georeference of a model file. */
export type ModelSite = {
  latitude: number;
  longitude: number;
  /** Metres above sea level; without it the model stands on the terrain. */
  height?: number;
  /** Metres above the terrain, when there is no `height`. */
  heightAboveGround?: number;
};

/** Above this distance (metres) between the origin of the file and the model, `'auto'` anchors at the model. */
const MAX_ORIGIN_DISTANCE = 10_000;

/**
 * Base of the layers which show a model file from a source (3D specific): places the model by the options, else by the
 * georeference of the file, and keeps it on the terrain. `excavate` is `false` by default.
 */
export default abstract class SiteModelLayer extends ModelLayer {
  private requestedPosition_: number[] | undefined;
  private requestedHeading_: number | undefined;
  private anchor_: 'auto' | 'origin' | 'center';
  private placed_ = false;
  private followTerrain_ = false;
  private heightAboveGround_ = 0;

  constructor(options: Options) {
    const {position, anchor, ...rest} = options;
    super({...rest, excavate: options.excavate ?? false, position: [position?.[0] ?? 0, position?.[1] ?? 0, position?.[2] ?? 0]});
    this.requestedPosition_ = position?.slice();
    this.requestedHeading_ = options.heading;
    this.anchor_ = anchor ?? 'auto';
  }

  /** The georeference of the shown file, `null` if it has none, `undefined` while no model is shown. */
  protected abstract getSite_(): ModelSite | null | undefined;

  /** Box of the model in the frame of the layer (metres, Y up, heading and scale not applied); empty without a model. */
  protected abstract localBox_(): THREE.Box3;

  /** True while the file is read and parsed. */
  isLoading(): boolean {
    return this.getSourceState() === 'loading';
  }

  /** Ground extent of the model in the view projection; `null` until it is loaded and placed. */
  getBoundingExtent(): Extent | null {
    const map = this.map_;
    if (!map || !this.placed_) return null;
    const box = this.localBox_();
    if (box.isEmpty()) return null;
    const position = this.getPosition();
    const k = getUnitsPerMeter(map.getView().getProjection(), position) * this.getScale();
    const sin = Math.sin(this.getHeading());
    const cos = Math.cos(this.getHeading());
    const extent: Extent = [Infinity, Infinity, -Infinity, -Infinity];
    for (const east of [box.min.x, box.max.x]) {
      for (const north of [-box.max.z, -box.min.z]) {
        const x = position[0] + (east * cos + north * sin) * k;
        const y = position[1] + (north * cos - east * sin) * k;
        extent[0] = Math.min(extent[0], x);
        extent[1] = Math.min(extent[1], y);
        extent[2] = Math.max(extent[2], x);
        extent[3] = Math.max(extent[3], y);
      }
    }
    return extent;
  }

  override followsTerrain(): boolean {
    return this.followTerrain_;
  }

  override setPosition(position: number[]): void {
    // an explicit height ends following the terrain
    this.followTerrain_ = false;
    this.placed_ = true;
    super.setPosition(position);
  }

  override attachToScene(map: SpvMap): void {
    super.attachToScene(map);
    this.resolvePosition_();
  }

  override renderScene(frameState: FrameState): void {
    this.resolvePosition_();
    if (this.followTerrain_) {
      const position = this.getPosition();
      const ground = frameState.map.getElevation(position);
      const height = ground === undefined ? undefined : ground + this.heightAboveGround_;
      if (height !== undefined && Math.abs(height - position[2]) > 0.01) super.setPosition([position[0], position[1], height]);
    }
    super.renderScene(frameState);
  }

  /**
   * Anchors and places the object of a newly read file. `localBox_` and `getSite_` must describe it already.
   * `replaced`: the layer showed another file before. `heading`: of the file, unless one was given as option.
   */
  protected showModel_(object: THREE.Object3D, replaced: boolean, heading: number): void {
    const center = this.localBox_().getCenter(new THREE.Vector3());
    const atCenter = this.anchor_ === 'center' || (this.anchor_ === 'auto' && center.length() > MAX_ORIGIN_DISTANCE);
    if (atCenter) object.position.sub(new THREE.Vector3(center.x, 0, center.z));

    // a new file in the same layer gets its own georeference
    if (replaced || !this.requestedPosition_) this.placed_ = false;
    if (this.requestedHeading_ === undefined) this.setHeading(heading);
    this.setModel(object);
    this.resolvePosition_();
  }

  /** Once model and map are known: from the options, else from the file, else the view centre. */
  private resolvePosition_(): void {
    const map = this.map_;
    if (this.placed_ || !map || !map.getView().isDef()) return;
    const site = this.getSite_();
    if (site === undefined) return;
    const view = map.getView();
    const requested = this.requestedPosition_;
    const xy = requested ?? (site ? transform([site.longitude, site.latitude], 'EPSG:4326', view.getProjection()) : view.getCenter()!);
    const height = requested ? requested[2] : site?.height;
    const above = requested ? 0 : (site?.heightAboveGround ?? 0);
    this.setPosition([xy[0], xy[1], height ?? (map.getElevation(xy) ?? 0) + above]);
    this.heightAboveGround_ = above;
    this.followTerrain_ = height === undefined;
  }
}
