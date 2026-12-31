import type Feature from '../Feature';
import type FontIcon from './FontIcon';

export type ColorLike = string | number[] | CanvasGradient | CanvasPattern;

export type FillOptions = {color?: ColorLike};
export class Fill {
  private color_: ColorLike | null;
  constructor(options: FillOptions = {}) {
    this.color_ = options.color ?? null;
  }
  getColor(): ColorLike | null {
    return this.color_;
  }
  setColor(c: ColorLike | null): void {
    this.color_ = c;
  }
  clone(): Fill {
    return new Fill({color: this.color_ ?? undefined});
  }
}

export type StrokeOptions = {
  color?: ColorLike;
  width?: number;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  lineDash?: number[];
  lineDashOffset?: number;
  miterLimit?: number;
};
export class Stroke {
  private color_: ColorLike | undefined;
  private width_: number | undefined;
  private lineCap_: CanvasLineCap | undefined;
  private lineJoin_: CanvasLineJoin | undefined;
  private lineDash_: number[] | null;
  private lineDashOffset_: number | undefined;
  private miterLimit_: number | undefined;
  constructor(options: StrokeOptions = {}) {
    this.color_ = options.color;
    this.width_ = options.width;
    this.lineCap_ = options.lineCap;
    this.lineJoin_ = options.lineJoin;
    this.lineDash_ = options.lineDash ?? null;
    this.lineDashOffset_ = options.lineDashOffset;
    this.miterLimit_ = options.miterLimit;
  }
  getColor(): ColorLike | undefined {
    return this.color_;
  }
  getWidth(): number | undefined {
    return this.width_;
  }
  getLineCap(): CanvasLineCap | undefined {
    return this.lineCap_;
  }
  getLineJoin(): CanvasLineJoin | undefined {
    return this.lineJoin_;
  }
  getLineDash(): number[] | null {
    return this.lineDash_;
  }
  getLineDashOffset(): number | undefined {
    return this.lineDashOffset_;
  }
  getMiterLimit(): number | undefined {
    return this.miterLimit_;
  }
  setColor(c: ColorLike | undefined): void {
    this.color_ = c;
  }
  setWidth(w: number | undefined): void {
    this.width_ = w;
  }
}

export type CircleOptions = {radius: number; fill?: Fill; stroke?: Stroke};
/** `spv/style/Circle` – point symbol. */
export class CircleStyle {
  private radius_: number;
  private fill_: Fill | null;
  private stroke_: Stroke | null;
  constructor(options: CircleOptions) {
    this.radius_ = options.radius;
    this.fill_ = options.fill ?? null;
    this.stroke_ = options.stroke ?? null;
  }
  getRadius(): number {
    return this.radius_;
  }
  getFill(): Fill | null {
    return this.fill_;
  }
  getStroke(): Stroke | null {
    return this.stroke_;
  }
}

export type StyleOptions = {
  fill?: Fill;
  stroke?: Stroke;
  image?: CircleStyle | FontIcon;
  zIndex?: number;
};

/** `spv/style/Style` (fill, stroke, circle or font icon image, zIndex). */
export default class Style {
  private fill_: Fill | null;
  private stroke_: Stroke | null;
  private image_: CircleStyle | FontIcon | null;
  private zIndex_: number | undefined;
  constructor(options: StyleOptions = {}) {
    this.fill_ = options.fill ?? null;
    this.stroke_ = options.stroke ?? null;
    this.image_ = options.image ?? null;
    this.zIndex_ = options.zIndex;
  }
  getFill(): Fill | null {
    return this.fill_;
  }
  setFill(f: Fill | null): void {
    this.fill_ = f;
  }
  getStroke(): Stroke | null {
    return this.stroke_;
  }
  setStroke(s: Stroke | null): void {
    this.stroke_ = s;
  }
  getImage(): CircleStyle | FontIcon | null {
    return this.image_;
  }
  setImage(i: CircleStyle | FontIcon | null): void {
    this.image_ = i;
  }
  getZIndex(): number | undefined {
    return this.zIndex_;
  }
  setZIndex(z: number | undefined): void {
    this.zIndex_ = z;
  }
}

export type StyleFunction = (feature: Feature | any, resolution: number) => Style | Style[] | void | null;
export type StyleLike = Style | Style[] | StyleFunction;

export function createDefaultStyle(): Style[] {
  const fill = new Fill({color: 'rgba(255,255,255,0.4)'});
  const stroke = new Stroke({color: '#3399CC', width: 1.25});
  return [new Style({image: new CircleStyle({fill, stroke, radius: 5}), fill, stroke})];
}

export {Style};
