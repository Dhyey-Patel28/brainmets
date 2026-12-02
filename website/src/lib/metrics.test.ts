import { describe, expect, it } from 'vitest';
import { confusion, diceIouFromCounts, errorMap, meanPatientDice, physicalVolumeMm3, pooledDice, segmentationMetrics, toBinary, unionMasks, voxelVolumeMm3 } from './metrics';
import type { BinaryMask, Dims } from './types';

const I4 = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
const mask = (dims: Dims, voxels: [number, number, number][]): BinaryMask => {
  const data = new Uint8Array(dims[0] * dims[1] * dims[2]);
  for (const [x, y, z] of voxels) data[x + dims[0] * (y + dims[1] * z)] = 1;
  return { dims, affine: I4, data };
};
const box = (dims: Dims, x0: number, x1: number): BinaryMask => {
  const v: [number, number, number][] = [];
  for (let x = x0; x < x1; x++) for (let y = 0; y < dims[1]; y++) for (let z = 0; z < dims[2]; z++) v.push([x, y, z]);
  return mask(dims, v);
};
const D: Dims = [10, 4, 4]; // 160 voxels, each x-slab is 16 voxels

describe('Dice / IoU on known overlaps', () => {
  it('identical masks give Dice = IoU = 1', () => {
    const a = box(D, 0, 4);
    const m = segmentationMetrics(a, a);
    expect(m.dice).toBe(1); expect(m.iou).toBe(1);
    expect([m.tp, m.fp, m.fn]).toEqual([64, 0, 0]);
  });
  it('disjoint masks give 0', () => {
    const m = segmentationMetrics(box(D, 0, 3), box(D, 5, 8));
    expect(m.dice).toBe(0); expect(m.iou).toBe(0);
    expect([m.tp, m.fp, m.fn]).toEqual([0, 48, 48]);
  });
  it('partial overlap matches hand calculation', () => {
    // pred x in [0,4) = 64 voxels, truth x in [2,6) = 64 voxels, overlap x in [2,4) = 32
    const m = segmentationMetrics(box(D, 0, 4), box(D, 2, 6));
    expect(m.tp).toBe(32); expect(m.fp).toBe(32); expect(m.fn).toBe(32);
    expect(m.dice).toBeCloseTo(64 / 128, 12); // 2*32 / (2*32 + 32 + 32)
    expect(m.iou).toBeCloseTo(32 / 96, 12);
    expect(m.predVoxels).toBe(64); expect(m.truthVoxels).toBe(64);
  });
  it('Dice and IoU satisfy IoU = Dice / (2 - Dice)', () => {
    const m = segmentationMetrics(box(D, 0, 5), box(D, 3, 6));
    expect(m.iou).toBeCloseTo(m.dice / (2 - m.dice), 12);
  });
  it('both empty returns 1 and is flagged; one empty returns 0', () => {
    const e = mask(D, []);
    const both = segmentationMetrics(e, e);
    expect(both.dice).toBe(1); expect(both.iou).toBe(1); expect(both.bothEmpty).toBe(true);
    const one = segmentationMetrics(e, box(D, 0, 2));
    expect(one.dice).toBe(0); expect(one.bothEmpty).toBe(false);
    const other = segmentationMetrics(box(D, 0, 2), e);
    expect(other.dice).toBe(0);
  });
  it('rejects masks on different grids rather than comparing them', () => {
    expect(() => segmentationMetrics(box([10, 4, 4], 0, 2), box([10, 4, 5], 0, 2))).toThrow(/different grids/);
  });
  it('a single overlapping voxel gives a tiny but non-zero Dice', () => {
    const m = segmentationMetrics(mask(D, [[0, 0, 0], [1, 0, 0]]), mask(D, [[1, 0, 0], [5, 0, 0], [6, 0, 0]]));
    expect(m.dice).toBeCloseTo(2 / 5, 12);
  });
});

describe('aggregation and conventions', () => {
  it('mean patient Dice is the mean of patient Dice, not pooled-voxel Dice', () => {
    const small = { tp: 0, fp: 10, fn: 10, tn: 0 }; // Dice 0
    const large = { tp: 1000, fp: 0, fn: 0, tn: 0 }; // Dice 1
    expect(meanPatientDice([diceIouFromCounts(small).dice, diceIouFromCounts(large).dice])).toBe(0.5);
    expect(pooledDice([small, large])).toBeGreaterThan(0.98); // pooling hides the failed patient
  });
  it('ensembles use logical OR, never label sums', () => {
    const a = Uint8Array.from([1, 1, 0, 0]);
    const b = Uint8Array.from([0, 1, 1, 0]);
    expect(Array.from(unionMasks(a, b))).toEqual([1, 1, 1, 0]);
    // a naive sum would create the value 2, which is not a valid binary mask
    expect(Array.from(a.map((v, i) => v + b[i]))).toContain(2);
  });
  it('toBinary distinguishes whole, core, enhancing and edema targets', () => {
    const labels = Uint8Array.from([0, 1, 2, 3, 3]);
    expect(Array.from(toBinary(labels))).toEqual([0, 1, 1, 1, 1]);
    expect(Array.from(toBinary(labels, [1, 3]))).toEqual([0, 1, 0, 1, 1]);
    expect(Array.from(toBinary(labels, [3]))).toEqual([0, 0, 0, 1, 1]);
    expect(Array.from(toBinary(labels, [2]))).toEqual([0, 0, 1, 0, 0]);
  });
  it('error map encodes TP=1 FP=2 FN=3 consistently with confusion counts', () => {
    const p = Uint8Array.from([1, 1, 0, 0, 1]);
    const g = Uint8Array.from([1, 0, 1, 0, 1]);
    expect(Array.from(errorMap(p, g))).toEqual([1, 2, 3, 0, 1]);
    expect(confusion(p, g)).toEqual({ tp: 2, fp: 1, fn: 1, tn: 1 });
  });
});

describe('physical volume', () => {
  it('multiplies voxel count by |det(A[:3,:3])|', () => {
    const A = [[2, 0, 0, 10], [0, 2, 0, 20], [0, 0, 2.5, 30], [0, 0, 0, 1]];
    expect(voxelVolumeMm3(A)).toBeCloseTo(10, 12);
    expect(physicalVolumeMm3(100, A)).toBeCloseTo(1000, 9);
  });
  it('is invariant to axis flips and permutations (orientation)', () => {
    const flipped = [[-2, 0, 0, 0], [0, 2, 0, 0], [0, 0, 2.5, 0], [0, 0, 0, 1]];
    const permuted = [[0, 2, 0, 0], [2.5, 0, 0, 0], [0, 0, -2, 0], [0, 0, 0, 1]];
    expect(voxelVolumeMm3(flipped)).toBeCloseTo(10, 12);
    expect(voxelVolumeMm3(permuted)).toBeCloseTo(10, 12);
  });
});
