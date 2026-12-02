/**
 * Geometry validation mirroring brainmets/data.py `load_aligned`:
 * 3D shape equality and affine equality (atol=1e-3, rtol=1e-4, numpy.allclose semantics:
 * |a-b| <= atol + rtol*|b|, with b the reference). Mismatches are REJECTED; nothing is ever resampled
 * or aligned by shape alone. Volumes that declare no orientation are rejected unless explicitly allowed
 * (an identity/pixdim-only affine is not a verified transform).
 */
import type { Affine, Dims, Volume } from './types';

export const AFFINE_ATOL = 1e-3;
export const AFFINE_RTOL = 1e-4;

export interface AlignmentIssue {
  code: 'shape' | 'affine' | 'ndim' | 'no-orientation' | 'empty';
  message: string;
}

export function affinesClose(a: Affine, b: Affine, atol = AFFINE_ATOL, rtol = AFFINE_RTOL): boolean {
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    if (!(Math.abs(a[r][c] - b[r][c]) <= atol + rtol * Math.abs(b[r][c]))) return false;
  }
  return true;
}

export function checkAligned(
  volumes: { name: string; volume: Pick<Volume, 'dims' | 'affine' | 'affineSource'> }[],
  options: { allowUndeclaredOrientation?: boolean } = {},
): AlignmentIssue[] {
  const issues: AlignmentIssue[] = [];
  if (!volumes.length) return [{ code: 'empty', message: 'At least one image is required' }];
  const ref = volumes[0];
  for (const { name, volume } of volumes) {
    if (volume.dims.length !== 3) issues.push({ code: 'ndim', message: `${name}: expected 3D, got ${volume.dims.length}D` });
    if (!options.allowUndeclaredOrientation && volume.affineSource === 'pixdim') {
      issues.push({ code: 'no-orientation', message: `${name}: header declares no sform/qform orientation; refusing to assume one` });
    }
    if (volume === ref.volume) continue;
    const d: Dims = volume.dims;
    if (d[0] !== ref.volume.dims[0] || d[1] !== ref.volume.dims[1] || d[2] !== ref.volume.dims[2]) {
      issues.push({ code: 'shape', message: `${name}: shape ${d.join('x')} differs from ${ref.name} ${ref.volume.dims.join('x')}` });
    }
    if (!affinesClose(volume.affine, ref.volume.affine)) {
      issues.push({ code: 'affine', message: `${name}: world-coordinate affine differs from ${ref.name} (atol ${AFFINE_ATOL}, rtol ${AFFINE_RTOL})` });
    }
  }
  return issues;
}

/** Throwing form, analogous to load_aligned raising ValueError. */
export function assertAligned(volumes: Parameters<typeof checkAligned>[0], options?: Parameters<typeof checkAligned>[1]): void {
  const issues = checkAligned(volumes, options);
  if (issues.length) throw new Error(issues.map((i) => i.message).join('; '));
}

/** voxel (i,j,k) -> world mm */
export function voxelToWorld(affine: Affine, v: [number, number, number]): [number, number, number] {
  return [0, 1, 2].map((r) => affine[r][0] * v[0] + affine[r][1] * v[1] + affine[r][2] * v[2] + affine[r][3]) as [number, number, number];
}

/** world mm -> voxel (i,j,k), real valued (3x3 inverse via adjugate). */
export function worldToVoxel(affine: Affine, w: [number, number, number]): [number, number, number] {
  const m = affine;
  const a = m[0][0], b = m[0][1], c = m[0][2], d = m[1][0], e = m[1][1], f = m[1][2], g = m[2][0], h = m[2][1], i = m[2][2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) throw new Error('Singular affine');
  const inv = [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
  const t = [w[0] - m[0][3], w[1] - m[1][3], w[2] - m[2][3]];
  return [0, 1, 2].map((r) => inv[r][0] * t[0] + inv[r][1] * t[1] + inv[r][2] * t[2]) as [number, number, number];
}
