import type {ColorLike, Fill, Stroke} from './Style';

export type FontIconOptions = {
  /** Character(s) of the font, or a ligature name such as `'home'` for Material Symbols. */
  glyph: string;
  /** CSS font family, e.g. `"'Material Symbols Outlined'"`. Web fonts are declared by the application (`@font-face`). */
  font: string;
  fontWeight?: string | number;
  /** Edge length of the icon in CSS px, on screen at every zoom (default 32). */
  size?: number;
  /** Glyph colour (default `'#222'`). */
  color?: ColorLike;
  /** Disc behind the glyph. */
  background?: Fill;
  /** Outline of the disc; without a disc a halo around the glyph. */
  stroke?: Stroke;
  /** Point of the icon that sits on the coordinate, as fractions from the top left (default `[0.5, 1]`: bottom centre). */
  anchor?: [number, number];
  /**
   * Radians, about the anchor. With all zero the icon stands upright on the ground, facing south.
   * X: tips the top backwards (north); `Math.PI / 2` lays the icon flat, face up.
   */
  rotationX?: number;
  /** Rolls the icon in its own plane, clockwise seen from the front. */
  rotationY?: number;
  /** Turns the icon about the vertical, clockwise seen from above. */
  rotationZ?: number;
  /**
   * `true`: the icon is fixed to the map and `rotationZ` is measured from north, like a road sign. `false` (default):
   * it follows the heading of the view and keeps facing the viewer.
   */
  rotateWithView?: boolean;
  /** `true`: the rotations are relative to the slope of the terrain instead of the horizontal, for icons lying on it. */
  alignToGround?: boolean;
  /** Metres between the coordinate and the anchor (default 0), e.g. to let an icon float above the ground. */
  heightOffset?: number;
};

/**
 * `spv/style/FontIcon` (3D specific) – a point symbol taken from a symbol font. `Vector3DLayer` renders it as a plane
 * standing on its coordinate; draped layers paint it flat (only `rotationZ` applies).
 */
export default class FontIcon {
  private options_: FontIconOptions;

  constructor(options: FontIconOptions) {
    this.options_ = {...options};
  }

  getGlyph(): string {
    return this.options_.glyph;
  }
  getSize(): number {
    return this.options_.size ?? 32;
  }
  getAnchor(): [number, number] {
    return this.options_.anchor ?? [0.5, 1];
  }
  /** `[x, y, z]` in radians. */
  getRotation(): [number, number, number] {
    return [this.options_.rotationX ?? 0, this.options_.rotationY ?? 0, this.options_.rotationZ ?? 0];
  }
  getRotateWithView(): boolean {
    return this.options_.rotateWithView ?? false;
  }
  getAlignToGround(): boolean {
    return this.options_.alignToGround ?? false;
  }
  getHeightOffset(): number {
    return this.options_.heightOffset ?? 0;
  }
  /** CSS `font` shorthand at the given glyph size. */
  getFont(px: number = this.getSize()): string {
    return `${this.options_.fontWeight ?? 'normal'} ${px}px ${this.options_.font}`;
  }

  /** Icons with the same key look alike (anchor, rotation and height do not matter) and can share a texture. */
  getAppearanceKey(): string {
    const {glyph, color, background, stroke} = this.options_;
    return JSON.stringify([glyph, this.getFont(1), color, background?.getColor(), stroke?.getColor(), stroke?.getWidth(), this.getSize()]);
  }

  /** Paints the icon into the square `(0, 0, px, px)`. */
  draw(ctx: CanvasRenderingContext2D, px: number): void {
    const {background, stroke} = this.options_;
    const scale = px / this.getSize();
    const strokeColor = stroke?.getColor();
    const lineWidth = strokeColor !== undefined ? (stroke?.getWidth() ?? 1) * scale : 0;
    const center = px / 2;
    const backgroundColor = background?.getColor();
    const disc = backgroundColor !== null && backgroundColor !== undefined;
    ctx.save();
    if (disc) {
      ctx.beginPath();
      ctx.arc(center, center, center - lineWidth / 2, 0, 2 * Math.PI);
      ctx.fillStyle = css(backgroundColor);
      ctx.fill();
      if (lineWidth) {
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = css(strokeColor!);
        ctx.stroke();
      }
    }
    ctx.font = this.getFont(disc ? (px - 2 * lineWidth) * 0.68 : px - 2 * lineWidth);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    // centred on the ink of the glyph: symbol fonts differ in where their baseline is
    let m = ctx.measureText(this.getGlyph());
    // longer texts (the count of a cluster) are made to fit into the disc
    const room = px * 0.76;
    if (disc && m.width > room) {
      ctx.font = this.getFont((px - 2 * lineWidth) * 0.68 * (room / m.width));
      m = ctx.measureText(this.getGlyph());
    }
    const y = center + ((m.actualBoundingBoxAscent ?? 0) - (m.actualBoundingBoxDescent ?? 0)) / 2;
    if (lineWidth && !disc) {
      ctx.lineWidth = 2 * lineWidth;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = css(strokeColor!);
      ctx.strokeText(this.getGlyph(), center, y);
    }
    ctx.fillStyle = css(this.options_.color ?? '#222');
    ctx.fillText(this.getGlyph(), center, y);
    ctx.restore();
  }
}

function css(color: ColorLike): string | CanvasGradient | CanvasPattern {
  if (!Array.isArray(color)) return color;
  const [r, g, b, a = 1] = color;
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;
}
