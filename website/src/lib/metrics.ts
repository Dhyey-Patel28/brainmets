/**
 * Segmentation metrics. Definitions follow the "Metric contract" of the handoff document
 * and mirror brainmets/evaluation.py (binary Dice/IoU; both-empty -> 1).
 */
import type { BinaryMask, Confusion, Dims, SegmentationMetrics } from './types';

export function sameDims(a: Dims, b: Dims): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** TP = P&G, FP = P&~G, FN = ~P&G (voxelwise, masks must share a grid). */
export function confusion(pred: Uint8Array, truth: Uint8Array): Confusion {
  if (pred.length !== truth.length) throw new Error(`Mask size mismatch: ${pred.length} vs ${truth.length}`);
  let tp = 0, fp = 0, fn = 0;
  for (let i = 0; i < pred.length; i++) {
    const p = pred[i] !== 0, g = truth[i] !== 0;
    if (p && g) tp++;
    else if (p) fp++;
    else if (g) fn++;
  }
  return { tp, fp, fn, tn: pred.length - tp - fp - fn };
}

/** Dice = 2TP/(2TP+FP+FN); IoU = TP/(TP+FP+FN). Both-empty returns 1 (package convention, flagged by bothEmpty). */
export function diceIouFromCounts(c: Confusion): { dice: number; iou: number; bothEmpty: boolean } {
  const dTotal = 2 * c.tp + c.fp + c.fn;
  const uTotal = c.tp + c.fp + c.fn;
  return {
    dice: dTotal === 0 ? 1 : (2 * c.tp) / dTotal,
    iou: uTotal === 0 ? 1 : c.tp / uTotal,
    bothEmpty: dTotal === 0,
  };
}

export function segmentationMetrics(pred: BinaryMask, truth: BinaryMask): SegmentationMetrics {
  if (!sameDims(pred.dims, truth.dims)) {
    throw new Error(`Cannot compute metrics on different grids: ${pred.dims.join('x')} vs ${truth.dims.join('x')}`);
  }
  const c = confusion(pred.data, truth.data);
  return { ...c, ...diceIouFromCounts(c), predVoxels: c.tp + c.fp, truthVoxels: c.tp + c.fn };
}

/** Preserved original aggregation: arithmetic mean of patient Dice. */
export function meanPatientDice(patientDice: number[]): number {
  if (!patientDice.length) throw new Error('No patients');
  return patientDice.reduce((s, x) => s + x, 0) / patientDice.length;
}

/** Pooled-voxel Dice. NOT the project's reported aggregate; provided only to show how the two differ. */
export function pooledDice(counts: Confusion[]): number {
  const tp = counts.reduce((s, c) => s + c.tp, 0);
  const fp = counts.reduce((s, c) => s + c.fp, 0);
  const fn = counts.reduce((s, c) => s + c.fn, 0);
  return diceIouFromCounts({ tp, fp, fn, tn: 0 }).dice;
}

/** abs(det(A[:3,:3])) in mm^3 per voxel (assumes millimetre units). */
export function voxelVolumeMm3(affine: number[][]): number {
  const [a, b, c] = [affine[0], affine[1], affine[2]];
  const det =
    a[0] * (b[1] * c[2] - b[2] * c[1]) -
    a[1] * (b[0] * c[2] - b[2] * c[0]) +
    a[2] * (b[0] * c[1] - b[1] * c[0]);
  return Math.abs(det);
}

export function physicalVolumeMm3(voxels: number, affine: number[][]): number {
  return voxels * voxelVolumeMm3(affine);
}

/** Binary mask from a label volume. `labels` null means "any non-zero". */
export function toBinary(data: ArrayLike<number>, labels: number[] | null = null): Uint8Array {
  const out = new Uint8Array(data.length);
  if (labels === null) for (let i = 0; i < data.length; i++) out[i] = data[i] !== 0 ? 1 : 0;
  else if (data instanceof Uint8Array && labels.every((l) => Number.isInteger(l) && l >= 0 && l < 256)) {
    // label volumes are bytes: a 256-entry table is several times faster than a Set lookup per voxel
    const table = new Uint8Array(256);
    for (const l of labels) table[l] = 1;
    for (let i = 0; i < data.length; i++) out[i] = table[data[i]];
  } else {
    const set = new Set(labels);
    for (let i = 0; i < data.length; i++) out[i] = set.has(data[i]) ? 1 : 0;
  }
  return out;
}

/** Union of masks by logical OR. Never sum labels or average Dice to emulate an ensemble. */
export function unionMasks(...masks: Uint8Array[]): Uint8Array {
  if (!masks.length) throw new Error('No masks');
  const out = new Uint8Array(masks[0].length);
  for (const m of masks) {
    if (m.length !== out.length) throw new Error('Mask size mismatch');
    for (let i = 0; i < out.length; i++) if (m[i]) out[i] = 1;
  }
  return out;
}

/** Error map: 1 = TP, 2 = FP, 3 = FN, 0 = true negative. */
export function errorMap(pred: Uint8Array, truth: Uint8Array): Uint8Array {
  if (pred.length !== truth.length) throw new Error('Mask size mismatch');
  const out = new Uint8Array(pred.length);
  for (let i = 0; i < out.length; i++) {
    const p = pred[i] !== 0, g = truth[i] !== 0;
    out[i] = p && g ? 1 : p ? 2 : g ? 3 : 0;
  }
  return out;
}

/**
 * The skin of a labelled volume: voxels that have a different value in at least one of their six face neighbours
 * (the volume border counts as background). Labels are kept, so a multi-class annotation keeps its colours.
 * Used for contour rendering: a one-voxel shell shows up as a thin line in every viewing plane.
 */
export function edgeVoxels(labels: Uint8Array, dims: [number, number, number]): Uint8Array {
  const [nx, ny, nz] = dims;
  if (labels.length !== nx * ny * nz) throw new Error('Mask size mismatch');
  const out = new Uint8Array(labels.length);
  const sx = 1, sy = nx, sz = nx * ny;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = x + y * sy + z * sz, v = labels[i];
    if (!v) continue;
    if ((x === 0 || labels[i - sx] !== v) || (x === nx - 1 || labels[i + sx] !== v)
      || (y === 0 || labels[i - sy] !== v) || (y === ny - 1 || labels[i + sy] !== v)
      || (z === 0 || labels[i - sz] !== v) || (z === nz - 1 || labels[i + sz] !== v)) out[i] = v;
  }
  return out;
}
