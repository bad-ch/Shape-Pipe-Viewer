// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import SpvMap from '../src/Map';
import View from '../src/View';
import Layer from '../src/layer/Layer';
import TerrainLayer from '../src/layer/Terrain';
import DTMFlat from '../src/source/DTMFlat';
import type {DrapeRequest} from '../src/render/FrameState';

// jsdom has no canvas: the textures only need to be composed
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({save() {}, restore() {}} as any);

class Drape extends Layer {
  drawn = 0;
  override isDrapeable(): boolean {
    return true;
  }
  override drawTo(_request: DrapeRequest): Promise<void> {
    this.drawn++;
    return Promise.resolve();
  }
}

/** A 3D layer with heights of its own. */
class Solid extends Layer {
  override isSceneLayer(): boolean {
    return true;
  }
}

function setup(...extra: Layer[]) {
  const view = new View({center: [0, 0], zoom: 10, projection: 'EPSG:3857'});
  const drape = new Drape({});
  const terrain = new TerrainLayer({source: new DTMFlat({elevation: 500})});
  const map = new SpvMap({controls: [], interactions: [], view, layers: [terrain, drape, ...extra]});
  view.setViewportSize([800, 600]);
  // frames without a GPU
  Object.assign(map, {renderer_: {initialized: true, render: () => {}, getMaxAnisotropy: () => 1, dispose: () => {}}});
  map.getSize = () => [800, 600];
  const frames = async (n = 30) => {
    for (let i = 0; i < n; i++) {
      (map as any).renderFrame_(i * 16);
      await new Promise((resolve) => setTimeout(resolve));
    }
  };
  const meshes = () => map.getSceneRoot().getObjectByName('terrain')!.children.filter((m) => m.visible);
  return {map, view, terrain, drape, frames, meshes};
}

describe('hidden terrain', () => {
  it('is replaced by a flat ground at 0 m with the 2D layers on it, until shown again', async () => {
    const {map, view, terrain, drape, frames, meshes} = setup();
    await frames();
    expect(map.getElevation([0, 0])).toBe(500);
    expect(view.getCenterElevation()).toBe(500);
    const drawn = drape.drawn;

    terrain.setVisible(false);
    await frames();
    expect(map.getTerrain()).toBe(terrain);
    expect(map.getSceneRoot().getObjectByName('terrain')!.visible).toBe(true);
    expect(meshes().length).toBeGreaterThan(0);
    expect(drape.drawn).toBeGreaterThan(drawn);
    expect(map.getElevation([0, 0])).toBe(0);
    expect(view.getCenterElevation()).toBe(0);

    terrain.setVisible(true);
    await frames();
    expect(map.getElevation([0, 0])).toBe(500);
    expect(view.getCenterElevation()).toBe(500);
  });

  it('leaves the view at data which has heights of its own', async () => {
    const {view, terrain, frames} = setup(new Solid({}));
    await frames();
    terrain.setVisible(false);
    await frames();
    expect(view.getCenterElevation()).toBe(500);
  });

  it('gives way to another visible terrain', async () => {
    const {map, terrain, frames} = setup();
    const other = new TerrainLayer({source: new DTMFlat({elevation: 100})});
    map.addLayer(other);
    terrain.setVisible(false);
    await frames();
    expect(map.getTerrain()).toBe(other);
    expect(terrain.isFlat()).toBe(false);
    expect(map.getElevation([0, 0])).toBe(100);
  });
});
