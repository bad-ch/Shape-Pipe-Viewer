import Layer, {type Options as LayerOptions} from './Layer';
import type VectorSource from '../source/Vector';
import type {DrapeRequest} from '../render/FrameState';
import {abortable} from '../net';
import {throwIfAborted, whenSourceReady, withGroupAlpha} from '../render/canvas';
import {renderFeatures, toStyleFunction} from '../render/canvasVector';
import {buffer, type Extent} from '../extent';
import {createDefaultStyle, type StyleFunction, type StyleLike} from '../style/Style';

export type Options<S extends VectorSource = VectorSource> = LayerOptions<S> & {
  /** Layer style; `undefined` = default style, `null` = nothing is drawn. */
  style?: StyleLike | null;
  /** Extent buffer in px so that features outside the drawn extent still contribute symbols/strokes (default 100). */
  renderBuffer?: number;
  /** Ignored (no decluttering on draped layers). */
  declutter?: boolean | string;
  /** Ignored. */
  updateWhileAnimating?: boolean;
  /** Ignored. */
  updateWhileInteracting?: boolean;
};

/** Splits `extent` into the cells of a power-of-two grid (cell size >= extent size, so at most 2×2 cells). */
export function snapCells(extent: Extent): Extent[] {
  const size = Math.max(extent[2] - extent[0], extent[3] - extent[1]);
  if (!(size > 0) || !Number.isFinite(size)) return [extent];
  const cell = 2 ** Math.ceil(Math.log2(size));
  const cells: Extent[] = [];
  for (let x = Math.floor(extent[0] / cell); x * cell < extent[2]; ++x) {
    for (let y = Math.floor(extent[1] / cell); y * cell < extent[3]; ++y) {
      cells.push([x * cell, y * cell, (x + 1) * cell, (y + 1) * cell]);
    }
  }
  return cells;
}

/** Loads what `source` has in `extent` for a drape tile; a progressive source is not waited for. */
export async function loadForDrape(source: VectorSource, extent: Extent, request: DrapeRequest): Promise<void> {
  const {projection, signal} = request;
  // sources load fixed grid cells around the extent so that neighbouring drape tiles share the requests
  const resolution = request.resolution * (request.pixelRatio ?? 1);
  const loading = Promise.all(snapCells(extent).map((cell) => source.loadFeatures(cell, resolution, projection)));
  // a progressive source reports new features with `change`, upon which the layer is drawn again
  if (source.progressive) void loading;
  else await abortable(loading, signal);
  throwIfAborted(signal);
}

/** `spv/layer/Vector` – features drawn with the canvas renderer and draped on the terrain through `drawTo`. */
export default class VectorLayer<S extends VectorSource = VectorSource> extends Layer<S> {
  private style_: StyleLike | null = null;
  private styleFunction_: StyleFunction = toStyleFunction(undefined);
  private renderBuffer_: number;
  private declutter_: boolean | string;

  constructor(options: Options<S> = {}) {
    super(options);
    this.on('propertychange', () => this.changed());
    this.renderBuffer_ = options.renderBuffer !== undefined ? options.renderBuffer : 100;
    this.declutter_ = options.declutter ?? false;
    this.setStyle(options.style);
  }

  getRenderBuffer(): number {
    return this.renderBuffer_;
  }

  getDeclutter(): boolean | string {
    return this.declutter_;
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
    const {ctx, extent, width, height, resolution, signal} = request;
    if (!source || !this.style_ || !(await whenSourceReady(source, signal))) return;
    throwIfAborted(signal);
    const pixelRatio = request.pixelRatio ?? 1;
    const loadExtent = buffer(extent, this.renderBuffer_ * resolution);
    await loadForDrape(source, loadExtent, request);
    const features = source.getFeaturesInExtent(loadExtent);
    if (!features.length) return;
    withGroupAlpha(ctx, width, height, (c) => {
      renderFeatures(c, features, {extent, width, height, resolution: resolution * pixelRatio, pixelRatio, style: this.styleFunction_});
    });
  }
}
