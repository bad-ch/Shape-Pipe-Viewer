import {fromUrl, fromUrls} from 'geotiff';
import DTMGeoTIFF, {type GeoTIFFLike, type Options as DTMGeoTIFFOptions} from './DTMGeoTIFF';

export type Options = Omit<DTMGeoTIFFOptions, 'blob' | 'arrayBuffer' | 'geotiff' | 'url'> & {
  /** URL of the Cloud Optimized GeoTIFF (read with HTTP range requests). */
  url: string;
  /** External overview files (`.ovr`) for a GeoTIFF without internal overviews. */
  overviewUrls?: string[];
  /** Accept servers that ignore `Range` and send the whole file (default false). */
  allowFullFile?: boolean;
};

/**
 * DTM from a Cloud Optimized GeoTIFF: header + only the tiles of the overview/window needed for the visible
 * terrain tiles are fetched with HTTP range requests (the server must allow `Range`, and CORS for it in browsers).
 */
export default class DTMCOG extends DTMGeoTIFF {
  constructor(options: Options) {
    super(options);
  }

  protected override async open_(): Promise<GeoTIFFLike> {
    const o = this.options_ as Options;
    const remote = {
      headers: o.headers,
      credentials: o.credentials,
      maxRanges: o.maxRanges ?? 0,
      allowFullFile: o.allowFullFile ?? false,
      blockSize: o.blockSize ?? 65536,
      cacheSize: o.cacheSize ?? 100,
    };
    return o.overviewUrls?.length ? fromUrls(o.url, o.overviewUrls, remote) : fromUrl(o.url, remote);
  }

  protected override onOpened_(imageCount: number): void {
    const first = this.levels_[0];
    if (imageCount === 1 && Math.max(first.width, first.height) > 2048) {
      console.warn(`DTMCOG: ${(this.options_ as Options).url} has no overviews (${first.width}×${first.height}); coarse terrain tiles will read much more data than necessary`);
    }
  }
}
