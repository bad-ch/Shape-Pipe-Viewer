import Layer, {type Options as LayerOptions} from './Layer';
import type VectorTileSource from '../source/VectorTile';
import type Feature from '../Feature';
import type {DrapeRequest} from '../render/FrameState';
import type {Extent} from '../extent';
import {getCenter, isEmpty} from '../extent';
import {abortable} from '../net';
import {throwIfAborted, whenSourceReady, withGroupAlpha} from '../render/canvas';
import {renderFeatures, toStyleFunction} from '../render/canvasVector';
import {calculateSourceExtent, calculateSourceResolution} from '../render/reproject';
import {equivalent, getTransform} from '../proj';
import type Projection from '../proj/Projection';
import {createDefaultStyle, type StyleFunction, type StyleLike} from '../style/Style';

export type Options<S extends VectorTileSource = VectorTileSource> = LayerOptions<S> & {
  /** Layer style (function receives feature and resolution); `undefined` = default style, `null` = nothing is drawn. */
  style?: StyleLike | null;
  /** Ignored (no decluttering on draped layers). */
  declutter?: boolean | string;
  /** Ignored. */
  renderMode?: string;
  preload?: number;
  useInterimTilesOnError?: boolean;
  /** Max tiles composed for one request; coarser zoom levels are used beyond (default 36). */
  maxTiles?: number;
};

const transformedCache = new WeakMap<Feature[], Map<string, Feature[]>>();

/** Features of a tile in `target` projection (cached; the source features stay untouched). */
function featuresInProjection(features: Feature[], source: Projection, target: Projection): Feature[] {
  if (equivalent(source, target)) return features;
  let byProjection = transformedCache.get(features);
  if (!byProjection) transformedCache.set(features, (byProjection = new Map()));
  let result = byProjection.get(target.getCode());
  if (!result) {
    const tf = getTransform(source, target);
    result = features.map((f) => {
      const clone = f.clone();
      clone.getGeometry()?.applyTransform(tf);
      return clone;
    });
    byProjection.set(target.getCode(), result);
  }
  return result;
}

/** Polygon (in `target`) of a tile extent given in `source`, densified so that curved edges are followed. */
export function tileOutline(tileExtent: Extent, source: Projection, target: Projection, steps = 8): number[][] {
  const [x0, y0, x1, y1] = tileExtent;
  const corners = [[x0, y1], [x1, y1], [x1, y0], [x0, y0]];
  const points: number[][] = [];
  for (let i = 0; i < 4; ++i) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    for (let s = 0; s < steps; ++s) {
      points.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
    }
  }
  if (equivalent(source, target)) return points;
  const flat = getTransform(source, target)(points.flat(), undefined, 2);
  return points.map((_, i) => [flat[i * 2], flat[i * 2 + 1]]);
}

/** `spv/layer/VectorTile` – vector tiles rendered with the canvas renderer and draped on the terrain through `drawTo`. */
export default class VectorTileLayer<S extends VectorTileSource = VectorTileSource> extends Layer<S> {
  private style_: StyleLike | null = null;
  private styleFunction_: StyleFunction = toStyleFunction(undefined);
  private maxTiles_: number;
  private declutter_: boolean | string;

  constructor(options: Options<S> = {}) {
    super(options);
    this.on('propertychange', () => this.changed());
    this.maxTiles_ = options.maxTiles ?? 36;
    this.declutter_ = options.declutter ?? false;
    this.set('preload', options.preload ?? 0, true);
    this.set('useInterimTilesOnError', options.useInterimTilesOnError ?? true, true);
    this.setStyle(options.style);
  }

  getDeclutter(): boolean | string {
    return this.declutter_;
  }
  getPreload(): number {
    return this.get('preload');
  }
  setPreload(preload: number): void {
    this.set('preload', preload);
  }
  getUseInterimTilesOnError(): boolean {
    return this.get('useInterimTilesOnError');
  }
  setUseInterimTilesOnError(use: boolean): void {
    this.set('useInterimTilesOnError', use);
  }

  getStyle(): StyleLike | null {
    return this.style_;
  }

  getStyleFunction(): StyleFunction {
    return this.styleFunction_;
  }

  /** `undefined` resets to the default style, `null` disables rendering. */
  setStyle(style: StyleLike | null | undefined): void {
    this.style_ = style === undefined ? createDefaultStyle() : style;
    this.styleFunction_ = toStyleFunction(this.style_);
    this.changed();
  }

  override isDrapeable(): boolean {
    return true;
  }

  override async drawTo(request: DrapeRequest): Promise<void> {
    const source = this.getSource();
    const {ctx, extent, projection, width, height, resolution, signal} = request;
    if (!source || !this.style_ || !(await whenSourceReady(source, signal))) return;
    throwIfAborted(signal);

    const sourceProjection = source.getProjection() ?? projection;
    const same = equivalent(sourceProjection, projection);
    const sourceExtent = same ? extent : calculateSourceExtent(extent, projection, sourceProjection);
    if (isEmpty(sourceExtent)) return;
    const sourceResolution = same ? resolution : calculateSourceResolution(sourceProjection, projection, getCenter(extent), resolution);
    const grid = source.getTileGridForProjection(sourceProjection);
    const pixelRatio = request.pixelRatio ?? 1;

    let z = grid.getZForResolution(sourceResolution, source.zDirection);
    let range = grid.getTileRangeForExtentAndZ(sourceExtent, z);
    while (range.getWidth() * range.getHeight() > this.maxTiles_ && z > grid.getMinZoom()) {
      range = grid.getTileRangeForExtentAndZ(sourceExtent, --z);
    }
    const full = grid.getFullTileRange(z);
    if (full) {
      // tiles outside of the grid are not wrapped (their features would be placed in the wrong world copy)
      range.minY = Math.max(range.minY, full.minY);
      range.maxY = Math.min(range.maxY, full.maxY);
      range.minX = Math.max(range.minX, full.minX);
      range.maxX = Math.min(range.maxX, full.maxX);
    }

    const jobs: Array<{extent: Extent; features: Promise<Feature[]>}> = [];
    for (let x = range.minX; x <= range.maxX; ++x) {
      for (let y = range.minY; y <= range.maxY; ++y) {
        const coord = [z, x, y];
        const tileExtent = grid.getTileCoordExtent(coord);
        jobs.push({extent: tileExtent, features: source.loadVectorTile(coord, sourceProjection, signal)});
      }
    }
    const loaded = await abortable(Promise.all(jobs.map((j) => j.features)), signal);
    throwIfAborted(signal);

    const styleResolution = resolution * pixelRatio;
    const sx = width / (extent[2] - extent[0]);
    const sy = height / (extent[3] - extent[1]);
    withGroupAlpha(ctx, width, height, (c) => {
      jobs.forEach((job, i) => {
        const features = featuresInProjection(loaded[i], sourceProjection, projection);
        if (!features.length) return;
        // tiles overlap by their buffer, so every tile is clipped to its own outline
        c.save();
        c.beginPath();
        tileOutline(job.extent, sourceProjection, projection).forEach((p, k) => {
          const px = (p[0] - extent[0]) * sx;
          const py = (extent[3] - p[1]) * sy;
          if (k === 0) c.moveTo(px, py);
          else c.lineTo(px, py);
        });
        c.closePath();
        c.clip();
        renderFeatures(c, features, {extent, width, height, resolution: styleResolution, pixelRatio, style: this.styleFunction_});
        c.restore();
      });
    });
  }
}
