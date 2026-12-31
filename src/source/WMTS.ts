import TileImage, {type Options as TileImageOptions} from './TileImage';
import {getWidth, type Extent} from '../extent';
import {equivalent, get as getProjection} from '../proj';
import WMTSTileGrid, {createFromCapabilitiesMatrixSet} from '../tilegrid/WMTS';
import {createFromTileUrlFunctions, type UrlFunction} from '../tileurlfunction';
import {appendParams, expandUrl} from '../uri';

export type RequestEncoding = 'KVP' | 'REST';

export type Options = Omit<TileImageOptions, 'tileGrid'> & {
  tileGrid: WMTSTileGrid;
  requestEncoding?: RequestEncoding;
  /** Layer name as advertised in the capabilities. */
  layer: string;
  /** Style name as advertised in the capabilities. */
  style: string;
  /** Image format (KVP only), default `image/jpeg`. */
  format?: string;
  version?: string;
  matrixSet: string;
  /** Additional dimensions for tile requests. */
  dimensions?: Record<string, any>;
};

/** `spv/source/WMTS` – tiles from WMTS servers (KVP or RESTful encoding). */
export default class WMTS extends TileImage {
  private version_: string;
  private format_: string;
  private dimensions_: Record<string, any>;
  private layer_: string;
  private matrixSet_: string;
  private style_: string;
  private requestEncoding_: RequestEncoding;

  constructor(options: Options) {
    let urls = options.urls;
    if (urls === undefined && options.url !== undefined) {
      urls = expandUrl(options.url);
    }
    super({...options, urls: undefined, url: undefined, wrapX: options.wrapX !== undefined ? options.wrapX : false});
    this.version_ = options.version !== undefined ? options.version : '1.0.0';
    this.format_ = options.format !== undefined ? options.format : 'image/jpeg';
    this.dimensions_ = options.dimensions !== undefined ? options.dimensions : {};
    this.layer_ = options.layer;
    this.matrixSet_ = options.matrixSet;
    this.style_ = options.style;
    this.requestEncoding_ = options.requestEncoding !== undefined ? options.requestEncoding : 'KVP';
    this.urls = urls ?? null;
    this.key_ = this.getKeyForDimensions();
    if (urls && urls.length > 0) {
      this.tileUrlFunction = createFromTileUrlFunctions(urls.map((u) => this.createFromWMTSTemplate(u)));
    }
  }

  override setUrls(urls: string[]): void {
    this.urls = urls;
    this.setTileUrlFunction(createFromTileUrlFunctions(urls.map((u) => this.createFromWMTSTemplate(u))), urls.join('\n'));
  }

  getDimensions(): Record<string, any> {
    return this.dimensions_;
  }
  getFormat(): string {
    return this.format_;
  }
  getLayer(): string {
    return this.layer_;
  }
  getMatrixSet(): string {
    return this.matrixSet_;
  }
  getRequestEncoding(): RequestEncoding {
    return this.requestEncoding_;
  }
  getStyle(): string {
    return this.style_;
  }
  getVersion(): string {
    return this.version_;
  }
  override getTileGrid(): WMTSTileGrid {
    return this.tileGrid as WMTSTileGrid;
  }

  private getKeyForDimensions(): string {
    const res = this.urls ? this.urls.slice(0) : [];
    for (const key in this.dimensions_) res.push(key + '-' + this.dimensions_[key]);
    return res.join('/');
  }

  updateDimensions(dimensions: Record<string, any>): void {
    Object.assign(this.dimensions_, dimensions);
    this.clear();
    this.setKey(this.getKeyForDimensions());
  }

  createFromWMTSTemplate(template: string): UrlFunction {
    const requestEncoding = this.requestEncoding_;
    // context names are lower case so that the replacement is case insensitive
    const context: Record<string, string> = {
      layer: this.layer_,
      style: this.style_,
      tilematrixset: this.matrixSet_,
    };
    if (requestEncoding == 'KVP') {
      Object.assign(context, {Service: 'WMTS', Request: 'GetTile', Version: this.version_, Format: this.format_});
    }
    template =
      requestEncoding == 'KVP'
        ? appendParams(template, context)
        : template.replace(/\{(\w+?)\}/g, (m, p: string) => (p.toLowerCase() in context ? context[p.toLowerCase()] : m));
    const tileGrid = this.tileGrid as WMTSTileGrid;
    const dimensions = this.dimensions_;
    return (tileCoord) => {
      if (!tileCoord) return undefined;
      const localContext: Record<string, string | number> = {
        TileMatrix: tileGrid.getMatrixId(tileCoord[0]),
        TileCol: tileCoord[1],
        TileRow: tileCoord[2],
      };
      Object.assign(localContext, dimensions);
      let url = template;
      if (requestEncoding == 'KVP') {
        url = appendParams(url, localContext);
      } else {
        url = url.replace(/\{(\w+?)\}/g, (_m, p: string) => encodeURIComponent(String(localContext[p])));
      }
      return url;
    };
  }
}

export type CapabilitiesOptions = Options & {projection?: any; wrapX?: boolean};

/**
 * Generates WMTS source options from a parsed capabilities document (see `format/WMTSCapabilities`).
 * `config.layer` is required; `matrixSet`, `projection`, `requestEncoding`, `style`, `format` and `crossOrigin` are optional.
 */
export function optionsFromCapabilities(wmtsCap: Record<string, any>, config: Record<string, any>): CapabilitiesOptions | null {
  const contents = wmtsCap['Contents'] as Record<string, any>;
  const layers = contents['Layer'] as Array<Record<string, any>>;
  const l = layers?.find((elt) => elt['Identifier'] == config['layer']);
  if (!l) return null;
  const tileMatrixSets = contents['TileMatrixSet'] as Array<Record<string, any>>;
  let idx: number;
  if (l['TileMatrixSetLink'].length > 1) {
    if ('matrixSet' in config) {
      idx = l['TileMatrixSetLink'].findIndex((elt: Record<string, any>) => elt['TileMatrixSet'] == config['matrixSet']);
    } else if ('projection' in config) {
      idx = l['TileMatrixSetLink'].findIndex((elt: Record<string, any>) => {
        const tileMatrixSet = tileMatrixSets.find((el) => el['Identifier'] == elt['TileMatrixSet']);
        if (!tileMatrixSet || !('SupportedCRS' in tileMatrixSet)) return false;
        const supportedCRS = tileMatrixSet['SupportedCRS'];
        const proj1 = getProjection(supportedCRS);
        const proj2 = getProjection(config['projection']);
        if (proj1 && proj2) return equivalent(proj1, proj2);
        return supportedCRS == config['projection'];
      });
    } else {
      idx = 0;
    }
  } else {
    idx = 0;
  }
  if (idx < 0) idx = 0;
  const matrixSet = l['TileMatrixSetLink'][idx]['TileMatrixSet'] as string;
  const matrixLimits = l['TileMatrixSetLink'][idx]['TileMatrixSetLimits'] as Array<Record<string, any>> | undefined;

  let format = l['Format'][0] as string;
  if ('format' in config) format = config['format'];
  idx = l['Style'].findIndex((elt: Record<string, any>) => ('style' in config ? elt['Title'] == config['style'] : elt['isDefault']));
  if (idx < 0) idx = 0;
  const style = l['Style'][idx]['Identifier'] as string;

  const dimensions: Record<string, any> = {};
  if ('Dimension' in l) {
    l['Dimension'].forEach((elt: Record<string, any>) => {
      let value = elt['Default'];
      if (value === undefined) value = (elt['Value'] as any[])[0];
      dimensions[elt['Identifier']] = value;
    });
  }

  const matrixSetObj = tileMatrixSets.find((elt) => elt['Identifier'] == matrixSet);
  if (!matrixSetObj) return null;

  let projection = matrixSetObj['SupportedCRS'] ? getProjection(matrixSetObj['SupportedCRS'] as string) : null;
  if ('projection' in config) {
    const projConfig = getProjection(config['projection']);
    if (projConfig && (!projection || equivalent(projConfig, projection))) projection = projConfig;
  }
  if (!projection) return null;

  let wrapX = false;
  const switchXY = projection.getAxisOrientation().startsWith('ne');
  const matrix = matrixSetObj['TileMatrix'][0];

  const layerExtent = (l['BoundingBox'] as Array<Record<string, any>> | undefined)?.find((bbox) => {
    const bboxProjection = getProjection(bbox['crs']);
    return bboxProjection && equivalent(bboxProjection, projection!);
  });
  // tile index bounds come from the TileMatrixSetLimits or MatrixWidth/Height; only a declared bounding box limits the extent further
  let extent: Extent | undefined = layerExtent?.['extent'] ?? matrixSetObj['BoundingBox'];
  if (extent && switchXY) extent = [extent[1], extent[0], extent[3], extent[2]];

  const projectionExtent = projection.getExtent();
  if (projection.canWrapX() && projectionExtent) {
    const origin = switchXY ? [matrix['TopLeftCorner'][1], matrix['TopLeftCorner'][0]] : matrix['TopLeftCorner'];
    const pixelWidth = getWidth(projectionExtent) / (matrix['MatrixWidth'] * matrix['TileWidth']);
    wrapX = Math.abs(origin[0] - projectionExtent[0]) < pixelWidth;
  }

  const tileGrid = createFromCapabilitiesMatrixSet(matrixSetObj, extent, matrixLimits);

  const urls: string[] = [];
  let requestEncoding = (config['requestEncoding'] as string | undefined) ?? '';
  const getTile = wmtsCap['OperationsMetadata']?.['GetTile'];
  if (getTile) {
    const gets = getTile['DCP']['HTTP']['Get'] as Array<Record<string, any>>;
    for (let i = 0, ii = gets.length; i < ii; ++i) {
      if (gets[i]['Constraint']) {
        const constraint = (gets[i]['Constraint'] as Array<Record<string, any>>).find((e) => e['name'] == 'GetEncoding');
        const encodings = constraint?.['AllowedValues']['Value'] as string[];
        if (requestEncoding === '') requestEncoding = encodings[0];
        if (requestEncoding === 'KVP') {
          if (encodings.includes('KVP')) urls.push(gets[i]['href']);
        } else {
          break;
        }
      } else if (gets[i]['href']) {
        requestEncoding = 'KVP';
        urls.push(gets[i]['href']);
      }
    }
  }
  if (urls.length === 0) {
    requestEncoding = 'REST';
    (l['ResourceURL'] as Array<Record<string, any>>).forEach((element) => {
      if (element['resourceType'] === 'tile') {
        format = element['format'];
        urls.push(element['template']);
      }
    });
  }

  return {
    urls,
    layer: config['layer'],
    matrixSet,
    format,
    projection,
    requestEncoding: requestEncoding as RequestEncoding,
    tileGrid,
    style,
    dimensions,
    wrapX,
    crossOrigin: config['crossOrigin'],
  };
}
