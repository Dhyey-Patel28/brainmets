import { describe, expect, it } from 'vitest';
import { gzip, parseNifti, writeNifti } from './nifti';
import { affinesClose, assertAligned, checkAligned, voxelToWorld, worldToVoxel } from './alignment';
import type { Affine, Dims } from './types';

const dims: Dims = [4, 5, 3];
const n = 60;
const ramp = Float32Array.from({ length: n }, (_, i) => i * 0.5);
const RAS: Affine = [[2, 0, 0, -10], [0, 2, 0, -20], [0, 0, 3, -5], [0, 0, 0, 1]];
// LPS-style (x and y flipped) and an oblique/permuted orientation
const LPS: Affine = [[-2, 0, 0, 10], [0, -2, 0, 20], [0, 0, 3, -5], [0, 0, 0, 1]];
const OBLIQUE: Affine = [[0, 2, 0, 1], [3, 0, 0, 2], [0, 0, -2, 3], [0, 0, 0, 1]];

describe('NIfTI round trip', () => {
  it('preserves dims, voxel data and a non-identity affine', async () => {
    for (const A of [RAS, LPS, OBLIQUE]) {
      const v = await parseNifti(writeNifti({ dims, affine: A, data: ramp, datatype: 'float32' }));
      expect(v.dims).toEqual(dims);
      expect(v.affineSource).toBe('sform');
      expect(affinesClose(v.affine, A, 1e-6, 1e-6)).toBe(true);
      expect(Array.from(v.data)).toEqual(Array.from(ramp));
    }
  });
  it('round-trips uint8 labels and int16 data', async () => {
    const lab = Uint8Array.from({ length: n }, (_, i) => i % 4);
    expect(Array.from((await parseNifti(writeNifti({ dims, affine: RAS, data: lab, datatype: 'uint8' }))).data)).toEqual(Array.from(lab));
    const s = Int16Array.from({ length: n }, (_, i) => i * 100 - 2000);
    expect(Array.from((await parseNifti(writeNifti({ dims, affine: RAS, data: s, datatype: 'int16' }))).data)).toEqual(Array.from(s));
  });
  it('reads gzip-compressed files', async () => {
    const raw = writeNifti({ dims, affine: RAS, data: ramp, datatype: 'float32' });
    const v = await parseNifti(await gzip(raw));
    expect(Array.from(v.data)).toEqual(Array.from(ramp));
  });
  it('rejects garbage and truncated files', async () => {
    await expect(parseNifti(new Uint8Array(400))).rejects.toThrow(/Not a NIfTI/);
    const raw = writeNifti({ dims, affine: RAS, data: ramp, datatype: 'float32' });
    await expect(parseNifti(raw.slice(0, 500))).rejects.toThrow(/Truncated/);
  });
  it('uses qform when no sform is present', async () => {
    const raw = writeNifti({ dims, affine: RAS, data: ramp, datatype: 'float32' });
    const dv = new DataView(raw.buffer);
    dv.setInt16(254, 0, true); // sform_code 0
    dv.setInt16(252, 1, true); // qform_code 1, quaternion (0,0,0) => identity rotation
    dv.setFloat32(268, -10, true); dv.setFloat32(272, -20, true); dv.setFloat32(276, -5, true);
    const v = await parseNifti(raw);
    expect(v.affineSource).toBe('qform');
    expect(affinesClose(v.affine, RAS, 1e-5, 1e-5)).toBe(true);
  });
});

describe('alignment validation (mirrors load_aligned)', () => {
  const mk = (A: Affine, d: Dims = dims, src: 'sform' | 'pixdim' = 'sform') => ({ dims: d, affine: A, affineSource: src as 'sform' });
  it('accepts identical geometry, including a non-identity orientation', () => {
    expect(checkAligned([{ name: 'a', volume: mk(OBLIQUE) }, { name: 'b', volume: mk(OBLIQUE) }])).toEqual([]);
  });
  it('accepts affine differences within tolerance (atol 1e-3 / rtol 1e-4)', () => {
    const near = OBLIQUE.map((r) => r.map((x) => x + 5e-4));
    near[3] = [0, 0, 0, 1];
    expect(checkAligned([{ name: 'a', volume: mk(OBLIQUE) }, { name: 'b', volume: mk(near) }])).toEqual([]);
  });
  it('rejects a shape mismatch even if the affine matches', () => {
    const issues = checkAligned([{ name: 'a', volume: mk(RAS) }, { name: 'b', volume: mk(RAS, [4, 5, 4]) }]);
    expect(issues.map((i) => i.code)).toEqual(['shape']);
  });
  it('rejects an orientation mismatch of identical shape (no alignment by shape alone)', () => {
    const issues = checkAligned([{ name: 'a', volume: mk(RAS) }, { name: 'b', volume: mk(LPS) }]);
    expect(issues.map((i) => i.code)).toEqual(['affine']);
    expect(() => assertAligned([{ name: 'a', volume: mk(RAS) }, { name: 'b', volume: mk(LPS) }])).toThrow(/affine/);
  });
  it('rejects a sub-voxel translation shift', () => {
    const shifted = RAS.map((r) => [...r]); shifted[0][3] += 0.5;
    expect(checkAligned([{ name: 'a', volume: mk(RAS) }, { name: 'b', volume: mk(shifted) }]).length).toBe(1);
  });
  it('refuses to assume an orientation when the header declares none', () => {
    const issues = checkAligned([{ name: 'a', volume: mk(RAS, dims, 'pixdim') }]);
    expect(issues[0].code).toBe('no-orientation');
    expect(checkAligned([{ name: 'a', volume: mk(RAS, dims, 'pixdim') }], { allowUndeclaredOrientation: true })).toEqual([]);
  });
  it('requires at least one image', () => {
    expect(checkAligned([])[0].code).toBe('empty');
  });
});

describe('voxel <-> world mapping', () => {
  it('round-trips for non-identity, flipped and oblique affines', () => {
    for (const A of [RAS, LPS, OBLIQUE]) {
      const w = voxelToWorld(A, [1, 2, 1]);
      const v = worldToVoxel(A, w);
      expect(v[0]).toBeCloseTo(1, 9); expect(v[1]).toBeCloseTo(2, 9); expect(v[2]).toBeCloseTo(1, 9);
    }
    expect(voxelToWorld(RAS, [0, 0, 0])).toEqual([-10, -20, -5]);
  });
});
