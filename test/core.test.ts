import {describe, expect, it} from 'vitest';
import Collection from '../src/Collection';
import {getCenter} from '../src/extent';
import {fromLonLat, getPointResolution, getUnitsPerMeter, toLonLat, transform, transformExtent} from '../src/proj';
import {createXYZ} from '../src/tilegrid';
import View from '../src/View';
import {getSunPosition} from '../src/light/SunLight';
import OlMap from '../src/Map';
import {register} from '../src/proj/proj4';
import proj4 from 'proj4';

describe('proj', () => {
  it('converts lon/lat <-> web mercator', () => {
    const c = fromLonLat([11.4, 47.3]);
    expect(c[0]).toBeCloseTo(1269042.195, 2);
    const ll = toLonLat(c);
    expect(ll[0]).toBeCloseTo(11.4, 8);
    expect(ll[1]).toBeCloseTo(47.3, 8);
  });

  it('supports proj4 registered CRS and URN codes', () => {
    proj4.defs('EPSG:32632', '+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs');
    register(proj4);
    const utm = transform([11.4, 47.3], 'EPSG:4326', 'urn:ogc:def:crs:EPSG::32632');
    expect(utm[0]).toBeCloseTo(681433, -2);
    const back = transform(utm, 'EPSG:32632', 'EPSG:3857');
    expect(back[0]).toBeCloseTo(1269042.195, 1);
    const e = transformExtent([10, 46, 12, 48], 'EPSG:4326', 'EPSG:3857');
    expect(e[0]).toBeLessThan(e[2]);
  });

  it('point resolution and units per metre follow the mercator scale', () => {
    const y = fromLonLat([0, 60])[1];
    expect(getPointResolution('EPSG:3857', 100, [0, y])).toBeCloseTo(50, 1);
    expect(getUnitsPerMeter('EPSG:3857', [0, y])).toBeCloseTo(2, 2);
    expect(getUnitsPerMeter('EPSG:4326', [10, 47])).toBeCloseTo(1 / 111195, 7);
  });
});

describe('tilegrid', () => {
  it('createXYZ gives the usual web mercator pyramid', () => {
    const g = createXYZ();
    expect(g.getResolution(0)).toBeCloseTo(156543.03392804097, 6);
    const tc = g.getTileCoordForCoordAndZ(fromLonLat([11.4, 47.3]), 10);
    expect(tc).toEqual([10, 544, 358]);
    const e = g.getTileCoordExtent(tc);
    expect(e[0]).toBeLessThan(1269042);
    expect(e[2]).toBeGreaterThan(1269042);
  });
});

describe('View (3D orbit camera)', () => {
  const make = (o = {}) => {
    const v = new View({center: [0, 0], resolution: 10, ...o});
    v.setViewportSize([1000, 800]);
    return v;
  };

  it('keeps zoom/resolution mapping of OpenLayers', () => {
    const v = new View({center: [0, 0], zoom: 5});
    v.setViewportSize([1000, 800]);
    expect(v.getZoom()).toBeCloseTo(5, 8);
    expect(v.getResolutionForZoom(0)).toBeCloseTo(156543.03392804097, 6);
  });

  it('top down camera looks at the centre; pixel ray hits the ground at the pixel offset', () => {
    const v = make();
    const g = v.getGroundPointForPixel([500, 400])!;
    expect(g[0]).toBeCloseTo(0, 6);
    expect(g[1]).toBeCloseTo(0, 6);
    const r = v.getGroundPointForPixel([600, 400])!;
    expect(r[0]).toBeCloseTo(1000, 3); // 100 px · 10 m/px
    const north = v.getGroundPointForPixel([500, 300])!;
    expect(north[1]).toBeCloseTo(1000, 3);
  });

  it('respects rotation (map rotated clockwise: screen up points north-west)', () => {
    const v = make({rotation: Math.PI / 2});
    const up = v.getGroundPointForPixel([500, 300])!;
    expect(up[0]).toBeCloseTo(-1000, 3);
    expect(up[1]).toBeCloseTo(0, 3);
  });

  it('tilt moves the camera away from the target and pixel projection round-trips', () => {
    const v = make({tilt: 1, rotation: 0.3, centerElevation: 500});
    const cam = v.getCameraState();
    expect(cam.position[2]).toBeGreaterThan(500);
    const p = v.getPixelForPosition([100, 50, 500])!;
    const g = v.getGroundPointForPixel(p, 500)!;
    expect(g[0]).toBeCloseTo(100, 4);
    expect(g[1]).toBeCloseTo(50, 4);
  });

  it('setCamera/lookAt convert to the orbit model', () => {
    const v = make();
    v.setCamera({position: [0, -5000, 5000], target: [0, 0, 0]});
    expect(v.getTilt()).toBeCloseTo(Math.PI / 4, 6);
    expect(v.getRotation()).toBeCloseTo(0, 6);
    const pos = v.getCameraPosition();
    expect(pos[1]).toBeCloseTo(-5000, 3);
    expect(pos[2]).toBeCloseTo(5000, 3);
    v.setCamera({position: [0, 0, 3000], heading: Math.PI / 2, tilt: 0.5});
    expect(v.getRotation()).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('zoom about an anchor keeps the anchor under the pointer', () => {
    const v = make({tilt: 0.6, centerElevation: 200});
    const px = [700, 300];
    const anchor = v.getGroundPointForPixel(px, 200)!;
    v.adjustResolution(0.5, [anchor[0], anchor[1], 200]);
    const after = v.getGroundPointForPixel(px, 200)!;
    expect(after[0]).toBeCloseTo(anchor[0], 4);
    expect(after[1]).toBeCloseTo(anchor[1], 4);
  });

  it('animates towards the target', () => {
    const v = make();
    v.animate({center: [1000, 0], zoom: 8, tilt: 0.5, duration: 100});
    const t0 = performance.now();
    v.updateAnimations(t0 + 1000);
    expect(v.getCenter()![0]).toBeCloseTo(1000, 6);
    expect(v.getTilt()).toBeCloseTo(0.5, 6);
    expect(v.getZoom()).toBeCloseTo(8, 6);
  });
});

describe('lights', () => {
  it('computes plausible solar positions', () => {
    const noon = getSunPosition(new Date(Date.UTC(2026, 5, 21, 11, 15, 0)), 11.4, 47.3);
    expect(noon.elevation).toBeGreaterThan(60);
    expect(Math.abs(noon.azimuth - 180)).toBeLessThan(10);
    const night = getSunPosition(new Date(Date.UTC(2026, 5, 21, 0, 0, 0)), 11.4, 47.3);
    expect(night.elevation).toBeLessThan(0);
  });
});

describe('Map (no DOM)', () => {
  it('works headless: layers, scene conversion and lights', () => {
    const map = new OlMap({view: new View({center: fromLonLat([11.4, 47.3]), zoom: 10}), controls: [], interactions: []});
    expect(map.getLights().getLength()).toBe(2);
    map.getView().setViewportSize([800, 600]);
    const c = fromLonLat([11.4, 47.3]);
    const v = map.toScene([c[0] + 100, c[1] + 50, 20]);
    expect(map.fromScene(v)[0]).toBeCloseTo(c[0] + 100, 6);
    expect(new Collection([1, 2]).getLength()).toBe(2);
  });
});
