import Layer, {type Options as LayerOptions} from './Layer';
import type ImageSource from '../source/Image';
import type {DrapeRequest} from '../render/FrameState';
import {throwIfAborted, whenSourceReady, withGroupAlpha} from '../render/canvas';
import {calculateSourceExtent, calculateSourceResolution, drawImageToExtent, reproject} from '../render/reproject';
import {equivalent} from '../proj';
import {getCenter, isEmpty} from '../extent';
import {clampExtentToProjection} from '../source/common';

export type Options<S extends ImageSource = ImageSource> = LayerOptions<S>;

/** `spv/layer/Image` – single image layer (e.g. `ImageWMS`, `OGCMap`), draped on the terrain through `drawTo`. */
export default class ImageLayer<S extends ImageSource = ImageSource> extends Layer<S> {
  constructor(options: Options<S> = {}) {
    super(options);
    this.on('propertychange', () => this.changed());
  }

  override isDrapeable(): boolean {
    return true;
  }

  override async drawTo(request: DrapeRequest): Promise<void> {
    const source = this.getSource();
    const {ctx, extent, projection, width, height, signal} = request;
    if (!source || !(await whenSourceReady(source, signal))) return;
    throwIfAborted(signal);

    const sourceProjection = source.getProjection() ?? projection;
    const same = equivalent(sourceProjection, projection);
    const pixelRatio = request.pixelRatio ?? 1;
    const requestExtent = same ? clampExtentToProjection(extent, projection) : calculateSourceExtent(extent, projection, sourceProjection);
    if (isEmpty(requestExtent)) return;
    const resolution = (same ? request.resolution : calculateSourceResolution(sourceProjection, projection, getCenter(extent), request.resolution)) * pixelRatio;
    const result = await source.getImageWithExtent(requestExtent, resolution, pixelRatio, sourceProjection, signal);
    throwIfAborted(signal);
    if (!result) return;
    const interpolate = source.getInterpolate();
    withGroupAlpha(ctx, width, height, (c) => {
      if (same) {
        drawImageToExtent(c, result.image, result.extent, extent, width, height, {interpolate, snap: false});
      } else {
        reproject(c, {image: result.image, extent: result.extent, projection: sourceProjection}, {extent, width, height, projection}, {interpolate});
      }
    });
  }
}
