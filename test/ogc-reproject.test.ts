import {describe, expect, it} from 'vitest';
import {get as getProjection, getTransform, transform} from '../src/proj';
import {
  affineFromTriangles,
  calculateSourceExtent,
  calculateSourceResolution,
  coordinateToPixel,
  createLookupGrid,
  lookup,
  reproject,
} from '../src/render/reproject';
import {fakeContext} from './ogc-helpers';

const p3857 = getProjection('EPSG:3857')!;
const p4326 = getProjection('EPSG:4326')!;

describe('reproject math', () => {
  it('lookup grid reproduces the exact transform (3857 -> 4326)', () => {
    const extent = [1113194.9, 6446275.8, 1224514.4, 6557595.4];
    const grid = createLookupGrid(extent, 256, 256, getTransform(p3857, p4326));
    expect(grid.x.length).toBe(17 * 17);
    let maxErr = 0;
    for (let py = 0; py <= 256; py += 17) {
      for (let px = 0; px <= 256; px += 19) {
        const got = lookup(grid, px, py);
        const x = extent[0] + (px / 256) * (extent[2] - extent[0]);
        const y = extent[3] - (py / 256) * (extent[3] - extent[1]);
        const exact = transform([x, y], p3857, p4326);
        maxErr = Math.max(maxErr, Math.abs(got[0] - exact[0]), Math.abs(got[1] - exact[1]));
      }
    }
    expect(maxErr).toBeLessThan(1e-4);
  });

  it('lookup grid for the whole world (4326 -> 3857) stays accurate in x and bounded in y', () => {
    const extent = [-10, 40, 10, 60];
    const grid = createLookupGrid(extent, 512, 512, getTransform(p4326, p3857), 16);
    const mid = lookup(grid, 256, 256);
    const exact = transform([0, 50], p4326, p3857);
    expect(mid[0]).toBeCloseTo(exact[0], 3);
    expect(Math.abs(mid[1] - exact[1])).toBeLessThan(50);
  });

  it('maps source coordinates to image pixels', () => {
    expect(coordinateToPixel(5, 5, [0, 0, 10, 20], 100, 200)).toEqual([50, 150]);
    expect(coordinateToPixel(0, 20, [0, 0, 10, 20], 100, 200)).toEqual([0, 0]);
  });

  it('solves the affine map between triangles', () => {
    const m = affineFromTriangles([0, 0, 1, 0, 0, 1], [10, 20, 12, 20, 10, 23])!;
    expect(m).toEqual([2, 0, 0, 3, 10, 20]);
    const rot = affineFromTriangles([0, 0, 1, 0, 0, 1], [5, 5, 5, 6, 4, 5])!;
    const apply = (u: number, v: number) => [rot[0] * u + rot[2] * v + rot[4], rot[1] * u + rot[3] * v + rot[5]];
    expect(apply(1, 0)).toEqual([5, 6]);
    expect(apply(0, 1)).toEqual([4, 5]);
    expect(affineFromTriangles([0, 0, 1, 1, 2, 2], [0, 0, 1, 0, 0, 1])).toBeNull();
  });

  it('computes source resolution and extent', () => {
    const r = calculateSourceResolution(p4326, p3857, [0, 0], 1000);
    expect(r).toBeCloseTo(1000 / 111319.49079327357, 8);
    const e = calculateSourceExtent([-20037508.34, -20037508.34, 20037508.34, 20037508.34], p3857, p4326);
    expect(e[0]).toBeCloseTo(-180, 5);
    expect(e[2]).toBeCloseTo(180, 5);
    expect(e[3]).toBeLessThanOrEqual(90);
  });
});

describe('reproject drawing', () => {
  it('draws the image directly for equivalent projections', () => {
    const {ctx, calls} = fakeContext();
    const image = {width: 256, height: 256} as any;
    reproject(ctx, {image, extent: [0, 0, 100, 100], projection: p3857}, {extent: [0, 0, 200, 200], width: 200, height: 200, projection: p3857});
    const draws = calls.filter((c) => c[0] === 'drawImage');
    expect(draws).toHaveLength(1);
    expect(draws[0].slice(6)).toEqual([0, 100, 100, 100]);
  });

  it('draws two affine triangles per grid cell for different projections', () => {
    const {ctx, calls} = fakeContext();
    const image = {width: 256, height: 256} as any;
    reproject(ctx, {image, extent: [0, 40, 20, 60], projection: p4326}, {extent: transformExtentTo3857([5, 45, 15, 55]), width: 256, height: 256, projection: p3857});
    expect(calls.filter((c) => c[0] === 'drawImage')).toHaveLength(2 * 16 * 16);
    expect(calls.filter((c) => c[0] === 'clip')).toHaveLength(2 * 16 * 16);
  });
});

function transformExtentTo3857(e: number[]): number[] {
  const a = transform([e[0], e[1]], 'EPSG:4326', 'EPSG:3857');
  const b = transform([e[2], e[3]], 'EPSG:4326', 'EPSG:3857');
  return [a[0], a[1], b[0], b[1]];
}
