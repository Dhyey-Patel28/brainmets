import { generatePhantom } from './phantom';
import { labelComponents } from '../lib/components';
import { writeNifti } from '../lib/nifti';
import type { CaseEntry, CaseManifest } from '../lib/manifest';
import type { ByteSource } from '../lib/caseLoader';

export const SYNTHETIC_CASE_ID = 'SYN-001';
export const SYNTHETIC_BANNER = 'SYNTHETIC DATA — procedurally generated phantom. Not a patient. Predictions are scripted perturbations, not outputs of any trained model.';

export interface SyntheticBundle {
  manifest: CaseManifest;
  source: ByteSource;
  files: Map<string, Uint8Array>;
}

let cache: SyntheticBundle | null = null;

/** Builds the synthetic case (in memory, ~1 s). Deterministic: identical on every call. */
export function buildSyntheticBundle(): SyntheticBundle {
  if (cache) return cache;
  const p = generatePhantom((m) => labelComponents(m, [80, 96, 64], 26));
  const files = new Map<string, Uint8Array>();
  const nii = (data: ArrayLike<number>, datatype: 'uint8' | 'float32', description: string) =>
    writeNifti({ dims: p.dims, affine: p.affine, data, datatype, description });
  const mods = [
    { key: 't1n', label: 'T1 native' }, { key: 't1c', label: 'T1 post-contrast' },
    { key: 't2w', label: 'T2-weighted' }, { key: 't2f', label: 'T2-FLAIR' },
  ] as const;
  for (const m of mods) files.set(`synthetic/${m.key}.nii`, nii(p.modalities[m.key], 'float32', `synthetic ${m.key}`));
  files.set('synthetic/annotation.nii', nii(p.annotation, 'uint8', 'synthetic annotation'));
  for (const pr of p.predictions) files.set(`synthetic/${pr.id}.nii`, nii(pr.mask, 'uint8', pr.name));
  const entry: CaseEntry = {
    id: SYNTHETIC_CASE_ID,
    partition: 'synthetic',
    origin: 'synthetic',
    description: 'Procedural phantom with six spherical lesions (large, medium, medium-small, two small, one tiny), a BraTS-METS style label scheme and four scripted prediction failure modes.',
    modalities: mods.map((m) => ({ key: m.key, label: m.label, path: `synthetic/${m.key}.nii` })),
    annotation: { path: 'synthetic/annotation.nii', labelMap: { '1': 'Necrotic / non-enhancing core', '2': 'Peritumoral edema', '3': 'Enhancing tumour' }, wholeTumor: 'nonzero' },
    models: p.predictions.map((pr) => ({
      id: pr.id, name: pr.name, notebook: 'n/a (synthetic)', target: 'whole' as const, path: `synthetic/${pr.id}.nii`,
      scoreGrid: 'native' as const, metricDefinition: 'binary whole-tumour Dice/IoU on the phantom grid',
      note: `Synthetic stand-in, not an output of any trained model. ${pr.behaviour}`,
    })),
    shape: p.dims,
    affine: p.affine.flat(),
    tags: ['synthetic'],
  };
  const manifest: CaseManifest = { schemaVersion: 1, generatedUtc: '2026-11-28T00:00:00Z', cases: [entry] };
  const source: ByteSource = async (path) => {
    const b = files.get(path);
    if (!b) throw new Error(`Synthetic file not found: ${path}`);
    return b;
  };
  cache = { manifest, source, files };
  return cache;
}
