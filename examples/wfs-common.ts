// Shared setup of the WFS examples: Swiss cadastral survey (Amtliche Vermessung) WFS of geodienste.ch
// (WFS 1.1.0 + 2.0.0, GeoJSON output, native CRS EPSG:2056) and the styling of its land cover.
import proj4 from 'proj4';
import type Feature from 'spv/Feature';
import type {Extent} from 'spv/extent';
import TerrainLayer from 'spv/layer/Terrain';
import {bbox as bboxStrategy} from 'spv/loadingstrategy';
import {register as registerProj4} from 'spv/proj/proj4';
import WFS, {type Options as WFSOptions} from 'spv/source/WFS';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {awsTerrainTiles} from './common';

export const AV_WFS = 'https://geodienste.ch/db/av_0/deu';
export const AV_ATTR = 'Amtliche Vermessung © geodienste.ch';

/** Registers the Swiss LV95 projection (EPSG:2056) with proj4 and Shape-Pipe-Viewer. */
export function registerLV95(): void {
  if (!proj4.defs('EPSG:2056')) {
    proj4.defs('EPSG:2056', '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.439583333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs');
    registerProj4(proj4);
  }
}

/** Terrain refining down to z18, so that drapes are detailed enough for large scale (cadastral) vector data. */
export function detailedTerrain(): TerrainLayer {
  return new TerrainLayer({source: awsTerrainTiles(), minDrapeZoom: 6, maxZoom: 18, properties: {title: 'Terrain'}});
}

/** bbox strategy that skips the coarse, far away terrain tiles (dense data would be truncated by the feature limit there). */
export const detailedBbox = (extent: Extent): Extent[] => (extent[2] - extent[0] <= 1100 ? bboxStrategy(extent) : []);

export type LandCover = {
  /** Human readable (English) name of the class. */
  label: string;
  /** Opaque colour of the class, for legends and swatches. */
  color: string;
  style: Style;
};

function cover(label: string, color: string, fill: string, stroke?: string): LandCover {
  return {label, color, style: new Style({fill: new Fill({color: fill}), stroke: stroke ? new Stroke({color: stroke, width: 1}) : undefined})};
}

/** Land cover classes (attribute `Art` of `ms:LCSF`). */
const LAND_COVER: Record<string, LandCover> = {
  Gebaeude: cover('Building', '#be3c32', 'rgba(190,60,50,0.85)', '#7a2018'),
  Strasse_Weg: cover('Road / path', '#dcdcdc', 'rgba(250,250,250,0.7)'),
  Trottoir: cover('Pavement', '#c8c8c8', 'rgba(200,200,200,0.6)'),
  uebrige_befestigte: cover('Other sealed surface', '#aaaaaa', 'rgba(170,170,170,0.55)'),
  Verkehrsinsel: cover('Traffic island', '#969696', 'rgba(150,150,150,0.55)'),
  Bahn: cover('Railway', '#6e5a50', 'rgba(110,90,80,0.7)'),
  Gartenanlage: cover('Garden', '#78be64', 'rgba(120,190,100,0.55)'),
  uebrige_humusierte: cover('Other green space', '#96c878', 'rgba(150,200,120,0.45)'),
  Acker_Wiese_Weide: cover('Field / meadow', '#bedc78', 'rgba(190,220,120,0.5)'),
  geschlossener_Wald: cover('Forest', '#287832', 'rgba(40,120,50,0.6)'),
  Gewaesser_fliessendes: cover('River / stream', '#3c82ff', 'rgba(60,130,255,0.75)'),
  Gewaesser_stehendes: cover('Lake / pond', '#3c82ff', 'rgba(60,130,255,0.75)'),
  Wasserbecken: cover('Water basin', '#5aaaff', 'rgba(90,170,255,0.75)'),
};

const OTHER = cover('Other', '#ffc800', 'rgba(255,200,0,0.4)', '#b38600');

export function landCover(art: string): LandCover {
  return LAND_COVER[art] ?? {...OTHER, label: art ? art.replace(/_/g, ' ') : OTHER.label};
}

/**
 * The service sends no feature ids, so a polygon crossing two requested extents would be added twice (drawn darker,
 * selected twice). An id derived from class and geometry lets `VectorSource` skip the duplicates.
 */
export class DedupedWFS extends WFS {
  override addFeatures(features: Feature[]): void {
    for (const f of features) {
      const geometry = f.getGeometry();
      if (f.getId() === undefined && geometry) {
        let vertices = 0;
        geometry.forEachCoordinate(() => vertices++);
        f.setId(`${f.get('Art')}|${vertices}|${geometry.getExtent().map((v) => v.toFixed(2)).join()}`);
      }
    }
    super.addFeatures(features);
  }
}

/** WFS 2.0.0 source of the land cover polygons (LV95, paged, bbox strategy). */
export function landCoverSource(Source: new (options: WFSOptions) => WFS = WFS): WFS {
  registerLV95();
  return new Source({
    url: AV_WFS,
    typeNames: 'ms:LCSF',
    version: '2.0.0',
    srsName: 'EPSG:2056',
    outputFormat: 'application/json; subtype=geojson',
    strategy: detailedBbox,
    pageSize: 1000,
    maxPages: 5,
    attributions: AV_ATTR,
  });
}
