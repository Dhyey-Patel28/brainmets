/**
 * SYNTHETIC phantom used to develop and test the viewer. Everything here is generated procedurally from a
 * fixed seed. It is NOT patient data, NOT derived from patient data, and the "predictions" are NOT outputs
 * of any trained model: they are deterministic perturbations of the synthetic annotation that mimic named
 * failure modes (over-segmentation, missed small lesions, boundary shift, noisy boundary).
 */
import type { Affine, BinaryMask, Dims } from '../lib/types';
import { toBinary } from '../lib/metrics';

export const PHANTOM_DIMS: Dims = [80, 96, 64];
/** RAS-oriented, 2.0 x 2.0 x 2.5 mm voxels, origin so that the volume centre is near world (0,0,0). */
export const PHANTOM_AFFINE: Affine = [
  [2.0, 0, 0, -79],
  [0, 2.0, 0, -95],
  [0, 0, 2.5, -78.75],
  [0, 0, 0, 1],
];

export type PhantomModality = 't1n' | 't1c' | 't2w' | 't2f';

export interface PhantomLesion {
  name: string;
  centre: [number, number, number];
  radius: number;
  edemaRadius: number;
  /** radius of the necrotic core (label 1); 0 => fully enhancing (label 3) */
  coreRadius: number;
  note: string;
}

export const PHANTOM_LESIONS: PhantomLesion[] = [
  { name: 'large', centre: [28, 56, 34], radius: 9.5, edemaRadius: 15, coreRadius: 4.5, note: 'large lesion with necrotic core, enhancing rim and edema' },
  { name: 'medium', centre: [56, 36, 30], radius: 5.5, edemaRadius: 8.5, coreRadius: 0, note: 'medium enhancing lesion with edema' },
  { name: 'medium-small', centre: [50, 66, 40], radius: 3.3, edemaRadius: 0, coreRadius: 0, note: 'just above the 100-voxel small-region threshold' },
  { name: 'small-a', centre: [40, 30, 26], radius: 2.6, edemaRadius: 0, coreRadius: 0, note: 'small lesion (< 100 voxels)' },
  { name: 'small-b', centre: [20, 34, 38], radius: 2.2, edemaRadius: 0, coreRadius: 0, note: 'small lesion (< 100 voxels)' },
  { name: 'tiny', centre: [60, 60, 22], radius: 1.5, edemaRadius: 0, coreRadius: 0, note: 'tiny lesion (under 20 voxels)' },
];

export const PHANTOM_LABELS = { 1: 'Necrotic / non-enhancing core', 2: 'Peritumoral edema', 3: 'Enhancing tumour' } as const;

/** mulberry32 PRNG */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const idx = (d: Dims, x: number, y: number, z: number) => x + d[0] * (y + d[1] * z);
// Isotropic-in-voxel-space distance is used for lesion shapes (they are drawn in voxel units).
const dist = (x: number, y: number, z: number, c: [number, number, number]) => Math.hypot(x - c[0], y - c[1], z - c[2]);

export interface Phantom {
  dims: Dims;
  affine: Affine;
  modalities: Record<PhantomModality, Float32Array>;
  /** labels 0..3 (BraTS-METS convention: 1 = core, 2 = edema, 3 = enhancing) */
  annotation: Uint8Array;
  predictions: SyntheticPrediction[];
  lesions: PhantomLesion[];
}

export interface SyntheticPrediction {
  id: string;
  name: string;
  behaviour: string;
  mask: Uint8Array;
}

export function generateAnnotation(dims: Dims = PHANTOM_DIMS): Uint8Array {
  const lab = new Uint8Array(dims[0] * dims[1] * dims[2]);
  // edema first (so lesion bodies overwrite it)
  for (const L of PHANTOM_LESIONS) {
    if (L.edemaRadius <= 0) continue;
    const r = Math.ceil(L.edemaRadius) + 1;
    for (let z = Math.max(0, Math.floor(L.centre[2] - r)); z <= Math.min(dims[2] - 1, L.centre[2] + r); z++)
      for (let y = Math.max(0, Math.floor(L.centre[1] - r)); y <= Math.min(dims[1] - 1, L.centre[1] + r); y++)
        for (let x = Math.max(0, Math.floor(L.centre[0] - r)); x <= Math.min(dims[0] - 1, L.centre[0] + r); x++)
          if (dist(x, y, z, L.centre) <= L.edemaRadius && lab[idx(dims, x, y, z)] === 0) lab[idx(dims, x, y, z)] = 2;
  }
  for (const L of PHANTOM_LESIONS) {
    const r = Math.ceil(L.radius) + 1;
    for (let z = Math.max(0, Math.floor(L.centre[2] - r)); z <= Math.min(dims[2] - 1, L.centre[2] + r); z++)
      for (let y = Math.max(0, Math.floor(L.centre[1] - r)); y <= Math.min(dims[1] - 1, L.centre[1] + r); y++)
        for (let x = Math.max(0, Math.floor(L.centre[0] - r)); x <= Math.min(dims[0] - 1, L.centre[0] + r); x++) {
          const d = dist(x, y, z, L.centre);
          if (d <= L.radius) lab[idx(dims, x, y, z)] = L.coreRadius > 0 && d <= L.coreRadius ? 1 : 3;
        }
  }
  return lab;
}

function dilate(mask: Uint8Array, dims: Dims, iterations: number): Uint8Array {
  let cur = mask;
  for (let it = 0; it < iterations; it++) {
    const next = new Uint8Array(cur);
    for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) {
      const i = idx(dims, x, y, z);
      if (cur[i]) continue;
      if ((x > 0 && cur[i - 1]) || (x < dims[0] - 1 && cur[i + 1]) || (y > 0 && cur[i - dims[0]]) || (y < dims[1] - 1 && cur[i + dims[0]])
        || (z > 0 && cur[i - dims[0] * dims[1]]) || (z < dims[2] - 1 && cur[i + dims[0] * dims[1]])) next[i] = 1;
    }
    cur = next;
  }
  return cur;
}

function erode(mask: Uint8Array, dims: Dims): Uint8Array {
  const inv = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) inv[i] = mask[i] ? 0 : 1;
  const grown = dilate(inv, dims, 1);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] && !grown[i] ? 1 : 0;
  return out;
}

function shift(mask: Uint8Array, dims: Dims, dx: number, dy: number, dz: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) {
    if (!mask[idx(dims, x, y, z)]) continue;
    const xx = x + dx, yy = y + dy, zz = z + dz;
    if (xx >= 0 && yy >= 0 && zz >= 0 && xx < dims[0] && yy < dims[1] && zz < dims[2]) out[idx(dims, xx, yy, zz)] = 1;
  }
  return out;
}

/** Remove every 26-connected component smaller than `minVoxels` from a mask (used to fake "misses small lesions"). */
function dropSmall(mask: Uint8Array, minVoxels: number, labelFn: (m: Uint8Array) => { labels: Int32Array; count: number }): Uint8Array {
  const { labels, count } = labelFn(mask);
  const size = new Int32Array(count + 1);
  for (let i = 0; i < labels.length; i++) size[labels[i]]++;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) if (mask[i] && size[labels[i]] >= minVoxels) out[i] = 1;
  return out;
}

export function generateSyntheticPredictions(
  annotation: Uint8Array,
  dims: Dims,
  label: (m: Uint8Array) => { labels: Int32Array; count: number },
): SyntheticPrediction[] {
  const whole = toBinary(annotation);
  const r = rng(20261128);
  // A: over-segmentation + a false-positive blob in "healthy" tissue
  const over = dilate(whole, dims, 2);
  const blobC: [number, number, number] = [58, 74, 42];
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) if (dist(x, y, z, blobC) <= 4.2) over[idx(dims, x, y, z)] = 1;
  // B: conservative, misses all regions under 100 voxels
  const conservative = dropSmall(erode(whole, dims), 100, label);
  // C: whole-mask shifted (boundary / registration error)
  const shifted = shift(whole, dims, 3, 2, 0);
  // D: near-perfect with a noisy boundary
  const rimIn = erode(whole, dims);
  const rimOut = dilate(whole, dims, 1);
  const noisy = new Uint8Array(whole);
  for (let i = 0; i < noisy.length; i++) {
    if (whole[i] && !rimIn[i] && r() < 0.35) noisy[i] = 0;
    else if (!whole[i] && rimOut[i] && r() < 0.35) noisy[i] = 1;
  }
  return [
    { id: 'syn-a', name: 'Synthetic A (over-segments)', behaviour: 'Annotation dilated by two voxels plus one false-positive blob in healthy tissue.', mask: over },
    { id: 'syn-b', name: 'Synthetic B (misses small lesions)', behaviour: 'Eroded annotation with every region under 100 voxels removed.', mask: conservative },
    { id: 'syn-c', name: 'Synthetic C (boundary shift)', behaviour: 'Annotation shifted by (3, 2, 0) voxels, mimicking a registration or boundary error.', mask: shifted },
    { id: 'syn-d', name: 'Synthetic D (noisy boundary)', behaviour: 'Annotation with 35% of boundary voxels randomly flipped.', mask: noisy },
  ];
}

/** Four-modality synthetic MRI. Contrast loosely mimics T1n, T1c, T2w and T2-FLAIR; values are arbitrary units. */
export function generatePhantom(label: (m: Uint8Array) => { labels: Int32Array; count: number }): Phantom {
  const dims = PHANTOM_DIMS;
  const n = dims[0] * dims[1] * dims[2];
  const annotation = generateAnnotation(dims);
  const rand = rng(1234);
  const noise = () => (rand() + rand() + rand() + rand() - 2) * 0.5; // approx N(0, ~0.33)
  const centre: [number, number, number] = [dims[0] / 2, dims[1] / 2, dims[2] / 2];
  const brainR: [number, number, number] = [dims[0] * 0.44, dims[1] * 0.46, dims[2] * 0.44];
  const ventR: [number, number, number] = [5, 13, 6];
  const mods: Record<PhantomModality, Float32Array> = { t1n: new Float32Array(n), t1c: new Float32Array(n), t2w: new Float32Array(n), t2f: new Float32Array(n) };
  // tissue intensity table: [WM, GM, CSF, core(1), edema(2), enhancing(3)]
  const T: Record<PhantomModality, number[]> = {
    t1n: [0.80, 0.55, 0.12, 0.35, 0.50, 0.52],
    t1c: [0.82, 0.57, 0.12, 0.30, 0.52, 1.15],
    t2w: [0.40, 0.58, 1.00, 0.80, 0.95, 0.72],
    t2f: [0.38, 0.50, 0.10, 0.65, 1.00, 0.62],
  };
  for (let z = 0; z < dims[2]; z++) for (let y = 0; y < dims[1]; y++) for (let x = 0; x < dims[0]; x++) {
    const i = idx(dims, x, y, z);
    const ex = (x - centre[0]) / brainR[0], ey = (y - centre[1]) / brainR[1], ez = (z - centre[2]) / brainR[2];
    const rr = ex * ex + ey * ey + ez * ez;
    let tissue = -1; // outside head
    if (rr <= 1) tissue = rr > 0.72 ? 1 : 0; // GM shell, WM interior
    for (const sx of [-1, 1]) {
      const vx = (x - (centre[0] + sx * 7)) / ventR[0], vy = (y - (centre[1] + 2)) / ventR[1], vz = (z - centre[2]) / ventR[2];
      if (vx * vx + vy * vy + vz * vz <= 1) tissue = 2;
    }
    const lab = annotation[i];
    for (const m of ['t1n', 't1c', 't2w', 't2f'] as PhantomModality[]) {
      let v = 0;
      if (lab > 0) v = T[m][2 + lab];
      else if (tissue >= 0) v = T[m][tissue];
      else v = 0.02;
      mods[m][i] = Math.max(0, (v + 0.045 * noise()) * 1000);
    }
  }
  return { dims, affine: PHANTOM_AFFINE, modalities: mods, annotation, predictions: generateSyntheticPredictions(annotation, dims, (m) => label(m)), lesions: PHANTOM_LESIONS };
}

export function maskOf(p: Uint8Array, dims: Dims, affine: Affine): BinaryMask {
  return { dims, affine, data: p };
}
