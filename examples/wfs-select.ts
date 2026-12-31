// WFS feature selection: click, Shift/Ctrl click and box selection on the draped land cover polygons of a WFS layer.
import type Feature from 'spv/Feature';
import {createEmpty, extend, getCenter, type Coordinate} from 'spv/extent';
import {all, platformModifierKeyOnly, primaryAction} from 'spv/events/condition';
import GeoJSON from 'spv/format/GeoJSON';
import DragBox, {type DragBoxEvent} from 'spv/interaction/DragBox';
import VectorLayer from 'spv/layer/Vector';
import Vector3DLayer from 'spv/layer/Vector3D';
import type SpvMap from 'spv/Map';
import type MapBrowserEvent from 'spv/MapBrowserEvent';
import VectorSource from 'spv/source/Vector';
import Fill from 'spv/style/Fill';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {createMap, type Example} from './common';
import {containsCoordinate, areaOf, FeatureSelection, intersectsRing} from './selection';
import {SelectionPanel, type Tool} from './selection-panel';
import {DedupedWFS, detailedTerrain, landCover, landCoverSource} from './wfs-common';

/** Larger selections are shown by their draped fill only: hundreds of glowing outlines would swamp the map. */
const MAX_GLOWING = 40;

const outline = (color: string, width: number) => new Style({stroke: new Stroke({color, width})});

/**
 * Glowing outlines on top of the terrain. The layer is not added to the map's layers: it is rendered through the
 * `precompose` event, so that changing it (on every hover) does not re-compose the textures draped on the terrain.
 */
function glowOverlay(map: SpvMap, glow: string, core: string): (features: Feature[]) => void {
  const source = new VectorSource();
  const layer = new Vector3DLayer({
    source,
    altitudeMode: 'clampToGround',
    heightOffset: 0.6,
    maxSegmentLength: 3,
    style: [outline(core, 2.5), outline(glow, 9)],
  });
  layer.attachToScene(map);
  map.on('precompose', (e: any) => layer.renderScene(e.frameState));
  return (features) => {
    source.clear();
    source.addFeatures(features);
  };
}

/** Ground footprint of a screen box; the sides are sampled so that they follow tilted and hilly terrain. */
function footprint(map: SpvMap, [x0, y0]: number[], [x1, y1]: number[]): Coordinate[] {
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const steps = 8;
  return corners.flatMap(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4];
    return Array.from({length: steps}, (_, k) => map.getCoordinateFromPixel([ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps])).filter((c): c is Coordinate => !!c);
  });
}

function download(features: Feature[]): void {
  const json = new GeoJSON().writeFeaturesObject(features, {featureProjection: 'EPSG:3857', dataProjection: 'EPSG:4326'});
  // the ids are internal (see DedupedWFS)
  for (const f of json.features) delete f.id;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(json, null, 2)], {type: 'application/geo+json'}));
  link.download = 'selection.geojson';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function zoomTo(map: SpvMap, features: Feature[]): void {
  if (!features.length) return;
  const extent = features.reduce((e, f) => extend(e, f.getGeometry()!.getExtent()), createEmpty());
  const view = map.getView();
  // some room around the features (the camera is tilted), but no closer than zoom 19
  const resolution = Math.max(view.getResolutionForExtent(extent) * 1.8, view.getResolutionForZoom(19));
  view.flyTo({center: getCenter(extent), resolution, duration: 900});
}

const example: Example = {
  id: 'wfs-select',
  group: 'Interaction',
  title: 'WFS feature selection',
  description:
    'Select one or more features of a WFS 2.0.0 layer (geodienste.ch cadastral survey, land cover) – click, Shift/Ctrl click or drag a box. Area statistics, zoom to and GeoJSON export of the selection – Bern.',
  create: (target) => {
    const source = landCoverSource(DedupedWFS);
    const layer = new VectorLayer({properties: {title: 'Land cover (WFS)'}, source, renderBuffer: 10, style: (f: any) => landCover(f.get('Art')).style});
    const selectedSource = new VectorSource();
    const selectedLayer = new VectorLayer({
      properties: {title: null}, // part of the selection tool, not a data layer
      source: selectedSource,
      renderBuffer: 10,
      style: [
        new Style({fill: new Fill({color: 'rgba(0,190,255,0.55)'}), stroke: new Stroke({color: '#00466b', width: 3})}),
        outline('#ffffff', 1),
      ],
    });

    const map = createMap(target, {
      center: [7.4474, 46.948],
      zoom: 17,
      headingDeg: 20,
      tiltDeg: 48,
      osm: 0.6,
      terrain: detailedTerrain(),
      layers: [layer, selectedLayer],
    });

    const selection = new FeatureSelection();
    const selectedGlow = glowOverlay(map, 'rgba(0,220,255,0.4)', '#ffffff');
    const hoverGlow = glowOverlay(map, 'rgba(255,190,0,0.45)', '#ffd000');

    let hovered: Feature | null = null;
    const highlight = (feature: Feature | null) => {
      if (feature === hovered) return;
      hovered = feature;
      hoverGlow(feature ? [feature] : []);
    };

    let tool: Tool = 'click';
    const setTool = (next: Tool) => {
      tool = next;
      panel.showTool(tool);
      map.getViewport()!.style.cursor = tool === 'box' ? 'crosshair' : '';
    };

    const panel = new SelectionPanel(target, selection, {
      setTool,
      highlight,
      zoomTo: (features) => zoomTo(map, features),
      download,
    });
    setTool('click');

    selection.onChange(() => {
      const features = selection.getArray();
      selectedSource.clear();
      selectedSource.addFeatures(features);
      selectedGlow(features.length <= MAX_GLOWING ? features : []);
    });

    /** The feature below a map coordinate; the smallest one where several overlap. */
    const featureAt = ([x, y]: Coordinate): Feature | null =>
      (layer.getVisible() ? source.getFeaturesInExtent([x, y, x, y]) : [])
        .filter((f) => containsCoordinate(f, [x, y]))
        .sort((a, b) => areaOf(a) - areaOf(b))[0] ?? null;

    const additive = (e: MapBrowserEvent<any>) => e.originalEvent.shiftKey || e.originalEvent.ctrlKey || e.originalEvent.metaKey;

    map.on('singleclick', (e: any) => {
      const feature = e.coordinate ? featureAt(e.coordinate) : null;
      if (!additive(e)) selection.set(feature ? [feature] : []);
      else if (feature) selection.toggle(feature);
      if (feature) panel.showTooltip(feature, e.pixel);
    });

    // Ctrl/⌘ + drag draws a box in both tools, the box tool also with a plain drag
    const dragBox = new DragBox({
      condition: all(primaryAction, (e) => tool === 'box' || platformModifierKeyOnly(e)),
      onBoxEnd: (e: DragBoxEvent) => {
        const ring = footprint(map, e.startPixel, e.endPixel);
        if (ring.length < 3 || !layer.getVisible()) return;
        const inside = source.getFeatures().filter((f) => intersectsRing(f, ring));
        if (additive(e.mapBrowserEvent)) selection.add(inside);
        else selection.set(inside);
      },
    });
    map.addInteraction(dragBox);

    // hover: hit test at most once per frame, not while dragging or with touch
    let pointer: MapBrowserEvent<any> | null = null;
    const hover = () => {
      const e = pointer;
      pointer = null;
      if (!e) return;
      const feature = e.coordinate ? featureAt(e.coordinate) : null;
      highlight(feature);
      panel.showTooltip(feature, e.pixel);
      map.getViewport()!.style.cursor = tool === 'box' ? 'crosshair' : feature ? 'pointer' : '';
    };
    const leave = () => {
      pointer = null;
      highlight(null);
      panel.showTooltip(null);
    };
    map.on('pointermove', (e: any) => {
      if (e.originalEvent.pointerType === 'touch') return;
      if (!pointer) requestAnimationFrame(hover);
      pointer = e;
    });
    map.on('pointerdrag', leave);
    map.getViewport()!.addEventListener('pointerleave', leave);
    map.getViewport()!.addEventListener('wheel', leave, {passive: true});

    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest?.('input,select,textarea')) return;
      if (e.key === 'Escape') selection.clear();
      else if (e.key.toLowerCase() === 'b') setTool('box');
      else if (e.key.toLowerCase() === 'v') setTool('click');
    });

    return map;
  },
};

export default example;
