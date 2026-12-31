import {describe, expect, it} from 'vitest';
import WMTSCapabilities from '../src/format/WMTSCapabilities';
import {createFromCapabilitiesMatrixSet} from '../src/tilegrid/WMTS';
import WMTS, {optionsFromCapabilities} from '../src/source/WMTS';
import {parseXmlSimple, getChild, getChildren} from '../src/xml';
import {get as getProjection} from '../src/proj';

const p3857 = getProjection('EPSG:3857')!;

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<!-- sample -->
<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.0.0">
  <ows:ServiceIdentification><ows:Title>Test &amp; Co</ows:Title><ows:ServiceType>OGC WMTS</ows:ServiceType></ows:ServiceIdentification>
  <ows:OperationsMetadata>
    <ows:Operation name="GetTile">
      <ows:DCP><ows:HTTP>
        <ows:Get xlink:href="https://w.test/wmts?">
          <ows:Constraint name="GetEncoding"><ows:AllowedValues><ows:Value>KVP</ows:Value></ows:AllowedValues></ows:Constraint>
        </ows:Get>
      </ows:HTTP></ows:DCP>
    </ows:Operation>
  </ows:OperationsMetadata>
  <Contents>
    <Layer>
      <ows:Title>Orthophoto</ows:Title>
      <ows:Identifier>ortho</ows:Identifier>
      <ows:WGS84BoundingBox><ows:LowerCorner>5 45</ows:LowerCorner><ows:UpperCorner>11 48</ows:UpperCorner></ows:WGS84BoundingBox>
      <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style>
      <Format>image/jpeg</Format><Format>image/png</Format>
      <Dimension><ows:Identifier>time</ows:Identifier><Default>2020</Default><Value>2020</Value><Value>2021</Value></Dimension>
      <TileMatrixSetLink>
        <TileMatrixSet>GoogleMapsCompatible</TileMatrixSet>
        <TileMatrixSetLimits>
          <TileMatrixLimits><TileMatrix>1</TileMatrix><MinTileRow>0</MinTileRow><MaxTileRow>1</MaxTileRow><MinTileCol>1</MinTileCol><MaxTileCol>1</MaxTileCol></TileMatrixLimits>
          <TileMatrixLimits><TileMatrix>2</TileMatrix><MinTileRow>1</MinTileRow><MaxTileRow>2</MaxTileRow><MinTileCol>2</MinTileCol><MaxTileCol>3</MaxTileCol></TileMatrixLimits>
        </TileMatrixSetLimits>
      </TileMatrixSetLink>
      <ResourceURL format="image/png" resourceType="tile" template="https://w.test/rest/ortho/{time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.png"/>
    </Layer>
    <TileMatrixSet>
      <ows:Identifier>GoogleMapsCompatible</ows:Identifier>
      <ows:SupportedCRS>urn:ogc:def:crs:EPSG::3857</ows:SupportedCRS>
      <TileMatrix><ows:Identifier>2</ows:Identifier><ScaleDenominator>139770566.00717944</ScaleDenominator><TopLeftCorner>-20037508.34 20037508.34</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight><MatrixWidth>4</MatrixWidth><MatrixHeight>4</MatrixHeight></TileMatrix>
      <TileMatrix><ows:Identifier>0</ows:Identifier><ScaleDenominator>559082264.0287178</ScaleDenominator><TopLeftCorner>-20037508.34 20037508.34</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight><MatrixWidth>1</MatrixWidth><MatrixHeight>1</MatrixHeight></TileMatrix>
      <TileMatrix><ows:Identifier>1</ows:Identifier><ScaleDenominator>279541132.0143589</ScaleDenominator><TopLeftCorner>-20037508.34 20037508.34</TopLeftCorner><TileWidth>256</TileWidth><TileHeight>256</TileHeight><MatrixWidth>2</MatrixWidth><MatrixHeight>2</MatrixHeight></TileMatrix>
    </TileMatrixSet>
  </Contents>
</Capabilities>`;

describe('xml', () => {
  it('parses elements, attributes, entities, CDATA and self-closing tags', () => {
    const root = parseXmlSimple('<?xml version="1.0"?><a:root xmlns:a="u" k=\'v&amp;w\'><b/><c x="1">t &lt;x&gt; <![CDATA[<raw>]]></c></a:root>');
    expect(root.localName).toBe('root');
    expect(root.getAttribute('k')).toBe('v&w');
    expect(getChildren(root).map((c) => c.localName)).toEqual(['b', 'c']);
    expect(getChild(root, 'c')!.textContent).toBe('t <x> <raw>');
    expect(root.getAttribute('missing')).toBeNull();
  });
});

describe('WMTS capabilities', () => {
  const caps = new WMTSCapabilities().read(parseXmlSimple(XML))!;

  it('parses layers, matrix sets and operations', () => {
    expect(caps.version).toBe('1.0.0');
    expect(caps.ServiceIdentification.Title).toBe('Test & Co');
    const layer = caps.Contents.Layer[0];
    expect(layer.Identifier).toBe('ortho');
    expect(layer.WGS84BoundingBox).toEqual([5, 45, 11, 48]);
    expect(layer.Format).toEqual(['image/jpeg', 'image/png']);
    expect(layer.Style[0]).toMatchObject({Identifier: 'default', isDefault: true});
    expect(layer.Dimension[0]).toMatchObject({Identifier: 'time', Default: '2020', Value: ['2020', '2021']});
    expect(layer.TileMatrixSetLink[0].TileMatrixSetLimits[1]).toEqual({TileMatrix: '2', MinTileRow: 1, MaxTileRow: 2, MinTileCol: 2, MaxTileCol: 3});
    expect(layer.ResourceURL[0].template).toContain('{TileMatrix}');
    const tms = caps.Contents.TileMatrixSet[0];
    expect(tms.SupportedCRS).toBe('urn:ogc:def:crs:EPSG::3857');
    expect(tms.TileMatrix).toHaveLength(3);
    expect(tms.TileMatrix[0]).toMatchObject({Identifier: '2', TileWidth: 256, MatrixWidth: 4, TopLeftCorner: [-20037508.34, 20037508.34]});
    const get = caps.OperationsMetadata.GetTile.DCP.HTTP.Get[0];
    expect(get.href).toBe('https://w.test/wmts?');
    expect(get.Constraint[0].AllowedValues.Value).toEqual(['KVP']);
  });

  it('returns null for other documents', () => {
    expect(new WMTSCapabilities().read(parseXmlSimple('<foo/>'))).toBeNull();
  });

  it('creates tile grids from matrix sets (sorted by scale, with and without limits)', () => {
    const set = caps.Contents.TileMatrixSet[0];
    const grid = createFromCapabilitiesMatrixSet(set);
    expect(grid.getMatrixIds()).toEqual(['0', '1', '2']);
    expect(grid.getResolution(0)).toBeCloseTo(156543.03392804, 5);
    expect(grid.getResolution(2)).toBeCloseTo(39135.75848201, 5);
    expect(grid.getOrigin(1)).toEqual([-20037508.34, 20037508.34]);
    expect(grid.getFullTileRange(2)!.getSize()).toEqual([4, 4]);
    const limited = createFromCapabilitiesMatrixSet(set, undefined, caps.Contents.Layer[0].TileMatrixSetLink[0].TileMatrixSetLimits);
    expect(limited.getMatrixIds()).toEqual(['1', '2']);
    const r = limited.getFullTileRange(1)!;
    expect([r.minX, r.maxX, r.minY, r.maxY]).toEqual([2, 3, 1, 2]);
  });

  it('derives KVP source options and requests', () => {
    const options = optionsFromCapabilities(caps, {layer: 'ortho', format: 'image/png'})!;
    expect(options).toMatchObject({layer: 'ortho', matrixSet: 'GoogleMapsCompatible', style: 'default', format: 'image/png', requestEncoding: 'KVP', urls: ['https://w.test/wmts?'], dimensions: {time: '2020'}, wrapX: true});
    expect(options.projection!.getCode()).toBe('EPSG:3857');
    const source = new WMTS(options);
    const url = new URL(source.getTileUrl([1, 3, 1], 1, p3857)!);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({layer: 'ortho', style: 'default', tilematrixset: 'GoogleMapsCompatible', TileMatrix: '2', TileCol: '3', TileRow: '1', time: '2020', Format: 'image/png'});
  });

  it('derives REST source options on request and returns null for unknown layers', () => {
    const options = optionsFromCapabilities(caps, {layer: 'ortho', requestEncoding: 'REST'})!;
    expect(options.requestEncoding).toBe('REST');
    const source = new WMTS(options);
    expect(source.getTileUrl([1, 3, 1], 1, p3857)).toBe('https://w.test/rest/ortho/2020/GoogleMapsCompatible/2/1/3.png');
    expect(optionsFromCapabilities(caps, {layer: 'nope'})).toBeNull();
  });
});
