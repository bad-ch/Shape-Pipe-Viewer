import XYZ, {type Options as XYZOptions} from './XYZ';

export const ATTRIBUTION = '&#169; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors.';

export type Options = Omit<XYZOptions, 'url' | 'urls'> & {
  /** Default `https://tile.openstreetmap.org/{z}/{x}/{y}.png`. */
  url?: string;
};

/** `spv/source/OSM` */
export default class OSM extends XYZ {
  constructor(options: Options = {}) {
    super({
      attributions: ATTRIBUTION,
      crossOrigin: 'anonymous',
      opaque: true,
      maxZoom: 19,
      ...options,
      url: options.url !== undefined ? options.url : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    });
  }
}

export {ATTRIBUTION as OSM_ATTRIBUTION};
