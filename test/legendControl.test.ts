// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import Legend from '../src/control/Legend';
import type {LegendGroup} from '../src/source/legend';

const group: LegendGroup = {title: 'Roads', entries: [{label: '<b>Major</b>', image: 'data:image/png;base64,QUJD', width: 20, height: 20}]};

/** Just enough of a map for a control. */
function fakeMap(layers: any[]) {
  const overlay = document.createElement('div');
  let render = (_e: any) => {};
  const map: any = {
    getOverlayContainerStopEvent: () => overlay,
    getAllLayers: () => layers,
    on: (_type: string, listener: (e: any) => void) => (render = listener),
    un: () => {},
    render: () => render({}),
  };
  return {map, overlay};
}

function layer(title: string, legend: Promise<LegendGroup[]>, visible = true) {
  const state = {visible};
  return {state, getVisible: () => state.visible, get: () => title, getSource: () => ({getLegend: () => legend})};
}

describe('Legend control', () => {
  it('lists the legends of the visible layers, top-most first, and collapses', async () => {
    const roads = layer('Transport', Promise.resolve([group]));
    const hidden = layer('Hidden', Promise.resolve([group]), false);
    const {map, overlay} = fakeMap([roads, {getVisible: () => true, getSource: () => null}, hidden, layer('Empty', Promise.resolve([]))]);
    const control = new Legend();
    control.setMap(map);
    await Promise.resolve();
    const element = overlay.querySelector<HTMLElement>('.spv-legend')!;
    const headings = () => [...element.querySelectorAll('h4')].map((h) => h.textContent);
    expect(headings()).toEqual(['Empty', 'Transport']);
    expect(element.querySelector('img')!.src).toBe('data:image/png;base64,QUJD');
    // labels of a service are text, not HTML
    expect(element.querySelector('li span')!.textContent).toBe('<b>Major</b>');
    expect(element.querySelector('li b')).toBeNull();

    element.querySelector('button')!.click();
    expect(control.getCollapsed()).toBe(true);

    roads.state.visible = false;
    hidden.state.visible = true;
    map.render();
    expect(headings()).toEqual(['Empty', 'Hidden']);
  });

  it('names a single symbol without label after its layer', async () => {
    const single: LegendGroup = {title: 'Parks_and_Open_Space', entries: [{...group.entries[0], label: ''}]};
    const {map, overlay} = fakeMap([layer('Parks', Promise.resolve([single]))]);
    new Legend().setMap(map);
    await Promise.resolve();
    expect(overlay.querySelector('h4, h5')).toBeNull();
    expect(overlay.querySelector('li span')!.textContent).toBe('Parks');
  });

  it('is hidden without a layer with a legend', () => {
    const {map, overlay} = fakeMap([]);
    new Legend().setMap(map);
    expect(overlay.querySelector<HTMLElement>('.spv-legend')!.style.display).toBe('none');
  });
});
