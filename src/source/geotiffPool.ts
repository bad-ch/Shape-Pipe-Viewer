import {Pool} from 'geotiff';

let defaultPool: Pool | null | undefined;

/**
 * Worker pool shared by the GeoTIFF based DTM sources: blocks are decompressed off the main thread, in parallel.
 * `null` where there are no web workers (e.g. Node), then decoding runs on the calling thread.
 */
export function getDefaultPool(): Pool | null {
  if (defaultPool === undefined) {
    defaultPool =
      typeof window !== 'undefined' && typeof Worker !== 'undefined'
        ? new Pool(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)))
        : null;
  }
  return defaultPool;
}
