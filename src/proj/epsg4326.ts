import Projection from './Projection';
import type {Extent} from '../extent';

export const RADIUS = 6378137;
export const EXTENT: Extent = [-180, -90, 180, 90];
export const METERS_PER_UNIT = (Math.PI * RADIUS) / 180;

export class EPSG4326Projection extends Projection {
  constructor(code: string, axisOrientation?: string) {
    super({
      code,
      units: 'degrees',
      extent: EXTENT,
      axisOrientation,
      global: true,
      metersPerUnit: METERS_PER_UNIT,
      worldExtent: EXTENT,
    });
  }
}

export const PROJECTIONS: Projection[] = [
  new EPSG4326Projection('CRS:84'),
  new EPSG4326Projection('EPSG:4326', 'neu'),
  new EPSG4326Projection('urn:ogc:def:crs:OGC:1.3:CRS84'),
  new EPSG4326Projection('urn:ogc:def:crs:OGC:2:84'),
  new EPSG4326Projection('http://www.opengis.net/def/crs/OGC/1.3/CRS84'),
  new EPSG4326Projection('http://www.opengis.net/gml/srs/epsg.xml#4326', 'neu'),
  new EPSG4326Projection('urn:x-ogc:def:crs:EPSG:4326', 'neu'),
];
