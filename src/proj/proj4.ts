import Projection from './Projection';
import type {Coordinate} from '../extent';
import {
  addCoordinateTransforms,
  addProjection,
  get,
  normalizeCode,
  setProjectionLookup,
} from '../proj';
import type {Units} from './Units';

type Proj4 = any;

/**
 * Registers proj4 with spv (same API as `spv/proj/proj4.register`):
 * every proj4 definition becomes a Projection, unknown codes are resolved lazily from `proj4.defs`.
 */
export function register(proj4: Proj4): void {
  const registerCode = (code: string): Projection | null => {
    const def = proj4.defs(code);
    if (!def) {
      return null;
    }
    const p4 = proj4(code);
    let units: Units = (def.units as Units) || (p4.oProj?.units as Units) || 'm';
    if (def.projName === 'longlat' || def.proj === 'longlat') {
      units = 'degrees';
    }
    const projection = new Projection({
      code,
      units,
      axisOrientation: def.axis || 'enu',
      metersPerUnit: def.to_meter,
      global: false,
    });
    addProjection(projection);
    const wgs = get('EPSG:4326')!;
    addCoordinateTransforms(
      wgs,
      projection,
      (c: Coordinate) => proj4('EPSG:4326', code, c),
      (c: Coordinate) => proj4(code, 'EPSG:4326', c),
    );
    return projection;
  };
  setProjectionLookup((code) => registerCode(normalizeCode(code)));
  const names = Object.keys(proj4.defs).filter((k) => /^[A-Za-z]+:/.test(k));
  for (const name of names) {
    if (!get(name)) {
      registerCode(name);
    }
  }
}
