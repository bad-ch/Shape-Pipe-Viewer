import {describe, expect, it} from 'vitest';
import TerrainLayer from '../src/layer/Terrain';
import SpvMap from '../src/Map';
import DTMFlat from '../src/source/DTMFlat';
import View from '../src/View';

const map2d = (view = new View({center: [0, 0], zoom: 10, tilt: 1}), layers: TerrainLayer[] = []) => new SpvMap({mode: '2d', view, layers});

describe('2D map', () => {
  it('is 3D unless asked for', () => {
    const map = new SpvMap({view: {center: [0, 0], zoom: 10, tilt: 1}});
    expect(map.getMode()).toBe('3d');
    expect(map.getView().isTopDown()).toBe(false);
    expect(map.getView().getTilt()).toBe(1);
  });

  it('looks straight down whatever sets the tilt', () => {
    const view = map2d().getView();
    expect(view.getTilt()).toBe(0);
    expect(view.getMaxTilt()).toBe(0);
    view.setTilt(1);
    view.adjustTilt(0.5);
    view.setMaxTilt(1.2);
    expect(view.getTilt()).toBe(0);
    view.animate({tilt: 1, duration: 0});
    view.updateAnimations();
    expect(view.getTilt()).toBe(0);
    view.setCamera({position: [0, -1000, 1000], target: [0, 0, 0]});
    expect(view.getTilt()).toBe(0);
    expect(view.getCenter()).toEqual([0, 0]);
  });

  it('also locks a view set later, and still rotates it', () => {
    const map = map2d();
    map.setView(new View({center: [0, 0], zoom: 5, tilt: 0.8}));
    const view = map.getView();
    expect(view.getTilt()).toBe(0);
    view.setRotation(1);
    expect(view.getRotation()).toBe(1);
  });

  it('has a flat ground instead of its terrain layers', () => {
    const relief = new TerrainLayer({source: new DTMFlat({elevation: 1000})});
    const map = map2d(undefined, [relief]);
    expect(map.getTerrain()).not.toBe(relief);
    map.setTerrain(relief);
    expect(map.getTerrain()).not.toBe(relief);
    expect(map.getSceneRoot().children.filter((o) => o.name === 'terrain')).toHaveLength(1);
    map.removeLayer(relief);
    expect(map.getSceneRoot().children.filter((o) => o.name === 'terrain')).toHaveLength(1);
  });
});
