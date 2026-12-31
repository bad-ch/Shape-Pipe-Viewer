import {boundingExtent} from '../extent';
import {getChild, getChildren, getChildText, getText, getDescendants, parseXml, type XmlElement} from '../xml';

export type WMTSObject = Record<string, any>;

function readCoordinates(el: XmlElement | undefined): number[] | undefined {
  const text = getText(el);
  if (!text) return undefined;
  const parts = text.split(/\s+/);
  if (parts.length != 2) return undefined;
  const x = +parts[0];
  const y = +parts[1];
  return isNaN(x) || isNaN(y) ? undefined : [x, y];
}

function readBoundingBox(el: XmlElement): number[] | undefined {
  const lower = readCoordinates(getChild(el, 'LowerCorner'));
  const upper = readCoordinates(getChild(el, 'UpperCorner'));
  return lower && upper ? boundingExtent([lower, upper]) : undefined;
}

function setIf(obj: WMTSObject, key: string, value: any): void {
  if (value !== undefined) obj[key] = value;
}

function readNumber(el: XmlElement, name: string): number | undefined {
  const t = getChildText(el, name);
  return t === undefined ? undefined : +t;
}

function readStyle(el: XmlElement): WMTSObject {
  const style: WMTSObject = {};
  setIf(style, 'Title', getChildText(el, 'Title'));
  setIf(style, 'Identifier', getChildText(el, 'Identifier'));
  const legends = getChildren(el, 'LegendURL').map((l) => ({format: l.getAttribute('format'), href: l.getAttribute('xlink:href') ?? l.getAttribute('href')}));
  if (legends.length) style['LegendURL'] = legends;
  style['isDefault'] = el.getAttribute('isDefault') === 'true';
  return style;
}

function readLayer(el: XmlElement): WMTSObject {
  const layer: WMTSObject = {};
  setIf(layer, 'Title', getChildText(el, 'Title'));
  setIf(layer, 'Abstract', getChildText(el, 'Abstract'));
  setIf(layer, 'Identifier', getChildText(el, 'Identifier'));
  const wgs84 = getChild(el, 'WGS84BoundingBox');
  if (wgs84) setIf(layer, 'WGS84BoundingBox', readBoundingBox(wgs84));
  const boxes = getChildren(el, 'BoundingBox')
    .map((b) => ({extent: readBoundingBox(b), crs: b.getAttribute('crs')}))
    .filter((b) => b.extent);
  if (boxes.length) layer['BoundingBox'] = boxes;
  layer['Style'] = getChildren(el, 'Style').map(readStyle);
  layer['Format'] = getChildren(el, 'Format').map((f) => getText(f) ?? '');
  layer['TileMatrixSetLink'] = getChildren(el, 'TileMatrixSetLink').map((link) => {
    const l: WMTSObject = {TileMatrixSet: getChildText(link, 'TileMatrixSet')};
    const limits = getChild(link, 'TileMatrixSetLimits');
    if (limits) {
      l['TileMatrixSetLimits'] = getChildren(limits, 'TileMatrixLimits').map((m) => ({
        TileMatrix: getChildText(m, 'TileMatrix'),
        MinTileRow: readNumber(m, 'MinTileRow'),
        MaxTileRow: readNumber(m, 'MaxTileRow'),
        MinTileCol: readNumber(m, 'MinTileCol'),
        MaxTileCol: readNumber(m, 'MaxTileCol'),
      }));
    }
    return l;
  });
  const dimensions = getChildren(el, 'Dimension').map((d) => {
    const dim: WMTSObject = {Identifier: getChildText(d, 'Identifier'), Value: getChildren(d, 'Value').map((v) => getText(v) ?? '')};
    setIf(dim, 'Default', getChildText(d, 'Default'));
    return dim;
  });
  if (dimensions.length) layer['Dimension'] = dimensions;
  layer['ResourceURL'] = getChildren(el, 'ResourceURL').map((r) => {
    const res: WMTSObject = {};
    for (const [k, a] of [['format', 'format'], ['template', 'template'], ['resourceType', 'resourceType']]) {
      const v = r.getAttribute(a);
      if (v) res[k] = v;
    }
    return res;
  });
  return layer;
}

function readTileMatrixSet(el: XmlElement): WMTSObject {
  const set: WMTSObject = {};
  setIf(set, 'Identifier', getChildText(el, 'Identifier'));
  setIf(set, 'SupportedCRS', getChildText(el, 'SupportedCRS'));
  setIf(set, 'WellKnownScaleSet', getChildText(el, 'WellKnownScaleSet'));
  const box = getChild(el, 'BoundingBox');
  if (box) setIf(set, 'BoundingBox', readBoundingBox(box));
  set['TileMatrix'] = getChildren(el, 'TileMatrix').map((m) => {
    const tm: WMTSObject = {Identifier: getChildText(m, 'Identifier')};
    setIf(tm, 'TopLeftCorner', readCoordinates(getChild(m, 'TopLeftCorner')));
    for (const k of ['ScaleDenominator', 'TileWidth', 'TileHeight', 'MatrixWidth', 'MatrixHeight']) {
      setIf(tm, k, readNumber(m, k));
    }
    return tm;
  });
  return set;
}

function readOperationsMetadata(el: XmlElement): WMTSObject {
  const ops: WMTSObject = {};
  for (const op of getChildren(el, 'Operation')) {
    const name = op.getAttribute('name');
    if (!name) continue;
    const gets = getDescendants(op, 'Get').flatMap((get) => {
      const href = get.getAttribute('xlink:href') ?? get.getAttribute('href');
      if (!href) return [];
      const entry: WMTSObject = {href};
      const constraints = getChildren(get, 'Constraint').flatMap((c) => {
        const cname = c.getAttribute('name');
        if (!cname) return [];
        const allowed = getChild(c, 'AllowedValues');
        const obj: WMTSObject = {name: cname};
        if (allowed) obj['AllowedValues'] = {Value: getChildren(allowed, 'Value').map((v) => getText(v) ?? '')};
        return [obj];
      });
      if (constraints.length) entry['Constraint'] = constraints;
      return [entry];
    });
    ops[name] = {DCP: {HTTP: {Get: gets}}};
  }
  return ops;
}

/**
 * `spv/format/WMTSCapabilities` – parses WMTS GetCapabilities documents into the plain object structure used by
 * `optionsFromCapabilities`.
 */
export default class WMTSCapabilities {
  read(source: string | XmlElement): WMTSObject | null {
    const root = typeof source === 'string' ? parseXml(source) : source;
    return this.readFromNode(root);
  }

  readFromNode(root: XmlElement): WMTSObject | null {
    if (root.localName !== 'Capabilities') return null;
    const caps: WMTSObject = {};
    const version = root.getAttribute('version');
    const ident = getChild(root, 'ServiceIdentification');
    if (ident) {
      caps['ServiceIdentification'] = {};
      for (const k of ['Title', 'Abstract', 'ServiceType', 'ServiceTypeVersion', 'Fees', 'AccessConstraints']) {
        setIf(caps['ServiceIdentification'], k, getChildText(ident, k));
      }
    }
    const provider = getChild(root, 'ServiceProvider');
    if (provider) {
      caps['ServiceProvider'] = {};
      setIf(caps['ServiceProvider'], 'ProviderName', getChildText(provider, 'ProviderName'));
    }
    const ops = getChild(root, 'OperationsMetadata');
    if (ops) caps['OperationsMetadata'] = readOperationsMetadata(ops);
    caps['version'] = version ? version.trim() : version;
    const contents = getChild(root, 'Contents');
    if (contents) {
      caps['Contents'] = {
        Layer: getChildren(contents, 'Layer').map(readLayer),
        TileMatrixSet: getChildren(contents, 'TileMatrixSet').map(readTileMatrixSet),
      };
    }
    return caps;
  }
}
