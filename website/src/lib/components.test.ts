import { describe, expect, it } from 'vitest';
import { anyOverlapStats, labelComponents, OFFICIAL_COVERAGE, regionCoverage } from './components';
import type { BinaryMask, Dims } from './types';

const I4 = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
const D: Dims = [30, 12, 12];
const empty = (): BinaryMask => ({ dims: D, affine: I4, data: new Uint8Array(D[0] * D[1] * D[2]) });
const ix = (x: number, y: number, z: number) => x + D[0] * (y + D[1] * z);
/** Fill `n` voxels as a compact block starting at x0 (4 x 5 cross-section = 20 per x-column group). */
function addBlob(m: BinaryMask, x0: number, y0: number, z0: number, n: number): number[] {
  const idxs: number[] = [];
  for (let k = 0; idxs.length < n; k++) {
    const x = x0 + (k % 5), y = y0 + (Math.floor(k / 5) % 4), z = z0 + Math.floor(k / 20);
    idxs.push(ix(x, y, z));
  }
  idxs.forEach((i) => { m.data[i] = 1; });
  return idxs;
}

describe('connected-component connectivity', () => {
  const pair = (a: [number, number, number], b: [number, number, number]) => {
    const m = empty();
    m.data[ix(...a)] = 1; m.data[ix(...b)] = 1;
    return m;
  };
  it('face neighbours connect under 6, 18 and 26', () => {
    const m = pair([5, 5, 5], [6, 5, 5]);
    for (const c of [6, 18, 26] as const) expect(labelComponents(m.data, D, c).count).toBe(1);
  });
  it('edge-diagonal neighbours connect under 18 and 26 but not 6', () => {
    const m = pair([5, 5, 5], [6, 6, 5]);
    expect(labelComponents(m.data, D, 6).count).toBe(2);
    expect(labelComponents(m.data, D, 18).count).toBe(1);
    expect(labelComponents(m.data, D, 26).count).toBe(1);
  });
  it('corner-diagonal neighbours connect only under 26', () => {
    const m = pair([5, 5, 5], [6, 6, 6]);
    expect(labelComponents(m.data, D, 6).count).toBe(2);
    expect(labelComponents(m.data, D, 18).count).toBe(2);
    expect(labelComponents(m.data, D, 26).count).toBe(1);
  });
  it('the official coverage metric is 26-connected, NB29 filtering style (18) differs', () => {
    expect(OFFICIAL_COVERAGE.connectivity).toBe(26);
    const truth = pair([5, 5, 5], [6, 6, 6]);
    expect(regionCoverage(empty(), truth).nRegions).toBe(1);
    expect(regionCoverage(empty(), truth, { connectivity: 18 }).nRegions).toBe(2);
  });
});

describe('official region coverage (>=5% of the region, small = strictly < 100 voxels)', () => {
  it('99-voxel region is small, 100-voxel region is not', () => {
    const t = empty();
    addBlob(t, 1, 1, 1, 99);
    addBlob(t, 12, 1, 1, 100);
    const cov = regionCoverage(empty(), t);
    expect(cov.nRegions).toBe(2);
    const sizes = cov.regions.map((r): [number, boolean] => [r.size, r.small]).sort((a, b) => a[0] - b[0]);
    expect(sizes).toEqual([[99, true], [100, false]]);
    expect(cov.nSmall).toBe(1);
  });
  it('exactly 5% overlap counts as covered; one voxel less does not', () => {
    const t = empty();
    const idxs = addBlob(t, 1, 1, 1, 100);
    const p5 = empty(); idxs.slice(0, 5).forEach((i) => { p5.data[i] = 1; });
    const p4 = empty(); idxs.slice(0, 4).forEach((i) => { p4.data[i] = 1; });
    expect(regionCoverage(p5, t).nCovered).toBe(1);
    expect(regionCoverage(p5, t).regions[0].fraction).toBe(0.05);
    expect(regionCoverage(p4, t).nCovered).toBe(0);
  });
  it('a single-voxel overlap on a 100-voxel region is below 5%: not covered, but counted by the lenient any-overlap helper', () => {
    const t = empty();
    const idxs = addBlob(t, 1, 1, 1, 100);
    const p = empty(); p.data[idxs[0]] = 1;
    const cov = regionCoverage(p, t);
    expect(cov.nCovered).toBe(0);
    expect(cov.nAnyOverlap).toBe(1);
    expect(anyOverlapStats(p, t).detected).toBe(1); // lenient metric disagrees with the official one
  });
  it('a single voxel on a small 10-voxel region IS covered (1/10 = 10% >= 5%)', () => {
    const t = empty();
    const idxs = addBlob(t, 1, 1, 1, 10);
    const p = empty(); p.data[idxs[0]] = 1;
    const cov = regionCoverage(p, t);
    expect(cov.nCovered).toBe(1);
    expect(cov.nSmall).toBe(1);
    expect(cov.nSmallCovered).toBe(1);
  });
  it('counts a mix like the report (covered of total, small covered of small)', () => {
    const t = empty();
    const a = addBlob(t, 1, 1, 1, 150);   // large, hit
    addBlob(t, 12, 1, 1, 60);              // small, missed
    const c = addBlob(t, 22, 1, 1, 40);   // small, hit
    const p = empty();
    a.slice(0, 60).forEach((i) => { p.data[i] = 1; });
    c.slice(0, 30).forEach((i) => { p.data[i] = 1; });
    const cov = regionCoverage(p, t);
    expect([cov.nRegions, cov.nCovered, cov.nSmall, cov.nSmallCovered]).toEqual([3, 2, 2, 1]);
  });
  it('false-positive components are counted by the any-overlap helper', () => {
    const t = empty(); addBlob(t, 1, 1, 1, 20);
    const p = empty(); addBlob(p, 1, 1, 1, 20); addBlob(p, 20, 6, 6, 8);
    const s = anyOverlapStats(p, t);
    expect(s).toEqual({ nRegions: 1, detected: 1, falsePositiveComponents: 1 });
  });
  it('rejects prediction/reference on different grids', () => {
    const t = empty();
    const p: BinaryMask = { dims: [30, 12, 11], affine: I4, data: new Uint8Array(30 * 12 * 11) };
    expect(() => regionCoverage(p, t)).toThrow(/different grids/);
  });
});
