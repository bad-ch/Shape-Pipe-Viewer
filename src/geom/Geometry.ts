import type {Coordinate, Extent} from '../extent';
import {boundingExtent, createEmpty, extend, extendCoordinate} from '../extent';
import BaseObject from '../Object';
import {getTransform, type ProjectionLike} from '../proj';

export type GeometryType = 'Point' | 'LineString' | 'LinearRing' | 'Polygon' | 'MultiPoint' | 'MultiLineString' | 'MultiPolygon' | 'GeometryCollection' | 'Circle';

/** `spv/geom/Geometry` – coordinates are always XY (an optional Z is kept as third element). */
export default abstract class Geometry extends BaseObject {
  abstract getType(): GeometryType;
  abstract getCoordinates(): any;
  abstract setCoordinates(coordinates: any): void;
  abstract clone(): Geometry;
  /** Calls `fn` for every position. */
  abstract forEachCoordinate(fn: (c: Coordinate) => void): void;
  abstract applyTransform(fn: (input: number[], output?: number[], dimension?: number) => number[]): void;

  getExtent(dest?: Extent): Extent {
    const extent = dest ?? createEmpty();
    this.forEachCoordinate((c) => extendCoordinate(extent, c));
    return extent;
  }

  intersectsExtent(extent: Extent): boolean {
    const e = this.getExtent();
    return e[0] <= extent[2] && e[2] >= extent[0] && e[1] <= extent[3] && e[3] >= extent[1];
  }

  transform(source: ProjectionLike, destination: ProjectionLike): this {
    const t = getTransform(source, destination);
    this.applyTransform(t);
    this.changed();
    return this;
  }
}

export {boundingExtent, extend};
