// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import CutBoxControl from '../src/control/CutBox';
import CutBox, {MIN_CUT_SIZE} from '../src/cut/CutBox';
import type {CutHandle} from '../src/cut/CutGizmo';
import DragCutBox from '../src/interaction/DragCutBox';
import SpvMap from '../src/Map';
import View from '../src/View';

/** Metres per pixel at the equator. */
const resolution = (zoom: number) => 156543.03392804097 / 2 ** zoom;

describe('CutBoxControl', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    // jsdom has neither WebGPU nor WebGL
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup() {
    const target = document.body.appendChild(document.createElement('div'));
    Object.defineProperties(target, {clientWidth: {value: 800}, clientHeight: {value: 600}});
    const map = new SpvMap({target, controls: [], interactions: [], view: {center: [0, 0], zoom: 18}});
    const control = new CutBoxControl();
    map.addControl(control);
    const find = <T extends Element>(selector: string) => target.querySelector<T>(selector)!;
    const toggle = find<HTMLButtonElement>('.spv-cutbox-toggle button');
    const drags = () => map.getInteractions().getArray().filter((i) => i instanceof DragCutBox);
    const type = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    return {map, control, find, toggle, drags, type, done: () => (map.setTarget(undefined), target.remove())};
  }

  it('switches a box on and off which cuts open the middle of the view', () => {
    const t = setup();
    const panel = t.find<HTMLElement>('.spv-cutbox-panel');
    expect([panel.hidden, t.map.getCutBox()]).toEqual([true, null]);

    t.toggle.click();
    const box = t.map.getCutBox()!;
    expect([t.control.isEnabled(), panel.hidden, t.toggle.getAttribute('aria-pressed'), t.drags().length]).toEqual([true, false, 'true', 1]);
    // 30 % of the view wide, three quarters of its height above the ground
    const width = Math.round(0.3 * 800 * resolution(18));
    const height = Math.round(width * 0.6);
    expect(box.getSize()).toEqual([width, width, height]);
    // looking north: the north side goes through the middle of the view
    expect(box.getCenter()).toEqual([0, -width / 2, height / 4]);
    // looking east
    t.map.getView().setRotation(-Math.PI / 2);
    t.control.reset();
    expect(box.getCenter()[0]).toBeCloseTo(-width / 2);
    expect(box.getCenter()[1]).toBeCloseTo(0);
    expect(t.find<HTMLInputElement>('.spv-cutbox-x input').value).toBe(String(width));

    t.toggle.click();
    expect([t.control.isEnabled(), panel.hidden, t.map.getCutBox(), t.drags().length]).toEqual([false, true, null, 0]);
    // the same box comes back
    t.toggle.click();
    expect(t.map.getCutBox()).toBe(box);
    t.done();
  });

  it('sets size and heading from the panel and resets them', () => {
    const t = setup();
    t.control.setEnabled(true);
    const box = t.control.getBox()!;
    const placed = box.getSize();
    t.type(t.find<HTMLInputElement>('.spv-cutbox-y input'), '12.5');
    t.type(t.find<HTMLInputElement>('.spv-cutbox-z input'), '');
    expect(box.getSize()).toEqual([placed[0], 12.5, placed[2]]);
    t.type(t.find<HTMLInputElement>('input[type=range]'), '90');
    expect(box.getHeading()).toBeCloseTo(Math.PI / 2);
    expect(t.find<HTMLOutputElement>('output').value).toBe('90°');
    // a change made elsewhere shows up in the panel
    box.setSize([7, 8, 9]);
    expect([...t.find('.spv-cutbox-panel').querySelectorAll<HTMLInputElement>('input[type=number]')].map((i) => i.value)).toEqual(['7', '8', '9']);

    t.find<HTMLButtonElement>('.spv-cutbox-panel button').click();
    expect([box.getSize(), box.getHeading()]).toEqual([placed, 0]);
    t.done();
  });

  it('brings a box left behind back into view', () => {
    const t = setup();
    t.control.setEnabled(true);
    const box = t.control.getBox()!;
    box.setSize([5, 5, 5]);
    t.control.setEnabled(false);
    t.map.getView().setCenter([10000, 0]);
    t.control.setEnabled(true);
    expect(box.getCenter()[0]).toBeCloseTo(10000);
    expect(box.getSize()).toEqual([5, 5, 5]);
    t.done();
  });
});

describe('DragCutBox', () => {
  /** A view straight down, north up, on a box of 10 m around the origin. */
  function setup(handle: CutHandle, heading = 0) {
    const view = new View({center: [0, 0], zoom: 20, tilt: 0, projection: 'EPSG:3857'});
    view.setViewportSize([800, 600]);
    view.setVerticalScale(1);
    const map = new SpvMap({controls: [], interactions: [], view});
    const box = new CutBox({center: [0, 0, 0], size: [10, 10, 10], heading});
    const drag = new DragCutBox({box});
    map.addInteraction(drag);
    // the handles are placed on screen by the frames, which there are none of here
    vi.spyOn(drag['gizmo_'], 'pick').mockReturnValue(handle);
    const send = (type: string, pixel: number[]) => drag.handleEvent({type, map, pixel, originalEvent: {pointerId: 1, pointerType: 'mouse', button: 0, preventDefault() {}}} as any);
    /** Drags from the middle of the view, where the axes through the origin are seen exactly from above. */
    const move = (dx: number, dy: number) => {
      send('pointerdown', [400, 300]);
      send('pointerdrag', [400 + dx, 300 + dy]);
      send('pointerup', [400 + dx, 300 + dy]);
    };
    const rounded = (values: number[]) => values.map((v) => Math.round(v * 100) / 100);
    return {box, move, size: () => rounded(box.getSize()), center: () => rounded(box.getCenter())};
  }
  const pixels = Math.round(100 * resolution(20) * 100) / 100;

  it('resizes by a face, keeping the opposite one', () => {
    const t = setup({type: 'face', axis: 0, sign: 1});
    t.move(100, 0);
    expect(t.size()).toEqual([10 + pixels, 10, 10]);
    expect(t.center()[0]).toBeCloseTo(pixels / 2, 1);
    // not below the smallest size
    t.move(-1000, 0);
    expect(t.size()[0]).toBe(MIN_CUT_SIZE);
    expect(t.center()[0]).toBeCloseTo(-5 + MIN_CUT_SIZE / 2, 1);
  });

  it('follows the heading of the box', () => {
    // turned a quarter, the east face looks south
    const t = setup({type: 'face', axis: 0, sign: 1}, Math.PI / 2);
    t.move(0, 100);
    expect(t.size()).toEqual([10 + pixels, 10, 10]);
    expect(t.center()[1]).toBeCloseTo(-pixels / 2, 1);
  });

  it('moves along an arrow and, by the centre, on the level', () => {
    const along = setup({type: 'move', axis: 1});
    along.move(0, -100);
    expect(along.center()).toEqual([0, pixels, 0]);
    const free = setup({type: 'center'});
    free.move(100, -100);
    expect(free.center()).toEqual([pixels, pixels, 0]);
    expect(free.size()).toEqual([10, 10, 10]);
  });
});
