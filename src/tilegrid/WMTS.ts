import type {Coordinate, Extent, Size} from '../extent';
import {get as getProjection} from '../proj';
import TileRange from '../TileRange';
import TileGrid from './TileGrid';

export type Options = {
  extent?: Extent;
  minZoom?: number;
  origin?: Coordinate;
  origins?: Coordinate[];
  resolutions: number[];
  matrixIds: string[];
  sizes?: Size[];
  tileRanges?: TileRange[];
  tileSize?: number | Size;
  tileSizes?: Array<number | Size>;
};

/** `spv/tilegrid/WMTS` */
export default class WMTSTileGrid extends TileGrid {
  private matrixIds_: string[];

  constructor(options: Options) {
    super({
      extent: options.extent,
      origin: options.origin,
      origins: options.origins,
      resolutions: options.resolutions,
      tileSize: options.tileSize,
      tileSizes: options.tileSizes,
      sizes: options.sizes,
      minZoom: options.minZoom,
    });
    this.matrixIds_ = options.matrixIds;
    if (options.tileRanges) {
      this.fullTileRanges_ = options.tileRanges;
    }
  }

  getMatrixId(z: number): string {
    return this.matrixIds_[z];
  }

  getMatrixIds(): string[] {
    return this.matrixIds_;
  }
}

export type CapabilitiesMatrixSet = Record<string, any>;

/** Creates a tile grid from a parsed WMTS capabilities `TileMatrixSet` and optional `TileMatrixSetLimits`. */
export function createFromCapabilitiesMatrixSet(matrixSet: CapabilitiesMatrixSet, extent?: Extent, matrixLimits?: CapabilitiesMatrixSet[]): WMTSTileGrid {
  const resolutions: number[] = [];
  const matrixIds: string[] = [];
  const origins: Coordinate[] = [];
  const tileSizes: Array<number | Size> = [];
  const sizes: Size[] = [];
  const tileRanges: TileRange[] = [];
  const limits = matrixLimits ?? [];

  const code = matrixSet['SupportedCRS'] as string;
  const projection = getProjection(code);
  if (!projection) {
    throw new Error(`Unsupported projection: ${code}`);
  }
  const metersPerUnit = projection.getMetersPerUnit();
  if (metersPerUnit === undefined) {
    throw new Error(`Projection ${code} has no meters per unit`);
  }
  const switchOriginXY = projection.getAxisOrientation().startsWith('ne');

  const tileMatrices: CapabilitiesMatrixSet[] = matrixSet['TileMatrix'];
  tileMatrices.sort((a, b) => b['ScaleDenominator'] - a['ScaleDenominator']);

  tileMatrices.forEach((elt) => {
    let available: CapabilitiesMatrixSet | boolean | undefined;
    if (limits.length > 0) {
      available = limits.find((l) => {
        if (elt['Identifier'] == l['TileMatrix']) return true;
        // tileMatrix identifiers that are not prefixed by their tileMatrixSet identifier
        return !String(elt['Identifier']).includes(':') && matrixSet['Identifier'] + ':' + elt['Identifier'] === l['TileMatrix'];
      });
    } else {
      available = true;
    }
    if (!available) return;
    matrixIds.push(elt['Identifier']);
    resolutions.push((elt['ScaleDenominator'] * 0.28e-3) / metersPerUnit);
    const tileWidth = elt['TileWidth'];
    const tileHeight = elt['TileHeight'];
    const corner = elt['TopLeftCorner'];
    origins.push(switchOriginXY ? [corner[1], corner[0]] : corner);
    tileSizes.push(tileWidth == tileHeight ? tileWidth : [tileWidth, tileHeight]);
    sizes.push([elt['MatrixWidth'], elt['MatrixHeight']]);
    if (limits.length > 0 && available !== true) {
      const l = available as CapabilitiesMatrixSet;
      tileRanges.push(new TileRange(l['MinTileCol'], l['MaxTileCol'], l['MinTileRow'], l['MaxTileRow']));
    }
  });

  return new WMTSTileGrid({
    extent,
    origins,
    resolutions,
    matrixIds,
    tileSizes,
    sizes: tileRanges.length === 0 ? sizes : undefined,
    tileRanges: tileRanges.length > 0 ? tileRanges : undefined,
  });
}

export {WMTSTileGrid};
