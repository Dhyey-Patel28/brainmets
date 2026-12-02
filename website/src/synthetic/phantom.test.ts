import { describe, expect, it } from 'vitest';
import { generateAnnotation, PHANTOM_DIMS, PHANTOM_LESIONS } from './phantom';
import { buildSyntheticBundle } from './syntheticCase';
import { labelComponents, regionCoverage } from '../lib/components';
import { toBinary } from '../lib/metrics';

describe('synthetic phantom', () => {
  const ann = generateAnnotation();
  const whole = toBinary(ann);
  it('is deterministic', () => {
    const a = buildSyntheticBundle().files.get('synthetic/t1c.nii')!;
    expect(a.length).toBeGreaterThan(1000);
    expect(Array.from(generateAnnotation())).toEqual(Array.from(ann));
  });
  it('contains one 26-connected region per scripted lesion', () => {
    const { count } = labelComponents(whole, PHANTOM_DIMS, 26);
    // lesion + its edema form one region; all six are spatially separate
    expect(count).toBe(PHANTOM_LESIONS.length);
  });
  it('uses only labels 0..3 and has the documented small-region structure', () => {
    expect(new Set(ann)).toEqual(new Set([0, 1, 2, 3]));
    const cov = regionCoverage({ dims: PHANTOM_DIMS, affine: [], data: whole }, { dims: PHANTOM_DIMS, affine: [], data: whole });
    expect(cov.nCovered).toBe(cov.nRegions); // perfect prediction covers everything
    // small = strictly under 100 voxels: small-a, small-b, tiny (medium-small is 147)
    const small = cov.regions.filter((r) => r.small).map((r) => r.size).sort((a, b) => a - b);
    expect(small).toEqual([19, 33, 81]);
    expect(cov.regions.some((r) => r.size === 147)).toBe(true);
  });
  it('includes all three annotation classes', () => {
    const counts = [1, 2, 3].map((l) => ann.filter((v) => v === l).length);
    expect(counts.every((c) => c > 50)).toBe(true);
  });
});
