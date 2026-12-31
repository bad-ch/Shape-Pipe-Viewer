// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import * as THREE from 'three';
import LineOfSightControl from '../src/control/LineOfSight';
import DragLineOfSight, {symbolPixel} from '../src/interaction/DragLineOfSight';
import LineOfSight, {DEFAULT_MAX_RANGE, MIN_EYE_HEIGHT} from '../src/los/LineOfSight';
import {isSeeThrough, isShown, isSymbol} from '../src/los/occluders';
import Viewshed, {FACES} from '../src/los/Viewshed';
import SpvMap from '../src/Map';
import {addPointCloudSprites} from '../src/render/pointSprites';
import View from '../src/View';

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

/** A map of 800 × 600 pixels looking down on [0, 0], at the equator where map units are metres. */
function setup(view: {zoom?: number; tilt?: number} = {}) {
  const target = document.body.appendChild(document.createElement('div'));
  Object.defineProperties(target, {clientWidth: {value: 800}, clientHeight: {value: 600}});
  const map = new SpvMap({target, controls: [], interactions: [], view: new View({center: [0, 0], zoom: view.zoom ?? 19, tilt: view.tilt ?? 0})});
  const find = <T extends Element>(selector: string) => target.querySelector<T>(selector)!;
  return {
    map,
    target,
    find,
    drags: () => map.getInteractions().getArray().filter((i) => i instanceof DragLineOfSight),
    done: () => (map.setTarget(undefined), target.remove()),
  };
}

describe('LineOfSight', () => {
  it('keeps the eye above the ground and the range within its limits', () => {
    const position = [10, 20, 30];
    const los = new LineOfSight({position});
    expect([los.getPosition(), los.getHeight(), los.getBase(), los.getRange(), los.getHiddenColor()]).toEqual([[10, 20], 1.7, null, 500, null]);
    expect(los.getMaxRange()).toBe(DEFAULT_MAX_RANGE);

    los.setHeight(-5);
    expect(los.getHeight()).toBe(MIN_EYE_HEIGHT);
    los.setRange(1e9);
    expect(los.getRange()).toBe(DEFAULT_MAX_RANGE);
    los.setRange(0);
    expect(los.getRange()).toBe(1);
    const limited = new LineOfSight({position, range: 800, maxRange: 300});
    expect([limited.getRange(), limited.getMaxRange()]).toEqual([300, 300]);

    const changes: string[] = [];
    los.on('propertychange', (event: any) => changes.push(event.key));
    los.setPosition([1, 2], 12);
    expect([los.getPosition(), los.getBase()]).toEqual([[1, 2], 12]);
    los.setPosition([3, 4]);
    expect(los.getBase()).toBeNull();
    expect(changes).toEqual(['base', 'position', 'base', 'position']);
  });

  it('stands on its base, else on the ground at the elevation of the view', () => {
    const t = setup();
    t.map.getView().setCenterElevation(40);
    const los = new LineOfSight({position: [0, 0], height: 2});
    expect(los.getEyePosition(t.map)).toEqual([0, 0, 42]);
    los.setPosition([0, 0], 100);
    expect(los.getEyePosition(t.map)).toEqual([0, 0, 102]);
    t.done();
  });
});

describe('what blocks a line of sight', () => {
  it('are surfaces, not symbols', () => {
    expect([new THREE.Line(), new THREE.LineSegments(), new THREE.Sprite()].map(isSymbol)).toEqual([true, true, true]);
    expect([new THREE.Mesh(), new THREE.Points()].map(isSymbol)).toEqual([false, false]);
    // the squares of a point cloud are sprites, too
    const points = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)));
    addPointCloudSprites(points);
    const [squares] = points.children;
    expect([(squares as THREE.Sprite).isSprite, isSymbol(squares)]).toEqual([true, false]);
  });

  it('are opaque: dimming a layer does not make its parts see-through', () => {
    const material = (p: THREE.MeshBasicMaterialParameters, userData = {}) => Object.assign(new THREE.MeshBasicMaterial(p), {userData});
    expect(isSeeThrough(material({}))).toBe(false);
    expect(isSeeThrough(material({transparent: true, opacity: 0.4}))).toBe(true);
    // dimmed by its layer, opaque by its data
    expect(isSeeThrough(material({transparent: true, opacity: 0.4}, {opacity: 1, transparent: false}))).toBe(false);
    expect(isSeeThrough(material({transparent: true, opacity: 0.4}, {spvOpacity: 1}))).toBe(false);
    // glass, also while its layer is fully there
    expect(isSeeThrough(material({}, {opacity: 0.3, transparent: true}))).toBe(true);
    expect(isSeeThrough(material({}, {spvOpacity: 1, spvTransparent: true}))).toBe(true);
    // leaves and fences cut out of a texture
    expect(isSeeThrough(material({transparent: true, opacity: 0.4, alphaTest: 0.5}))).toBe(false);
    expect(isSeeThrough(material({opacity: 0}))).toBe(true);
  });

  it('are shown with all their parents', () => {
    const parent = new THREE.Group();
    const child = new THREE.Mesh();
    parent.add(child);
    expect(isShown(child)).toBe(true);
    parent.visible = false;
    expect(isShown(child)).toBe(false);
    parent.visible = true;
    parent.userData.lineOfSight = false;
    expect(isShown(child)).toBe(false);
  });
});

describe('Viewshed', () => {
  it('places six views around the eye which match the face directions of the shader', () => {
    const t = setup();
    t.map.getView().setCenterElevation(0);
    const los = new LineOfSight({position: [5, 7], height: 3, range: 200});
    const eye = new Viewshed(t.map, los).place();
    expect(eye.position.distanceTo(t.map.toScene([5, 7, 3]))).toBeLessThan(1e-9);
    expect(eye.range).toBeCloseTo(200 * t.map.getUnitScale());
    FACES.forEach(({forward, up, right}, i) => {
      const camera = eye.cameras[i];
      expect(camera.far).toBeCloseTo(eye.range * 1.02);
      // a point right of and below the middle of the face
      const d = forward.clone().addScaledVector(right, 0.3).addScaledVector(up, -0.5).multiplyScalar(10);
      const ndc = eye.position.clone().add(d).project(camera);
      expect(ndc.x).toBeCloseTo(d.dot(right) / d.dot(forward));
      expect(ndc.y).toBeCloseTo(d.dot(up) / d.dot(forward));
    });
    t.done();
  });
});

describe('the eye symbol', () => {
  it('is apart from its foot and stays on the screen', () => {
    expect(symbolPixel([100, 500], [110, 300], 600)).toEqual([110, 300]);
    // seen from above the eye is over its foot
    expect(symbolPixel([100, 500], [101, 499], 600)).toEqual([100, 466]);
    // lifted out of the view: on the way up, below the upper edge
    expect(symbolPixel([100, 500], [120, -260], 600)).toEqual([110, 120]);
    // behind the camera
    expect(symbolPixel([100, 500], null, 600)).toEqual([100, 120]);
    // the foot is up there itself
    expect(symbolPixel([100, 50], [100, -200], 600)).toEqual([100, -200]);
  });
});

describe('DragLineOfSight', () => {
  const pointer = (node: Element, type: string, [x, y]: number[], init: PointerEventInit = {}) =>
    node.dispatchEvent(new PointerEvent(type, {clientX: x, clientY: y, pointerId: 1, button: 0, bubbles: true, ...init}));

  function eyeOnMap(view: {zoom?: number; tilt?: number} = {}) {
    const t = setup(view);
    const los = new LineOfSight({position: [0, 0]});
    const drag = new DragLineOfSight({lineOfSight: los});
    t.map.addInteraction(drag);
    const view_ = t.map.getView();
    const pixelOf = (position: number[]) => view_.getPixelForPosition(position)!;
    return {...t, los, drag, pixelOf, foot: t.find<HTMLElement>('.spv-los-foot'), eye: t.find<HTMLElement>('.spv-los-eye'), lift: t.find<HTMLElement>('.spv-los-lift')};
  }

  it('moves the eye onto what is below the pointer, such as a roof', () => {
    const t = eyeOnMap();
    // a house 20 m east, 10 m wide and 8 m high
    const unit = t.map.getUnitScale();
    const house = new THREE.Mesh(new THREE.BoxGeometry(10 * unit, 8 * unit, 10 * unit));
    house.position.copy(t.map.toScene([20, 0, 4]));
    t.map.getSceneRoot().add(house);
    house.updateMatrixWorld();

    const from = t.pixelOf([0, 0, 0]);
    const onto = t.pixelOf([20, 0, 8]);
    // grabbed beside the foot: the offset to it stays
    pointer(t.eye, 'pointerdown', [from[0] + 5, from[1] - 30]);
    pointer(t.eye, 'pointermove', [onto[0] + 5, onto[1] - 30]);
    pointer(t.eye, 'pointerup', [onto[0] + 5, onto[1] - 30]);
    expect(t.los.getPosition()[0]).toBeCloseTo(20, 0);
    expect(t.los.getBase()).toBeCloseTo(8, 3);

    // and back onto the ground
    pointer(t.foot, 'pointerdown', onto);
    pointer(t.foot, 'pointerup', onto);
    pointer(t.foot, 'pointerdown', t.pixelOf([20, 0, 8]));
    pointer(t.foot, 'pointermove', t.pixelOf([-20, 0, 0]));
    pointer(t.foot, 'pointerup', t.pixelOf([-20, 0, 0]));
    expect(t.los.getPosition()[0]).toBeCloseTo(-20, 0);
    expect(t.los.getBase()).toBeNull();
    t.done();
  });

  it('lifts the eye with its handle or with Shift', () => {
    for (const tilt of [0, 1]) {
      const t = eyeOnMap({tilt});
      const from = t.pixelOf([0, 0, 0]);
      pointer(t.lift, 'pointerdown', from);
      pointer(t.lift, 'pointermove', [from[0], from[1] - 50]);
      pointer(t.lift, 'pointerup', [from[0], from[1] - 50]);
      const lifted = t.los.getHeight();
      expect(lifted).toBeGreaterThan(5);
      expect(t.los.getPosition()).toEqual([0, 0]);

      pointer(t.eye, 'pointerdown', from, {shiftKey: true});
      pointer(t.eye, 'pointerup', [from[0], from[1] + 500], {shiftKey: true});
      // no move event, nothing changes
      expect(t.los.getHeight()).toBe(lifted);
      pointer(t.eye, 'pointerdown', from, {shiftKey: true});
      pointer(t.eye, 'pointermove', [from[0], from[1] + 500]);
      pointer(t.eye, 'pointerup', [from[0], from[1] + 500]);
      expect(t.los.getHeight()).toBe(MIN_EYE_HEIGHT);
      expect(t.los.getPosition()).toEqual([0, 0]);
      t.done();
    }
  });

  it('keeps its pointer events from the map and goes away with the interaction', () => {
    const t = eyeOnMap();
    const seen: string[] = [];
    for (const type of ['pointerdown', 'click', 'dblclick']) t.target.addEventListener(type, () => seen.push(type));
    pointer(t.eye, 'pointerdown', [400, 300]);
    pointer(t.eye, 'pointerup', [400, 300]);
    for (const type of ['click', 'dblclick']) t.eye.dispatchEvent(new MouseEvent(type, {bubbles: true}));
    expect(seen).toEqual([]);
    expect(t.target.querySelector('.spv-los-label')!.textContent).toBe('1.7 m');
    t.map.removeInteraction(t.drag);
    expect(t.target.querySelector('.spv-los-marker')).toBeNull();
    t.done();
  });
});

describe('LineOfSightControl', () => {
  function controlled(options: ConstructorParameters<typeof LineOfSightControl>[0] = {}) {
    const t = setup();
    const control = new LineOfSightControl(options);
    t.map.addControl(control);
    const toggle = t.find<HTMLButtonElement>('.spv-los-toggle button');
    const type = (selector: string, value: string) => {
      const input = t.find<HTMLInputElement>(selector);
      input.value = value;
      input.dispatchEvent(new Event('input', {bubbles: true}));
      input.dispatchEvent(new Event('change', {bubbles: true}));
      return input;
    };
    return {...t, control, toggle, type};
  }

  it('switches an eye on the middle of the view on and off', () => {
    const t = controlled();
    const panel = t.find<HTMLElement>('.spv-los-panel');
    expect([panel.hidden, t.map.getLineOfSight(), t.control.isEnabled()]).toEqual([true, null, false]);
    t.toggle.click();
    const los = t.map.getLineOfSight()!;
    expect([panel.hidden, t.control.isEnabled(), t.toggle.getAttribute('aria-pressed'), t.drags().length]).toEqual([false, true, 'true', 1]);
    expect(los.getPosition()[0]).toBeCloseTo(0);
    expect(los.getPosition()[1]).toBeCloseTo(0);
    // about half of the width of the view (800 px of 0.3 m)
    expect(los.getRange()).toBe(100);
    expect(t.find('.spv-los-marker')).toBeTruthy();

    t.toggle.click();
    expect([panel.hidden, t.map.getLineOfSight(), t.drags().length, t.target.querySelector('.spv-los-marker')]).toEqual([true, null, 0, null]);
    // the same eye comes back, and comes along when the map was moved away
    t.map.getView().setCenter([5000, 0]);
    t.toggle.click();
    expect(t.map.getLineOfSight()).toBe(los);
    expect(los.getPosition()[0]).toBeCloseTo(5000);
    t.done();
  });

  it('sets height, range and colours from the panel and resets them', () => {
    const t = controlled();
    t.control.setEnabled(true);
    const los = t.control.getLineOfSight()!;
    t.type('.spv-los-height input[type=number]', '12');
    expect(los.getHeight()).toBe(12);
    t.type('.spv-los-height input[type=range]', '1');
    expect(los.getHeight()).toBe(500);
    t.type('.spv-los-range input', '250');
    expect(los.getRange()).toBe(250);

    t.type('.spv-los-visible input[type=color]', '#2060ff');
    expect(los.getColor()).toBe('rgba(32, 96, 255, 0.45)');
    t.type('.spv-los-hidden input[type=range]', '0.5');
    expect(los.getHiddenColor()).toBe('rgba(255, 59, 48, 0.5)');
    t.type('.spv-los-hidden input[type=range]', '0');
    expect(los.getHiddenColor()).toBeNull();
    // a change made elsewhere shows up in the panel
    los.setHeight(3.25);
    expect(t.find<HTMLInputElement>('.spv-los-height input[type=number]').value).toBe('3.3');

    t.map.getView().setCenter([50, 0]);
    t.find<HTMLButtonElement>('.spv-los-panel button').click();
    expect([Math.round(los.getPosition()[0]), los.getHeight(), los.getRange()]).toEqual([50, 1.7, 100]);
    t.done();
  });

  it('does not let the range grow beyond its limit', () => {
    const t = controlled({maxRange: 60});
    t.control.setEnabled(true);
    const los = t.control.getLineOfSight()!;
    expect([los.getRange(), los.getMaxRange()]).toEqual([60, 60]);
    const input = t.find<HTMLInputElement>('.spv-los-range input');
    expect(input.max).toBe('60');
    input.focus();
    t.type('.spv-los-range input', '5000');
    // also while the field has the focus, it shows what is used once the value is committed
    expect([los.getRange(), input.value]).toEqual([60, '60']);
    t.done();
  });

  it('switches on once the map has drawn, when asked to from the start', () => {
    const t = controlled({enabled: true});
    expect(t.control.isEnabled()).toBe(false);
    t.map.dispatchEvent('postrender');
    expect(t.control.isEnabled()).toBe(true);
    expect(t.map.getLineOfSight()).toBe(t.control.getLineOfSight());
    t.done();
  });

  it('uses the eye it was given', () => {
    const eye = new LineOfSight({position: [10, 5], range: 30, color: 'rgba(0, 0, 255, 0.2)'});
    const t = controlled({lineOfSight: eye});
    t.control.setEnabled(true);
    expect([t.map.getLineOfSight(), eye.getPosition(), eye.getRange()]).toEqual([eye, [10, 5], 30]);
    expect(t.find<HTMLInputElement>('.spv-los-visible input[type=range]').value).toBe('0.2');
    t.done();
  });
});
