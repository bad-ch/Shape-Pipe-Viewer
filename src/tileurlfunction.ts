import type TileGrid from './tilegrid/TileGrid';
import type Projection from './proj/Projection';
import {modulo} from './math';
import {hashZXY, renderXYZTemplate} from './uri';

export type TileCoord = number[];
export type UrlFunction = (tileCoord: TileCoord | null | undefined, pixelRatio: number, projection: Projection) => string | undefined;

export function createFromTemplate(template: string, tileGrid?: TileGrid | null): UrlFunction {
  return (tileCoord) => {
    if (!tileCoord) return undefined;
    let maxY: number | undefined;
    const z = tileCoord[0];
    if (tileGrid) {
      const range = tileGrid.getFullTileRange(z);
      if (range) maxY = range.getHeight() - 1;
    }
    return renderXYZTemplate(template, z, tileCoord[1], tileCoord[2], maxY);
  };
}

export function createFromTemplates(templates: string[], tileGrid?: TileGrid | null): UrlFunction {
  return createFromTileUrlFunctions(templates.map((t) => createFromTemplate(t, tileGrid)));
}

export function createFromTileUrlFunctions(fns: UrlFunction[]): UrlFunction {
  if (fns.length === 1) return fns[0];
  return (tileCoord, pixelRatio, projection) => {
    if (!tileCoord) return undefined;
    const h = hashZXY(tileCoord[0], tileCoord[1], tileCoord[2]);
    return fns[modulo(h, fns.length)](tileCoord, pixelRatio, projection);
  };
}

export function nullTileUrlFunction(): undefined {
  return undefined;
}
