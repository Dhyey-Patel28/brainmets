import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSyntheticBundle } from './syntheticCase';
import { gzip } from '../lib/nifti';
import { validateManifest, type CaseManifest } from '../lib/manifest';

/**
 * Dev tool, skipped in normal runs. With WRITE_REAL_FIXTURE=1 it writes a *research-shaped* export built from the
 * synthetic phantom (gzip-compressed files, origin "research", anonymous id) into public/data/real/, so the real-data
 * loading path (fetch, .nii.gz, manifest validation, geometry checks) can be exercised in the browser without any
 * patient data. With REMOVE_REAL_FIXTURE=1 it deletes that folder again.
 */
const root = new URL('../../public/data/real/', import.meta.url);
describe.skipIf(!process.env.WRITE_REAL_FIXTURE)('write research-shaped fixture (synthetic content)', () => {
  it('writes manifest + .nii.gz files', async () => {
    const b = buildSyntheticBundle();
    const src = b.manifest.cases[0];
    const base = new URL('cases/DEMO-FIXTURE/', root);
    mkdirSync(base, { recursive: true });
    const rename = (p: string, to: string) => ({ from: p, to });
    const files = [
      ...src.modalities.map((m) => rename(m.path, `${m.key}.nii.gz`)),
      rename(src.annotation.path, 'annotation.nii.gz'),
      ...src.models.map((m) => rename(m.path!, `pred_${m.id}.nii.gz`)),
    ];
    for (const f of files) writeFileSync(new URL(f.to, base), await gzip(b.files.get(f.from)!));
    const manifest: CaseManifest = {
      schemaVersion: 1, generatedUtc: new Date().toISOString(),
      cases: [{
        id: 'DEMO-FIXTURE', partition: 'val', origin: 'research',
        description: 'TEST FIXTURE: synthetic content packaged like a research export, used only to test the real-data loading path.',
        modalities: src.modalities.map((m) => ({ ...m, path: `cases/DEMO-FIXTURE/${m.key}.nii.gz` })),
        annotation: { ...src.annotation, path: 'cases/DEMO-FIXTURE/annotation.nii.gz' },
        models: src.models.map((m) => ({ id: m.id, name: m.name.replace('Synthetic', 'Fixture'), notebook: 'n/a', target: 'whole' as const, scoreGrid: 'native' as const, metricDefinition: 'binary whole-tumour Dice/IoU', path: `cases/DEMO-FIXTURE/pred_${m.id}.nii.gz` })),
        shape: src.shape, affine: src.affine,
      }],
    };
    expect(validateManifest(manifest).errors).toEqual([]);
    writeFileSync(new URL('manifest.json', root), JSON.stringify(manifest, null, 2));
  });
});
describe.skipIf(!process.env.REMOVE_REAL_FIXTURE)('remove fixture', () => {
  it('deletes public/data/real', () => { rmSync(root, { recursive: true, force: true }); });
});
