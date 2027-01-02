import Layer, {type Options as LayerOptions} from './Layer';
import {loadForDrape} from './Vector';
import type Feature from '../Feature';
import type VectorSource from '../source/Vector';
import type {DrapeRequest, ViewState} from '../render/FrameState';
import {createCanvas, createContext, throwIfAborted, whenSourceReady, type Canvas} from '../render/canvas';
import {MultiPoint, Point} from '../geom/geometries';
import {buffer} from '../extent';
import {clamp, snapResolution} from '../math';

export type WeightFunction = (feature: Feature) => number;

export type Options<S extends VectorSource = VectorSource> = LayerOptions<S> & {
  /** Colours from low to high density (default blue, cyan, lime, yellow, red). */
  gradient?: string[];
  /** Radius of the spot of a point in px (default 8). */
  radius?: number;
  /** Width of the soft border around it in px (default 15). */
  blur?: number;
  /** Weight 0..1 of a feature: the name of a property or a function (default `'weight'`; without a value 1). */
  weight?: string | WeightFunction;
};

const DEFAULT_GRADIENT = ['#00f', '#0ff', '#0f0', '#ff0', '#f00'];
const SPRITE_SIZE = 64;

/** Replaces the accumulated alpha of RGBA pixels by the colour of `palette` (256 RGBA entries) at that value. */
export function colorize(data: Uint8ClampedArray, palette: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (!alpha) continue;
    const p = alpha * 4;
    data[i] = palette[p];
    data[i + 1] = palette[p + 1];
    data[i + 2] = palette[p + 2];
    data[i + 3] = (alpha * palette[p + 3]) / 255;
  }
}

function createPalette(gradient: string[]): Uint8ClampedArray {
  const ctx = createContext(createCanvas(1, 256));
  const ramp = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.forEach((color, i) => ramp.addColorStop(i / Math.max(1, gradient.length - 1), color));
  ctx.fillStyle = ramp;
  ctx.fillRect(0, 0, 1, 256);
  return ctx.getImageData(0, 0, 1, 256).data;
}

/** The spot of one point: opaque in the middle, fading out over the share `soft` of its radius. */
function createSprite(soft: number): Canvas {
  const canvas = createCanvas(SPRITE_SIZE, SPRITE_SIZE);
  const ctx = createContext(canvas);
  const c = SPRITE_SIZE / 2;
  const fade = ctx.createRadialGradient(c, c, 0, c, c, c);
  const hard = clamp(1 - soft, 0, 0.99);
  // smooth (cosine) falloff
  for (let i = 0; i <= 8; ++i) fade.addColorStop(hard + (1 - hard) * (i / 8), `rgba(0,0,0,${(1 + Math.cos((Math.PI * i) / 8)) / 2})`);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  return canvas;
}

/**
 * `spv/layer/Heatmap` – the density of the points of any vector source, draped on the terrain. Only `Point` and
 * `MultiPoint` geometries count.
 *
 * `radius` and `blur` are screen px at the view centre (in half zoom steps). All terrain tiles use the same size in
 * map units, so that the heat map has no seams between tiles of different detail.
 */
export default class HeatmapLayer<S extends VectorSource = VectorSource> extends Layer<S> {
  private weight_: WeightFunction;
  private viewResolution_: number | undefined;
  private palette_: Uint8ClampedArray | null = null;
  private sprite_: Canvas | null = null;

  constructor(options: Options<S> = {}) {
    super(options);
    this.set('gradient', options.gradient ?? DEFAULT_GRADIENT);
    this.set('radius', options.radius ?? 8);
    this.set('blur', options.blur ?? 15);
    const weight = options.weight ?? 'weight';
    this.weight_ = typeof weight === 'function' ? weight : (feature) => feature.get(weight) ?? 1;
    this.on('propertychange', () => {
      this.palette_ = null;
      this.sprite_ = null;
      this.changed();
    });
  }

  getGradient(): string[] {
    return this.get('gradient');
  }
  setGradient(gradient: string[]): void {
    this.set('gradient', gradient);
  }
  getRadius(): number {
    return this.get('radius');
  }
  setRadius(radius: number): void {
    this.set('radius', radius);
  }
  getBlur(): number {
    return this.get('blur');
  }
  setBlur(blur: number): void {
    this.set('blur', blur);
  }

  override isDrapeable(): boolean {
    return true;
  }

  override prepareFrame(viewState: ViewState): void {
    super.prepareFrame(viewState);
    const resolution = snapResolution(viewState.resolution);
    if (resolution === this.viewResolution_) return;
    this.viewResolution_ = resolution;
    this.changed();
  }

  override async drawTo(request: DrapeRequest): Promise<void> {
    const source = this.getSource();
    const {ctx, extent, width, height, resolution, signal} = request;
    if (!source || !(await whenSourceReady(source, signal))) return;
    throwIfAborted(signal);
    const radius = this.getRadius();
    const blur = this.getBlur();
    // how far a point reaches, in map units
    const reach = (radius + blur) * (this.viewResolution_ ?? resolution);
    if (!(reach > 0)) return;
    const loadExtent = buffer(extent, reach);
    await loadForDrape(source, loadExtent, request);
    const features = source.getFeaturesInExtent(loadExtent);
    if (!features.length) return;

    const sprite = (this.sprite_ ??= createSprite(blur / (radius + blur)));
    const heat = createContext(createCanvas(width, height));
    // the alpha of overlapping spots adds up
    heat.globalCompositeOperation = 'lighter';
    const size = reach / resolution;
    const sx = width / (extent[2] - extent[0]);
    const sy = height / (extent[3] - extent[1]);
    for (const feature of features) {
      const geometry = feature.getGeometry();
      const points = geometry instanceof Point ? [geometry.getCoordinates()] : geometry instanceof MultiPoint ? geometry.getCoordinates() : [];
      const weight = clamp(this.weight_(feature), 0, 1);
      if (!(weight > 0)) continue;
      heat.globalAlpha = weight;
      for (const c of points) {
        heat.drawImage(sprite as CanvasImageSource, (c[0] - extent[0]) * sx - size, (extent[3] - c[1]) * sy - size, 2 * size, 2 * size);
      }
    }
    const image = heat.getImageData(0, 0, width, height);
    colorize(image.data, (this.palette_ ??= createPalette(this.getGradient())));
    heat.putImageData(image, 0, 0);
    // drawImage, unlike putImageData, respects the layer opacity and the clip of the compositor
    ctx.drawImage(heat.canvas as CanvasImageSource, 0, 0, width, height);
  }
}
