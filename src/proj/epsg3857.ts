import Projection from './Projection';
import type {Extent} from '../extent';

export const RADIUS = 6378137;
export const HALF_SIZE = Math.PI * RADIUS;
export const EXTENT: Extent = [-HALF_SIZE, -HALF_SIZE, HALF_SIZE, HALF_SIZE];
export const WORLD_EXTENT: Extent = [-180, -85, 180, 85];
export const MAX_SAFE_Y = RADIUS * Math.log(Math.tan(Math.PI / 2));

export class EPSG3857Projection extends Projection {
  constructor(code: string) {
    super({
      code,
      units: 'm',
      extent: EXTENT,
      global: true,
      worldExtent: WORLD_EXTENT,
      getPointResolution: (resolution, point) => resolution / Math.cosh(point[1] / RADIUS),
    });
  }
}

export const PROJECTIONS: Projection[] = [
  new EPSG3857Projection('EPSG:3857'),
  new EPSG3857Projection('EPSG:102100'),
  new EPSG3857Projection('EPSG:102113'),
  new EPSG3857Projection('EPSG:900913'),
  new EPSG3857Projection('http://www.opengis.net/def/crs/EPSG/0/3857'),
  new EPSG3857Projection('http://www.opengis.net/gml/srs/epsg.xml#3857'),
  new EPSG3857Projection('urn:ogc:def:crs:EPSG:6.18:3:3857'),
];

export function fromEPSG4326(input: number[], output?: number[], dimension = 2, stride?: number): number[] {
  const length = input.length;
  const step = stride ?? dimension;
  output = output ?? new Array(length);
  for (let i = 0; i < length; i += step) {
    const x = (RADIUS * Math.PI * input[i]) / 180;
    let y = RADIUS * Math.log(Math.tan((Math.PI * (+input[i + 1] + 90)) / 360));
    if (y > HALF_SIZE) y = HALF_SIZE;
    else if (y < -HALF_SIZE) y = -HALF_SIZE;
    output[i] = x;
    output[i + 1] = y;
    for (let j = 2; j < step; ++j) output[i + j] = input[i + j];
  }
  return output;
}

export function toEPSG4326(input: number[], output?: number[], dimension = 2, stride?: number): number[] {
  const length = input.length;
  const step = stride ?? dimension;
  output = output ?? new Array(length);
  for (let i = 0; i < length; i += step) {
    output[i] = (180 * input[i]) / (RADIUS * Math.PI);
    output[i + 1] = (360 * Math.atan(Math.exp(input[i + 1] / RADIUS))) / Math.PI - 90;
    for (let j = 2; j < step; ++j) output[i + j] = input[i + j];
  }
  return output;
}
