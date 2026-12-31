import {describe, expect, it} from 'vitest';
import {hazeRange} from '../src/render/Haze';

describe('hazeRange', () => {
  it('converts metres to scene units, the transition being as long as the clear distance by default', () => {
    expect(hazeRange({distance: 1000}, 1.5, 400)).toEqual([1500, 3000]);
    expect(hazeRange({distance: 1000, range: 500}, 1, 400)).toEqual([1000, 1500]);
  });

  it('measures in multiples of the view distance with units "view"', () => {
    expect(hazeRange({distance: 2, range: 1, units: 'view'}, 1.5, 400)).toEqual([800, 1200]);
  });

  it('never returns an empty transition', () => {
    const [start, end] = hazeRange({distance: 100, range: 0}, 1, 400);
    expect(end).toBeGreaterThan(start);
  });
});
