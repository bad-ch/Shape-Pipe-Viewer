import {PMTiles, FetchSource, TileType} from 'pmtiles';
import VectorTileSource, {type Options as VectorTileOptions} from './VectorTile';
import {createXYZ} from '../tilegrid';
import {fromLonLat} from '../proj';
import type {Extent} from '../extent';

export const ATTRIBUTION =
  '<a href="https://protomaps.com" target="_blank">Protomaps</a> &#169; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors';

export type Options = Omit<VectorTileOptions, 'url' | 'urls' | 'tileGrid' | 'state' | 'tileUrlFunction' | 'projection' | 'minZoom' | 'maxZoom' | 'maxResolution'> & {
  /** URL of a `.pmtiles` archive (the server has to answer range requests), or a `PMTiles` instance, e.g. of a local file. */
  url: string | PMTiles;
};

/**
 * `spv/source/Protomaps` – vector tiles (MVT) of a [Protomaps](https://protomaps.com) PMTiles archive: one file for all
 * tiles, read with HTTP range requests, no tile server. Zoom levels and extent are those of the archive.
 */
export default class Protomaps extends VectorTileSource {
  private archive_: PMTiles;
  private extent_: Extent | undefined;

  constructor(options: Options) {
    super({attributions: ATTRIBUTION, ...options, url: undefined, urls: undefined, projection: 'EPSG:3857', state: 'loading'});
    const {url, headers} = options;
    this.archive_ = typeof url === 'string' ? new PMTiles(new FetchSource(url, new Headers(headers))) : url;
    this.archive_
      .getHeader()
      .then((header) => {
        if (header.tileType !== TileType.Mvt) throw new Error('Protomaps: the archive does not contain vector tiles (MVT)');
        // deeper views use the tiles of the last zoom level of the archive
        this.tileGrid = createXYZ({minZoom: header.minZoom, maxZoom: header.maxZoom, tileSize: options.tileSize ?? 512});
        this.extent_ = [...fromLonLat([header.minLon, header.minLat]), ...fromLonLat([header.maxLon, header.maxLat])] as Extent;
        const key = this.archive_.source.getKey();
        this.setTileUrlFunction((coord) => `${key}#${coord!.join('/')}`, key);
        this.setState('ready');
      })
      .catch((error) => {
        console.error(error);
        this.setState('error');
      });
  }

  /** The archive, e.g. for its metadata (`getMetadata()`). */
  getArchive(): PMTiles {
    return this.archive_;
  }

  /** Area covered by the archive (in EPSG:3857); `undefined` until the source is ready. */
  override getExtent(): Extent | undefined {
    return this.extent_;
  }

  protected override async fetchTileData(_src: string, [z, x, y]: number[]): Promise<ArrayBuffer | undefined> {
    return (await this.archive_.getZxy(z, x, y, AbortSignal.timeout(this.request_.timeout!)))?.data;
  }
}
