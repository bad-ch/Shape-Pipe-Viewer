// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import * as THREE from 'three';
import SpvMap from '../src/Map';
import View from '../src/View';
import Layer from '../src/layer/Layer';
import TerrainLayer from '../src/layer/Terrain';
import DTMFlat from '../src/source/DTMFlat';
import type {DrapeRequest} from '../src/render/FrameState';

/** A draped layer that holds back the texture of the tiles `blocked` says so. */
class Drape extends Layer {
  blocked: (request: DrapeRequest) => boolean = () => false;
  private waiting_: Array<() => void> = [];
  drawn = 0;
  /** Western edge and width of the textures asked for. */
  asked: number[][] = [];

  override isDrapeable(): boolean {
    return true;
  }

  override drawTo(request: DrapeRequest): Promise<void> {
    this.drawn++;
    this.asked.push([request.extent[0], request.extent[2] - request.extent[0]]);
    return this.blocked(request) ? new Promise((resolve) => this.waiting_.push(resolve)) : Promise.resolve();
  }

  release(): void {
    this.blocked = () => false;
    for (const resolve of this.waiting_.splice(0)) resolve();
  }
}

/** A quad tree of two levels: the world and its four tiles. */
function setup(drape?: Drape) {
  const view = new View({center: [0, 0], zoom: 2, projection: 'EPSG:3857'});
  view.setVerticalScale(1);
  const map = new SpvMap({controls: [], interactions: [], view});
  const source = new DTMFlat();
  const load = vi.spyOn(source, 'loadElevationTile');
  const terrain = new TerrainLayer({source, maxZoom: 1});
  map.addLayer(terrain);
  if (drape) map.addLayer(drape);
  const camera = new THREE.PerspectiveCamera();
  let index = 0;
  let west = false;
  let height = 1e6; // close: the four tiles; far away: the world in one tile
  let eye: unknown;
  const frame = async () => {
    camera.position.set(0, height, 0);
    terrain.renderScene({
      index: ++index,
      map,
      viewState: view.getState(),
      size: [800, 600],
      sseFactor: 1,
      unitScale: 1,
      verticalScale: 1,
      camera,
      // the whole world, or only its western half
      frustum: {intersectsBox: (box: THREE.Box3) => !west || box.min.x < -1},
      requestRender: () => {},
      eye,
    } as any);
    await new Promise((resolve) => setTimeout(resolve));
  };
  return {
    map,
    load,
    frames: async (n: number) => {
      for (let i = 0; i < n; i++) await frame();
    },
    onlyWest: (v: boolean) => (west = v),
    setHeight: (v: number) => (height = v),
    /** An eye of a line of sight at `[x, -northing]`, analysing `range` around it. */
    setEye: (x: number, z: number, range: number) => (eye = {position: new THREE.Vector3(x, 0, z), range, resolution: 512, cameras: []}),
    terrain,
    /** Levels of the tiles that are visible. */
    levels: () => map.getSceneRoot().getObjectByName('terrain')!.children.filter((m) => m.visible).map((m) => Number(m.userData.tile.split('/')[0])),
  };
}

describe('TerrainLayer levels of detail', () => {
  it('keeps the detail when turning brings neighbouring tiles into view', async () => {
    const t = setup();
    t.onlyWest(true);
    await t.frames(6);
    expect(t.levels()).toEqual([1, 1]);
    expect(t.load).toHaveBeenCalledTimes(3); // the world and the two tiles in view: nothing ahead
    t.onlyWest(false);
    await t.frames(1); // at once: no fall back to the parent while the others load
    expect(t.levels()).toEqual([1, 1, 1, 1]);
  });

  it('loads the ground around the eye of a line of sight, also where the camera does not look', async () => {
    const context = new Proxy({} as any, {get: (target, p) => (p in target ? target[p] : () => {})});
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const drape = new Drape({});
    const t = setup(drape);
    t.onlyWest(true);
    t.setEye(1e7, -5e6, 1e6); // in the north east
    await t.frames(10);
    expect(t.levels()).toEqual([1, 1, 1]); // the two western tiles and the one of the eye
    expect(t.load).toHaveBeenCalledTimes(4);
    // textures only for what the camera sees
    expect(drape.asked.filter(([west, width]) => west >= 0 && width < 3e7)).toEqual([]);
    expect(t.terrain.isLoading()).toBe(false);
    getContext.mockRestore();
  });

  it('redraws the textures for changes of draped layers only', async () => {
    const context = new Proxy({} as any, {get: (target, p) => (p in target ? target[p] : () => {})});
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const drape = new Drape({});
    const t = setup(drape);
    const other = new Layer({});
    t.map.addLayer(other);
    await t.frames(10);
    const drawn = drape.drawn;
    other.changed();
    other.setOpacity(0.5);
    await t.frames(5);
    expect(drape.drawn).toBe(drawn);
    drape.changed();
    await t.frames(5);
    expect(drape.drawn).toBeGreaterThan(drawn);
    getContext.mockRestore();
  });

  it('keeps the finer tiles until the coarser one has its texture', async () => {
    const context = new Proxy({} as any, {get: (target, p) => (p in target ? target[p] : () => {})});
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const drape = new Drape({});
    drape.blocked = (request) => request.extent[2] - request.extent[0] > 3e7; // the world tile
    const t = setup(drape);
    await t.frames(10);
    expect(t.levels()).toEqual([1, 1, 1, 1]);
    t.setHeight(1e9);
    await t.frames(3);
    expect(t.levels()).toEqual([1, 1, 1, 1]);
    drape.release();
    await t.frames(3);
    expect(t.levels()).toEqual([0]);
    getContext.mockRestore();
  });
});
