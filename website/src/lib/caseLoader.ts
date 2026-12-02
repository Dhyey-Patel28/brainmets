/**
 * Turn a case manifest + a byte source into a validated, display-ready case.
 * All processing is local: bytes come from an in-memory map (synthetic fixtures) or from same-origin
 * files under /data/real/ (the future JupyterHub export). Nothing is uploaded anywhere.
 */
import { affineFromFlat, type CaseEntry, type ModelEntry, type TargetKind } from './manifest';
import { checkAligned, affinesClose, type AlignmentIssue } from './alignment';
import { parseNifti, writeNifti } from './nifti';
import { errorMap, segmentationMetrics, toBinary } from './metrics';
import { regionCoverage } from './components';
import type { Affine, BinaryMask, CoverageResult, Dims, NumericArray, SegmentationMetrics, Volume } from './types';

/** `signal` lets the caller cancel a read that is no longer needed (the visitor moved to another patient). */
export type ByteSource = (relativePath: string, signal?: AbortSignal) => Promise<Uint8Array>;

export const TARGET_LABELS: Record<TargetKind, number[] | null> = {
  whole: null, // any non-zero
  core: [1, 3],
  enhancing: [3],
  edema: [2],
};

export interface LoadedModel {
  entry: ModelEntry;
  status: 'ok' | 'unavailable' | 'rejected';
  /** Why a model is unavailable/rejected. Unavailable models are never scored as 0. */
  reason?: string;
  mask?: Uint8Array;
  truth?: Uint8Array;
  metrics?: SegmentationMetrics;
  coverage?: CoverageResult;
  predUrl?: string;
  errorUrl?: string;
}

export interface LoadedModality { key: string; label: string; url: string; fileName: string; min: number; max: number }

export interface LoadedCase {
  entry: CaseEntry;
  dims: Dims;
  affine: Affine;
  modalities: LoadedModality[];
  /** voxel data per modality key, for the lightweight 2D canvas renderer (gallery, analysis pages) */
  modalityData: Record<string, NumericArray>;
  annotationUrl: string;
  /** raw label volume (0..3) */
  labels: Uint8Array;
  labelCounts: Record<number, number>;
  /** whole / core / enhancing / edema masks derived from labels */
  targets: Record<TargetKind, Uint8Array>;
  models: LoadedModel[];
  issues: AlignmentIssue[];
  /** blob URLs to revoke on unmount */
  urls: string[];
}

function blobUrl(bytes: Uint8Array, urls: string[]): string {
  const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
  urls.push(u);
  return u;
}

function range(v: Volume): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const d = v.data;
  for (let i = 0; i < d.length; i += 3) { // stride keeps this cheap; used for display window only
    const x = d[i];
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  return [lo, hi];
}

export function revokeCase(c: LoadedCase | null): void {
  c?.urls.forEach((u) => URL.revokeObjectURL(u));
}

export async function loadCase(entry: CaseEntry, source: ByteSource): Promise<LoadedCase> {
  const urls: string[] = [];
  const issues: AlignmentIssue[] = [];
  const allowUndeclared = entry.origin === 'synthetic';

  const modBytes = await Promise.all(entry.modalities.map((m) => source(m.path)));
  const modVols = await Promise.all(modBytes.map((b) => parseNifti(b)));
  const annVol = await parseNifti(await source(entry.annotation.path));

  issues.push(...checkAligned([
    ...entry.modalities.map((m, i) => ({ name: `${m.key} (${m.path})`, volume: modVols[i] })),
    { name: `annotation (${entry.annotation.path})`, volume: annVol },
  ], { allowUndeclaredOrientation: allowUndeclared }));
  if (entry.shape && !entry.shape.every((n, i) => n === annVol.dims[i])) issues.push({ code: 'shape', message: `Manifest shape ${entry.shape.join('x')} differs from annotation header ${annVol.dims.join('x')}` });
  if (entry.affine && !affinesClose(affineFromFlat(entry.affine), annVol.affine)) issues.push({ code: 'affine', message: 'Manifest affine differs from annotation header' });
  if (issues.length) {
    // Geometry problems are fatal: never resample or align by shape alone.
    throw new Error(`Geometry validation failed for case ${entry.id}: ${issues.map((i) => i.message).join('; ')}`);
  }

  // Label sanity (original contract: 0,1,2,3 only; integer valued).
  const labels = new Uint8Array(annVol.data.length);
  const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (let i = 0; i < labels.length; i++) {
    const x = annVol.data[i];
    if (!Number.isFinite(x) || Math.abs(x - Math.round(x)) > 1e-3 || !(x === 0 || x === 1 || x === 2 || x === 3)) {
      throw new Error(`Case ${entry.id}: unexpected annotation label ${x}; allowed labels are 0, 1, 2, 3`);
    }
    labels[i] = x;
    counts[x]++;
  }
  const targets = {} as Record<TargetKind, Uint8Array>;
  (Object.keys(TARGET_LABELS) as TargetKind[]).forEach((t) => { targets[t] = toBinary(labels, TARGET_LABELS[t]); });

  const annotationUrl = blobUrl(writeNifti({ dims: annVol.dims, affine: annVol.affine, data: labels, datatype: 'uint8', description: 'annotation labels' }), urls);
  const modalities: LoadedModality[] = entry.modalities.map((m, i) => {
    const [min, max] = range(modVols[i]);
    return { key: m.key, label: m.label, url: blobUrl(modBytes[i], urls), fileName: m.path.endsWith('.gz') ? `${m.key}.nii.gz` : `${m.key}.nii`, min, max };
  });

  const models: LoadedModel[] = [];
  for (const me of entry.models) {
    if (!me.path) { models.push({ entry: me, status: 'unavailable', reason: 'No prediction mask exported for this case (unavailable, not scored as 0)' }); continue; }
    try {
      const pv = await parseNifti(await source(me.path));
      const geo = checkAligned([{ name: 'annotation', volume: annVol }, { name: `prediction ${me.id}`, volume: pv }], { allowUndeclaredOrientation: allowUndeclared });
      if (geo.length) { models.push({ entry: me, status: 'rejected', reason: geo.map((g) => g.message).join('; ') }); continue; }
      const mask = new Uint8Array(pv.data.length);
      let bad: number | null = null;
      for (let i = 0; i < mask.length; i++) {
        const x = pv.data[i];
        if (x === 0) continue;
        if (x === 1) mask[i] = 1;
        else { bad = x; break; }
      }
      if (bad !== null) { models.push({ entry: me, status: 'rejected', reason: `Prediction must be a binary 0/1 mask; found value ${bad}. Threshold before export.` }); continue; }
      const truth = targets[me.target];
      const pm: BinaryMask = { dims: pv.dims, affine: pv.affine, data: mask };
      const tm: BinaryMask = { dims: annVol.dims, affine: annVol.affine, data: truth };
      models.push({
        entry: me, status: 'ok', mask, truth,
        metrics: segmentationMetrics(pm, tm),
        coverage: regionCoverage(pm, tm),
        predUrl: blobUrl(writeNifti({ dims: pv.dims, affine: annVol.affine, data: mask, datatype: 'uint8', description: `prediction ${me.id}` }), urls),
        errorUrl: blobUrl(writeNifti({ dims: pv.dims, affine: annVol.affine, data: errorMap(mask, truth), datatype: 'uint8', description: `error map ${me.id}: 1 TP 2 FP 3 FN` }), urls),
      });
    } catch (e) {
      models.push({ entry: me, status: 'rejected', reason: e instanceof Error ? e.message : String(e) });
    }
  }
  const modalityData: Record<string, NumericArray> = {};
  entry.modalities.forEach((m, i) => { modalityData[m.key] = modVols[i].data; });
  return { entry, dims: annVol.dims, affine: annVol.affine, modalities, modalityData, annotationUrl, labels, labelCounts: counts, targets, models, issues, urls };
}
