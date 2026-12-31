import type {Coordinate} from '../extent';
import {toLonLat} from '../proj';
import type {FrameState} from '../render/FrameState';
import DirectionalLight, {type DirectionalLightOptions} from './DirectionalLight';

/**
 * Solar position (NOAA low-precision algorithm).
 * @returns `azimuth` (degrees clockwise from north) and `elevation` (degrees above the horizon)
 */
export function getSunPosition(date: Date, longitude: number, latitude: number): {azimuth: number; elevation: number} {
  const rad = Math.PI / 180;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const epsilon = (23.439 - 0.0000004 * n) * rad;
  const ra = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(epsilon) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = (((gmst * 15 + longitude) * rad) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const ha = lst - ra;
  const lat = latitude * rad;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  const el = Math.asin(sinEl);
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.sin(lat) * Math.cos(ha));
  return {azimuth: (((az / rad) % 360) + 360) % 360, elevation: el / rad};
}

export type SunLightOptions = Omit<DirectionalLightOptions, 'azimuth' | 'elevation'> & {
  /** Date/time of the sun position (default now). */
  date?: Date;
  /** Fixed `[lon, lat]`; default: current view centre. */
  lonLat?: Coordinate;
};

/** Directional light driven by the sun position for a date and location. */
export default class SunLight extends DirectionalLight {
  private date_: Date;
  private lonLat_: Coordinate | null;

  constructor(options: SunLightOptions = {}) {
    super(options);
    this.date_ = options.date ?? new Date();
    this.lonLat_ = options.lonLat ?? null;
  }

  getDate(): Date {
    return this.date_;
  }
  setDate(date: Date): void {
    this.date_ = date;
    this.changed();
  }
  setLonLat(lonLat: Coordinate | null): void {
    this.lonLat_ = lonLat;
    this.changed();
  }

  override update(frameState: FrameState): void {
    const ll = this.lonLat_ ?? toLonLat(frameState.viewState.center, frameState.viewState.projection);
    const {azimuth, elevation} = getSunPosition(this.date_, ll[0], ll[1]);
    // below the horizon: keep the light slightly above to avoid a black map and fade intensity
    this.object3D_.visible = this.getVisible() && elevation > -2;
    this.set('azimuth', azimuth, true);
    this.set('elevation', Math.max(elevation, 1), true);
    super.update(frameState);
  }
}
