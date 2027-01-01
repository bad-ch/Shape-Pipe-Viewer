// Symbology of ArcGIS layers: the `drawingInfo` of the layer metadata as styles and as legend graphics.
import type Feature from '../Feature';
import type {LegendEntry} from '../source/legend';
import Icon from './Icon';
import Style, {CircleStyle, createDefaultStyle, Fill, Stroke, type ColorLike, type StyleFunction} from './Style';

export type ArcGISSymbol = {
  type: string;
  style?: string;
  /** `[r, g, b, a]`, all 0–255; `null` paints nothing. */
  color?: number[] | null;
  /** Points (1/72 inch), like all sizes. */
  size?: number;
  width?: number;
  height?: number;
  /** Degrees, counterclockwise. */
  angle?: number;
  xoffset?: number;
  yoffset?: number;
  outline?: ArcGISSymbol | null;
  imageData?: string;
  contentType?: string;
};

type Info = {symbol: ArcGISSymbol; label?: string};

export type ArcGISRenderer = {
  /** `simple`, `uniqueValue` or `classBreaks`. */
  type: string;
  symbol?: ArcGISSymbol;
  label?: string;
  defaultSymbol?: ArcGISSymbol | null;
  defaultLabel?: string | null;
  field1?: string | null;
  field2?: string | null;
  field3?: string | null;
  fieldDelimiter?: string | null;
  uniqueValueInfos?: Array<Info & {value: string}>;
  field?: string;
  minValue?: number;
  classBreakInfos?: Array<Info & {classMaxValue: number}>;
};

export type ArcGISDrawingInfo = {
  renderer?: ArcGISRenderer;
  /** 0 (opaque) to 100. */
  transparency?: number;
};

const PX = 96 / 72;

const DASHES: Record<string, number[]> = {
  Dash: [4, 3],
  Dot: [1, 3],
  DashDot: [4, 3, 1, 3],
  DashDotDot: [4, 3, 1, 3, 1, 3],
  ShortDash: [4, 1],
  ShortDot: [1, 1],
  ShortDashDot: [4, 1, 1, 1],
  ShortDashDotDot: [4, 1, 1, 1, 1, 1],
  LongDash: [8, 3],
  LongDashDot: [8, 3, 1, 3],
};

/** Hatch lines of the fill styles in a cell of 8×8 px, as path data. */
const HATCHES: Record<string, string> = {
  esriSFSHorizontal: 'M0 4H8',
  esriSFSVertical: 'M4 0V8',
  esriSFSForwardDiagonal: 'M0 0L8 8',
  esriSFSBackwardDiagonal: 'M0 8L8 0',
  esriSFSCross: 'M0 4H8M4 0V8',
  esriSFSDiagonalCross: 'M0 0L8 8M0 8L8 0',
};

function alphaOf(drawingInfo: ArcGISDrawingInfo | undefined): number {
  return 1 - Math.min(100, Math.max(0, drawingInfo?.transparency ?? 0)) / 100;
}

function rgba(color: number[] | null | undefined, alpha: number): string | undefined {
  if (!color) return undefined;
  const a = ((color[3] ?? 255) / 255) * alpha;
  return a > 0 ? `rgba(${color[0]},${color[1]},${color[2]},${Math.round(a * 1000) / 1000})` : undefined;
}

type Line = {color: string; width: number; dash: number[] | null};

/** An `esriSLS` line, also the outline of fills and markers. */
function line(symbol: ArcGISSymbol | null | undefined, alpha: number): Line | null {
  const color = rgba(symbol?.color, alpha);
  if (!symbol || !color || symbol.style === 'esriSLSNull') return null;
  const width = (symbol.width ?? 1) * PX;
  if (width <= 0) return null;
  const dash = DASHES[(symbol.style ?? '').replace('esriSLS', '')];
  return {color, width, dash: dash ? dash.map((d) => d * Math.max(1, width)) : null};
}

const toStroke = (l: Line | null): Stroke | undefined => (l ? new Stroke({color: l.color, width: l.width, lineDash: l.dash ?? undefined, lineCap: l.dash ? 'butt' : undefined}) : undefined);

/** Path of an `esriSMS` marker of `s` px around the origin. */
function markerPath(style: string | undefined, s: number): {d: string; open: boolean} {
  const r = s / 2;
  switch (style) {
    case 'esriSMSSquare':
      return {d: `M${-r} ${-r}H${r}V${r}H${-r}Z`, open: false};
    case 'esriSMSDiamond':
      return {d: `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`, open: false};
    case 'esriSMSTriangle':
      return {d: `M0 ${-r}L${r} ${r}H${-r}Z`, open: false};
    case 'esriSMSCross':
      return {d: `M0 ${-r}V${r}M${-r} 0H${r}`, open: true};
    case 'esriSMSX':
      return {d: `M${-r} ${-r}L${r} ${r}M${-r} ${r}L${r} ${-r}`, open: true};
    default:
      return {d: `M${-r} 0a${r} ${r} 0 1 0 ${s} 0a${r} ${r} 0 1 0 ${-s} 0Z`, open: false};
  }
}

function canvasContext(width: number, height: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

function hatch(style: string, color: string): CanvasPattern | null {
  const ctx = canvasContext(8, 8);
  if (!ctx) return null;
  ctx.strokeStyle = color;
  ctx.stroke(new Path2D(HATCHES[style]));
  return ctx.createPattern(ctx.canvas, 'repeat');
}

/** The picture of an `esriPMS` / `esriPFS` symbol, `null` where pictures cannot be decoded. */
async function decode(symbol: ArcGISSymbol): Promise<CanvasImageSource | null> {
  if (!symbol.imageData || typeof createImageBitmap !== 'function') return null;
  try {
    const bytes = Uint8Array.from(atob(symbol.imageData), (c) => c.charCodeAt(0));
    return await createImageBitmap(new Blob([bytes], {type: symbol.contentType ?? 'image/png'}));
  } catch {
    return null;
  }
}

async function toStyle(symbol: ArcGISSymbol, alpha: number): Promise<Style | null> {
  switch (symbol.type) {
    case 'esriSLS': {
      const stroke = toStroke(line(symbol, alpha));
      return stroke ? new Style({stroke}) : null;
    }
    case 'esriSFS': {
      const color = rgba(symbol.color, alpha);
      let fill: ColorLike | undefined = color;
      if (symbol.style === 'esriSFSNull') fill = undefined;
      else if (color && symbol.style && HATCHES[symbol.style]) fill = hatch(symbol.style, color) ?? rgba(symbol.color, alpha / 2);
      return new Style({fill: fill !== undefined ? new Fill({color: fill}) : undefined, stroke: toStroke(line(symbol.outline, alpha))});
    }
    case 'esriPFS': {
      const image = await decode(symbol);
      const pattern = image ? canvasContext(1, 1)?.createPattern(image, 'repeat') : null;
      return new Style({fill: new Fill({color: pattern ?? `rgba(128,128,128,${alpha / 3})`}), stroke: toStroke(line(symbol.outline, alpha))});
    }
    case 'esriSMS': {
      const size = (symbol.size ?? 6) * PX;
      const color = rgba(symbol.color, alpha);
      const outline = line(symbol.outline, alpha);
      const circle = () =>
        new Style({image: new CircleStyle({radius: size / 2, fill: color ? new Fill({color}) : undefined, stroke: toStroke(outline)})});
      if (!symbol.style || symbol.style === 'esriSMSCircle') return circle();
      const {d, open} = markerPath(symbol.style, size);
      const box = Math.ceil(size + 2 * (outline?.width ?? 2));
      // twice the size, for sharp symbols on high density screens
      const ctx = canvasContext(box * 2, box * 2);
      if (!ctx) return circle();
      const path = new Path2D(d);
      ctx.scale(2, 2);
      ctx.translate(box / 2, box / 2);
      if (color && !open) {
        ctx.fillStyle = color;
        ctx.fill(path);
      }
      const strokeColor = outline?.color ?? (open ? color : undefined);
      if (strokeColor) {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = outline?.width ?? 2;
        ctx.stroke(path);
      }
      return new Style({image: new Icon({img: ctx.canvas, width: box, height: box, ...placement(symbol, box, box)})});
    }
    case 'esriPMS': {
      const width = (symbol.width ?? symbol.size ?? 15) * PX;
      const height = (symbol.height ?? symbol.size ?? 15) * PX;
      const image = await decode(symbol);
      if (!image) return new Style({image: new CircleStyle({radius: Math.min(width, height) / 3, fill: new Fill({color: '#666'}), stroke: new Stroke({color: '#fff', width: 1})})});
      return new Style({image: new Icon({img: image, width, height, ...placement(symbol, width, height)})});
    }
    default:
      return null; // text symbols and CIM symbols
  }
}

/** Anchor and rotation of a marker from its offsets (right / up) and angle. */
function placement(symbol: ArcGISSymbol, width: number, height: number): {anchor: [number, number]; rotation: number} {
  return {
    anchor: [0.5 - ((symbol.xoffset ?? 0) * PX) / width, 0.5 + ((symbol.yoffset ?? 0) * PX) / height],
    rotation: (-(symbol.angle ?? 0) * Math.PI) / 180,
  };
}

/** Attributes the renderer reads. */
export function rendererFields(renderer: ArcGISRenderer | undefined): string[] {
  if (renderer?.type === 'uniqueValue') return [renderer.field1, renderer.field2, renderer.field3].filter((f): f is string => !!f);
  if (renderer?.type === 'classBreaks' && renderer.field) return [renderer.field];
  return [];
}

function attribute(feature: Feature, field: string): unknown {
  const value = feature.get(field);
  if (value !== undefined) return value;
  const lower = field.toLowerCase();
  return feature.get(feature.getKeys().find((k) => k.toLowerCase() === lower) ?? field);
}

/** Index of the class of `feature` in `uniqueValueInfos` / `classBreakInfos`, or -1 for the default symbol. */
function classOf(renderer: ArcGISRenderer, feature: Feature): number {
  const fields = rendererFields(renderer);
  if (!fields.length) return -1;
  if (renderer.type === 'uniqueValue') {
    const value = fields.map((f) => String(attribute(feature, f) ?? '<Null>')).join(renderer.fieldDelimiter ?? ',');
    return (renderer.uniqueValueInfos ?? []).findIndex((i) => String(i.value) === value);
  }
  const raw = attribute(feature, fields[0]);
  const value = raw === null || raw === '' ? NaN : Number(raw);
  if (Number.isNaN(value) || value < (renderer.minValue ?? -Infinity)) return -1;
  return (renderer.classBreakInfos ?? []).findIndex((i) => value <= i.classMaxValue);
}

/** Style function for the renderer of an ArcGIS layer (`drawingInfo` of its metadata). */
export async function createArcGISStyle(drawingInfo: ArcGISDrawingInfo | undefined): Promise<StyleFunction> {
  const renderer = drawingInfo?.renderer;
  const fallback = createDefaultStyle();
  if (!renderer || !['simple', 'uniqueValue', 'classBreaks'].includes(renderer.type)) return () => fallback;
  const alpha = alphaOf(drawingInfo);
  const convert = async (symbol: ArcGISSymbol | null | undefined) => (symbol ? await toStyle(symbol, alpha) : null);
  if (renderer.type === 'simple') {
    const style = await convert(renderer.symbol);
    return () => style;
  }
  const infos: Info[] = (renderer.type === 'uniqueValue' ? renderer.uniqueValueInfos : renderer.classBreakInfos) ?? [];
  const [other, ...styles] = await Promise.all([renderer.defaultSymbol, ...infos.map((i) => i.symbol)].map(convert));
  return (feature: Feature) => {
    const index = classOf(renderer, feature);
    return index < 0 ? other : styles[index];
  };
}

function svg(width: number, height: number, content: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`);
}

function strokeAttributes(l: Line | null): string {
  if (!l) return '';
  return ` stroke="${l.color}" stroke-width="${l.width}"${l.dash ? ` stroke-dasharray="${l.dash.join(' ')}"` : ''}`;
}

function swatch(symbol: ArcGISSymbol, alpha: number): Omit<LegendEntry, 'label'> | null {
  switch (symbol.type) {
    case 'esriSLS':
      return {image: svg(20, 20, `<path d="M1 10H19" fill="none"${strokeAttributes(line(symbol, alpha))}/>`), width: 20, height: 20};
    case 'esriSFS': {
      const color = rgba(symbol.color, alpha);
      const lines = symbol.style ? HATCHES[symbol.style] : undefined;
      let content = '';
      let fill = color && symbol.style !== 'esriSFSNull' ? color : 'none';
      if (lines && color) {
        content = `<pattern id="h" width="8" height="8" patternUnits="userSpaceOnUse"><path d="${lines}" stroke="${color}"/></pattern>`;
        fill = 'url(#h)';
      }
      return {image: svg(20, 20, `${content}<rect x="2" y="3" width="16" height="14" fill="${fill}"${strokeAttributes(line(symbol.outline, alpha))}/>`), width: 20, height: 20};
    }
    case 'esriSMS': {
      const size = Math.min(40, (symbol.size ?? 6) * PX);
      const {d, open} = markerPath(symbol.style, size);
      const color = rgba(symbol.color, alpha) ?? 'none';
      let outline = line(symbol.outline, alpha);
      if (open && !outline && color !== 'none') outline = {color, width: 2, dash: null};
      const box = Math.max(20, Math.ceil(size + (outline?.width ?? 0) + 2));
      return {image: svg(box, box, `<path transform="translate(${box / 2} ${box / 2})" d="${d}" fill="${open ? 'none' : color}"${strokeAttributes(outline)}/>`), width: box, height: box};
    }
    case 'esriPMS':
    case 'esriPFS': {
      if (!symbol.imageData) return null;
      const width = Math.round((symbol.width ?? symbol.size ?? 15) * PX);
      const height = Math.round((symbol.height ?? symbol.size ?? 15) * PX);
      return {image: `data:${symbol.contentType ?? 'image/png'};base64,${symbol.imageData}`, width, height};
    }
    default:
      return null;
  }
}

/** Legend entries of the renderer of an ArcGIS layer. A single symbol may have an empty label, like in a map service. */
export function arcgisLegendEntries(drawingInfo: ArcGISDrawingInfo | undefined): LegendEntry[] {
  const renderer = drawingInfo?.renderer;
  if (!renderer) return [];
  const alpha = alphaOf(drawingInfo);
  let items: Array<{symbol?: ArcGISSymbol | null; label: string}>;
  if (renderer.type === 'simple') {
    items = [{symbol: renderer.symbol, label: renderer.label || ''}];
  } else {
    items =
      renderer.type === 'uniqueValue'
        ? (renderer.uniqueValueInfos ?? []).map((i) => ({symbol: i.symbol, label: i.label || String(i.value)}))
        : (renderer.classBreakInfos ?? []).map((i) => ({symbol: i.symbol, label: i.label || `≤ ${i.classMaxValue}`}));
    items.push({symbol: renderer.defaultSymbol, label: renderer.defaultLabel || 'Other'});
  }
  const entries: LegendEntry[] = [];
  for (const {symbol, label} of items) {
    const picture = symbol ? swatch(symbol, alpha) : null;
    if (picture) entries.push({label, ...picture});
  }
  return entries;
}
