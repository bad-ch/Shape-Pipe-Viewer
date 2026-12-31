// @vitest-environment jsdom
import {describe, expect, it, vi} from 'vitest';
import OlMap from '../src/Map';

describe('overlay containers', () => {
  it('keeps the events of controls and panels away from the map', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    // jsdom has neither WebGPU nor WebGL
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const target = document.createElement('div');
    document.body.appendChild(target);
    const map = new OlMap({target, controls: [], interactions: [], view: {center: [0, 0], zoom: 2}});
    const viewport = map.getViewport()!;
    const capture = vi.fn();
    viewport.setPointerCapture = capture;

    const checkbox = document.createElement('input');
    map.getOverlayContainerStopEvent().appendChild(checkbox);
    const wheel = new Event('wheel', {bubbles: true, cancelable: true});
    checkbox.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}));
    checkbox.dispatchEvent(wheel);
    // a captured pointer would take the click away from the checkbox
    expect(capture).not.toHaveBeenCalled();
    expect(wheel.defaultPrevented).toBe(false);

    viewport.dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}));
    expect(capture).toHaveBeenCalledOnce();
    map.setTarget(undefined);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
