import type Feature from '../Feature';
import type {Extent} from '../extent';
import type Geometry from '../geom/Geometry';
import type {Coordinate} from '../extent';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import FontIcon from '../style/FontIcon';
import Style, {createDefaultStyle, type ColorLike, type StyleFunction, type StyleLike, type CircleStyle, type Fill, type Stroke} from '../style/Style';

export {createDefaultStyle};

export type RenderOptions = {
  /** Ground extent covered by the canvas. */
  extent: Extent;
  /** Canvas size in px. */
  width: number;
  height: number;
  /** Map units per px, handed to style functions. */
  resolution: number;
  /** Scales line widths, dash lengths and symbol sizes (default 1). */
  pixelRatio?: number;
  /** Style (function) used for features without their own style. Default: `createDefaultStyle()`. */
  style?: StyleLike | null;
};

const defaultStyle = createDefaultStyle();

export function toStyleFunction(style: StyleLike | null | undefined): StyleFunction {
  if (style === undefined) {
    return () => defaultStyle;
  }
  if (style === null) {
    return () => null;
  }
  if (typeof style === 'function') {
    return style;
  }
  const styles = Array.isArray(style) ? style : [style];
  return () => styles;
}

function normalizeStyles(result: Style | Style[] | void | null): Style[] {
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

export function colorToString(color: ColorLike): string | CanvasGradient | CanvasPattern {
  if (Array.isArray(color)) {
    const [r, g, b, a = 1] = color;
    return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;
  }
  return color;
}

const extentCache = new WeakMap<Geometry, {revision: number; extent: Extent}>();

function geometryExtent(geometry: Geometry): Extent {
  const revision = geometry.getRevision();
  const cached = extentCache.get(geometry);
  if (cached && cached.revision === revision) return cached.extent;
  const extent = geometry.getExtent();
  extentCache.set(geometry, {revision, extent});
  return extent;
}

type Transform = {e0: number; e3: number; sx: number; sy: number; pr: number};

function applyFill(ctx: CanvasRenderingContext2D, fill: Fill): void {
  ctx.fillStyle = colorToString(fill.getColor() ?? '#000');
}

function applyStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, pr: number): void {
  ctx.strokeStyle = colorToString(stroke.getColor() ?? '#000');
  ctx.lineWidth = (stroke.getWidth() ?? 1) * pr;
  ctx.lineCap = stroke.getLineCap() ?? 'round';
  ctx.lineJoin = stroke.getLineJoin() ?? 'round';
  ctx.miterLimit = stroke.getMiterLimit() ?? 10;
  const dash = stroke.getLineDash();
  ctx.setLineDash(dash ? dash.map((d) => d * pr) : []);
  ctx.lineDashOffset = (stroke.getLineDashOffset() ?? 0) * pr;
}

function tracePath(ctx: CanvasRenderingContext2D, coords: Coordinate[], t: Transform, close: boolean): void {
  for (let i = 0; i < coords.length; ++i) {
    const x = (coords[i][0] - t.e0) * t.sx;
    const y = (t.e3 - coords[i][1]) * t.sy;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  if (close) ctx.closePath();
}

function drawPoint(ctx: CanvasRenderingContext2D, c: Coordinate, image: CircleStyle | FontIcon, t: Transform): void {
  const x = (c[0] - t.e0) * t.sx;
  const y = (t.e3 - c[1]) * t.sy;
  if (image instanceof FontIcon) {
    const size = image.getSize() * t.pr;
    const [ax, ay] = image.getAnchor();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(image.getRotation()[2]);
    ctx.translate(-ax * size, -ay * size);
    image.draw(ctx, size);
    ctx.restore();
    return;
  }
  const fill = image.getFill();
  const stroke = image.getStroke();
  ctx.beginPath();
  ctx.arc(x, y, image.getRadius() * t.pr, 0, 2 * Math.PI);
  if (fill) {
    applyFill(ctx, fill);
    ctx.fill();
  }
  if (stroke) {
    applyStroke(ctx, stroke, t.pr);
    ctx.stroke();
  }
}

function drawPolygon(ctx: CanvasRenderingContext2D, rings: Coordinate[][], style: Style, t: Transform): void {
  const fill = style.getFill();
  const stroke = style.getStroke();
  ctx.beginPath();
  for (const ring of rings) tracePath(ctx, ring, t, true);
  if (fill) {
    applyFill(ctx, fill);
    ctx.fill('evenodd');
  }
  if (stroke) {
    applyStroke(ctx, stroke, t.pr);
    ctx.stroke();
  }
}

function drawLines(ctx: CanvasRenderingContext2D, lines: Coordinate[][], style: Style, t: Transform): void {
  const stroke = style.getStroke();
  if (!stroke) return;
  ctx.beginPath();
  for (const line of lines) tracePath(ctx, line, t, false);
  applyStroke(ctx, stroke, t.pr);
  ctx.stroke();
}

function drawGeometry(ctx: CanvasRenderingContext2D, geometry: Geometry, style: Style, t: Transform): void {
  const image = style.getImage();
  if (geometry instanceof Point) {
    if (image) drawPoint(ctx, geometry.getCoordinates(), image, t);
  } else if (geometry instanceof MultiPoint) {
    if (image) for (const c of geometry.getCoordinates()) drawPoint(ctx, c, image, t);
  } else if (geometry instanceof LineString) {
    drawLines(ctx, [geometry.getCoordinates()], style, t);
  } else if (geometry instanceof MultiLineString) {
    drawLines(ctx, geometry.getCoordinates(), style, t);
  } else if (geometry instanceof Polygon) {
    drawPolygon(ctx, geometry.getCoordinates(), style, t);
  } else if (geometry instanceof MultiPolygon) {
    for (const rings of geometry.getCoordinates()) drawPolygon(ctx, rings, style, t);
  } else if (geometry instanceof GeometryCollection) {
    for (const g of geometry.getGeometries()) drawGeometry(ctx, g, style, t);
  }
}

/** Resolves the styles of `feature`: its own style (function) first, then `layerStyle`. */
export function getFeatureStyles(feature: Feature, resolution: number, layerStyle: StyleFunction): Style[] {
  const own = feature.getStyle();
  return normalizeStyles((own ? toStyleFunction(own) : layerStyle)(feature, resolution));
}

/**
 * Draws features onto `ctx` (canvas pixel (0,0) = (extent[0], extent[3])) in style z-index order.
 * Polygons are filled with the even-odd rule, so holes work. Returns the number of drawn feature/style pairs.
 */
export function renderFeatures(ctx: CanvasRenderingContext2D, features: Feature[], options: RenderOptions): number {
  const {extent, width, height, resolution} = options;
  const pr = options.pixelRatio ?? 1;
  const layerStyle = toStyleFunction(options.style);
  const t: Transform = {e0: extent[0], e3: extent[3], sx: width / (extent[2] - extent[0]), sy: height / (extent[3] - extent[1]), pr};
  const items: Array<{geometry: Geometry; style: Style; z: number; order: number}> = [];
  let sorted = false;
  for (const feature of features) {
    const geometry = feature.getGeometry();
    if (!geometry) continue;
    const e = geometryExtent(geometry);
    if (e[0] > extent[2] || e[2] < extent[0] || e[1] > extent[3] || e[3] < extent[1]) continue;
    for (const style of getFeatureStyles(feature, resolution, layerStyle)) {
      const z = style.getZIndex() ?? 0;
      if (z !== 0) sorted = true;
      items.push({geometry, style, z, order: items.length});
    }
  }
  if (sorted) items.sort((a, b) => a.z - b.z || a.order - b.order);
  ctx.save();
  try {
    for (const item of items) {
      drawGeometry(ctx, item.geometry, item.style, t);
    }
  } finally {
    ctx.restore();
  }
  return items.length;
}
