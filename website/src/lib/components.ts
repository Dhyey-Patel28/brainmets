/**
 * Connected components and the official region-coverage metric.
 *
 * Official definition (Notebook 24 / final_eval_24): annotated regions are 26-connected components of the
 * reference mask; a region is "covered" when at least 5% of ITS voxels overlap the prediction; a region is
 * "small" when it has strictly fewer than 100 voxels.
 *
 * `anyOverlapStats` reproduces the lenient helper in brainmets/evaluation.py (`overlap_component_stats`:
 * any single overlapping voxel counts). It is NOT equivalent to the official metric.
 */
import type { BinaryMask, Connectivity, CoverageResult, Dims, RegionStat } from './types';

export const OFFICIAL_COVERAGE = { minOverlapFraction: 0.05, smallBelowVoxels: 100, connectivity: 26 as Connectivity };

export function neighbourOffsets(connectivity: Connectivity): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const manhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        if (manhattan === 0) continue;
        if (connectivity === 6 && manhattan > 1) continue;
        if (connectivity === 18 && manhattan > 2) continue;
        out.push([dx, dy, dz]);
      }
  return out;
}

/** Label connected components of a binary volume. Returns labels (0 = background) and the count. */
export function labelComponents(data: Uint8Array, dims: Dims, connectivity: Connectivity): { labels: Int32Array; count: number } {
  const [nx, ny, nz] = dims;
  if (data.length !== nx * ny * nz) throw new Error('Data length does not match dims');
  const labels = new Int32Array(data.length);
  const offsets = neighbourOffsets(connectivity);
  const stack = new Int32Array(data.length);
  let count = 0;
  for (let start = 0; start < data.length; start++) {
    if (!data[start] || labels[start]) continue;
    count++;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = count;
    while (sp > 0) {
      const idx = stack[--sp];
      const x = idx % nx;
      const y = ((idx / nx) | 0) % ny;
      const z = (idx / (nx * ny)) | 0;
      for (const [dx, dy, dz] of offsets) {
        const xx = x + dx, yy = y + dy, zz = z + dz;
        if (xx < 0 || yy < 0 || zz < 0 || xx >= nx || yy >= ny || zz >= nz) continue;
        const j = xx + nx * (yy + ny * zz);
        if (data[j] && !labels[j]) {
          labels[j] = count;
          stack[sp++] = j;
        }
      }
    }
  }
  return { labels, count };
}

/** Connected components of a reference mask, computed once and reused for every prediction. */
export interface RegionMap {
  dims: Dims;
  connectivity: Connectivity;
  labels: Int32Array;
  count: number;
}

export function buildRegionMap(truth: { data: Uint8Array; dims: Dims }, connectivity: Connectivity = 26): RegionMap {
  const { labels, count } = labelComponents(truth.data, truth.dims, connectivity);
  return { dims: truth.dims, connectivity, labels, count };
}

/** For each region: the annotated voxel closest to the region centroid (a guaranteed in-region jump target). */
export function regionRepresentatives(map: RegionMap): { label: number; size: number; centroid: [number, number, number]; voxel: [number, number, number] }[] {
  const [nx, ny] = map.dims;
  const size = new Float64Array(map.count + 1);
  const sum = new Float64Array((map.count + 1) * 3);
  for (let i = 0; i < map.labels.length; i++) {
    const l = map.labels[i];
    if (!l) continue;
    size[l]++;
    sum[l * 3] += i % nx; sum[l * 3 + 1] += ((i / nx) | 0) % ny; sum[l * 3 + 2] += (i / (nx * ny)) | 0;
  }
  const best = new Float64Array(map.count + 1).fill(Infinity);
  const rep = new Int32Array(map.count + 1);
  for (let i = 0; i < map.labels.length; i++) {
    const l = map.labels[i];
    if (!l) continue;
    const dx = (i % nx) - sum[l * 3] / size[l], dy = (((i / nx) | 0) % ny) - sum[l * 3 + 1] / size[l], dz = ((i / (nx * ny)) | 0) - sum[l * 3 + 2] / size[l];
    const d = dx * dx + dy * dy + dz * dz;
    if (d < best[l]) { best[l] = d; rep[l] = i; }
  }
  const out = [];
  for (let l = 1; l <= map.count; l++) {
    const i = rep[l];
    out.push({
      label: l, size: size[l],
      centroid: [sum[l * 3] / size[l], sum[l * 3 + 1] / size[l], sum[l * 3 + 2] / size[l]] as [number, number, number],
      voxel: [i % nx, ((i / nx) | 0) % ny, (i / (nx * ny)) | 0] as [number, number, number],
    });
  }
  return out;
}

/** Same result as regionCoverage, from a precomputed reference RegionMap. */
export function coverageFromRegionMap(
  pred: Uint8Array,
  map: RegionMap,
  criterion: { minOverlapFraction?: number; smallBelowVoxels?: number } = {},
): CoverageResult {
  const crit = { ...OFFICIAL_COVERAGE, ...criterion, connectivity: map.connectivity };
  return coverageCore(pred, map.labels, map.count, map.dims, crit);
}

export function regionCoverage(
  pred: BinaryMask,
  truth: BinaryMask,
  criterion: { minOverlapFraction?: number; smallBelowVoxels?: number; connectivity?: Connectivity } = {},
): CoverageResult {
  const crit = { ...OFFICIAL_COVERAGE, ...criterion };
  if (pred.dims.some((d, i) => d !== truth.dims[i])) throw new Error('Prediction and reference are on different grids');
  const { labels, count } = labelComponents(truth.data, truth.dims, crit.connectivity);
  return coverageCore(pred.data, labels, count, truth.dims, crit);
}

function coverageCore(
  predData: Uint8Array,
  labels: Int32Array,
  count: number,
  dims: Dims,
  crit: { minOverlapFraction: number; smallBelowVoxels: number; connectivity: Connectivity },
): CoverageResult {
  const size = new Float64Array(count + 1);
  const overlap = new Float64Array(count + 1);
  const sum = new Float64Array((count + 1) * 3);
  const [nx, ny] = dims;
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i];
    if (!l) continue;
    size[l]++;
    if (predData[i]) overlap[l]++;
    sum[l * 3] += i % nx;
    sum[l * 3 + 1] += ((i / nx) | 0) % ny;
    sum[l * 3 + 2] += (i / (nx * ny)) | 0;
  }
  const regions: RegionStat[] = [];
  let nCovered = 0, nSmall = 0, nSmallCovered = 0, nAnyOverlap = 0;
  for (let l = 1; l <= count; l++) {
    // Integer comparison avoids floating-point error at exactly 5%: overlap/size >= p  <=>  overlap >= p*size.
    const covered = overlap[l] >= crit.minOverlapFraction * size[l] - 1e-9;
    const small = size[l] < crit.smallBelowVoxels;
    if (covered) nCovered++;
    if (small) nSmall++;
    if (small && covered) nSmallCovered++;
    if (overlap[l] > 0) nAnyOverlap++;
    regions.push({
      label: l, size: size[l], overlap: overlap[l], fraction: overlap[l] / size[l], covered, small,
      centroid: [sum[l * 3] / size[l], sum[l * 3 + 1] / size[l], sum[l * 3 + 2] / size[l]],
    });
  }
  return { criterion: crit, regions, nRegions: count, nCovered, nSmall, nSmallCovered, nAnyOverlap };
}

/** Lenient any-overlap helper equivalent (26-connected reference, a region counts if >=1 voxel overlaps). */
export function anyOverlapStats(pred: BinaryMask, truth: BinaryMask): { nRegions: number; detected: number; falsePositiveComponents: number } {
  const cov = regionCoverage(pred, truth, { minOverlapFraction: 0, connectivity: 26 });
  const detected = cov.regions.filter((r) => r.overlap > 0).length;
  const pc = labelComponents(pred.data, pred.dims, 26);
  const hit = new Uint8Array(pc.count + 1);
  for (let i = 0; i < truth.data.length; i++) if (truth.data[i] && pc.labels[i]) hit[pc.labels[i]] = 1;
  let fpc = 0;
  for (let l = 1; l <= pc.count; l++) if (!hit[l]) fpc++;
  return { nRegions: cov.nRegions, detected, falsePositiveComponents: fpc };
}
