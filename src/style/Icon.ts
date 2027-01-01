import FontIcon from './FontIcon';

export type IconOptions = {
  /** The decoded picture. */
  img: CanvasImageSource;
  /** Size on screen in CSS px. */
  width: number;
  height: number;
  /** Point of the picture that sits on the coordinate, as fractions from the top left (default `[0.5, 0.5]`). */
  anchor?: [number, number];
  /** Radians, clockwise. */
  rotation?: number;
  /** Icons with the same key look alike and share a texture in 3D layers. Default: one per instance. */
  key?: string;
};

let count = 0;

/**
 * `spv/style/Icon` – a picture as point symbol. It is drawn like a {@link FontIcon} (which it extends), flat on draped
 * layers and standing on its coordinate in a `Vector3DLayer`.
 */
export default class Icon extends FontIcon {
  private img_: CanvasImageSource;
  private width_: number;
  private height_: number;
  private key_: string;

  constructor(options: IconOptions) {
    const {width, height} = options;
    const size = Math.max(width, height, 1);
    const [ax, ay] = options.anchor ?? [0.5, 0.5];
    // the anchor of the square which `draw` centres the picture in
    super({glyph: '', font: 'sans-serif', size, anchor: [(size - width) / 2 / size + (ax * width) / size, (size - height) / 2 / size + (ay * height) / size], rotationZ: options.rotation});
    this.img_ = options.img;
    this.width_ = width;
    this.height_ = height;
    this.key_ = options.key ?? `icon-${++count}`;
  }

  getImage(): CanvasImageSource {
    return this.img_;
  }

  override getAppearanceKey(): string {
    return this.key_;
  }

  override draw(ctx: CanvasRenderingContext2D, px: number): void {
    const scale = px / this.getSize();
    const width = this.width_ * scale;
    const height = this.height_ * scale;
    ctx.drawImage(this.img_, (px - width) / 2, (px - height) / 2, width, height);
  }
}
