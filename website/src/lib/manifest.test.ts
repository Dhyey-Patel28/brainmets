import { describe, expect, it } from 'vitest';
import { validateManifest, isSafeRelativePath, type CaseManifest } from './manifest';
import { loadCase } from './caseLoader';
import { buildSyntheticBundle } from '../synthetic/syntheticCase';
import { writeNifti } from './nifti';
import type { Affine } from './types';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const base = (): CaseManifest => clone(buildSyntheticBundle().manifest);

describe('manifest validation', () => {
  it('accepts the synthetic manifest', () => {
    const r = validateManifest(base());
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });
  it('rejects non-local or traversing paths', () => {
    for (const p of ['http://x/y.nii', '/etc/a.nii', '../a.nii', 'a/../../b.nii.gz', 'C:\\a.nii', 'file.txt']) expect(isSafeRelativePath(p)).toBe(false);
    expect(isSafeRelativePath('cases/c01/t1c.nii.gz')).toBe(true);
    const m = base(); m.cases[0].modalities[0].path = 'https://example.com/t1.nii';
    expect(validateManifest(m).ok).toBe(false);
  });
  it('rejects original patient identifiers as case ids', () => {
    const m = base(); m.cases[0].id = 'BraTS-MET-99999-999';
    expect(validateManifest(m).errors.join()).toMatch(/anonymous demo ID/);
  });
  it('does not allow research and synthetic data to be mixed in one entry', () => {
    const m = base(); m.cases[0].origin = 'research';
    expect(validateManifest(m).errors.join()).toMatch(/do not mix/);
  });
  it('requires synthetic models to carry a not-a-trained-model note', () => {
    const m = base(); delete m.cases[0].models[0].note;
    expect(validateManifest(m).errors.join()).toMatch(/synthetic models need a note/);
  });
  it('validates saved metric ranges and duplicate ids', () => {
    const m = base();
    m.cases[0].models[0].savedMetric = { dice: 1.4, source: 'x' };
    m.cases.push(clone(m.cases[0]));
    const e = validateManifest(m).errors.join();
    expect(e).toMatch(/savedMetric invalid/); expect(e).toMatch(/duplicated/);
  });
  it('accepts a research case entry with a missing prediction path (unavailable model)', () => {
    const m = base();
    const c = m.cases[0];
    c.origin = 'research'; c.partition = 'test'; c.id = 'DEMO-07';
    c.models = [{ id: 'proposed', name: 'Proposed ResNet50', notebook: '20', target: 'whole', scoreGrid: 'native', metricDefinition: 'whole-tumour Dice', threshold: 0.5 }];
    expect(validateManifest(m).errors).toEqual([]);
  });
});

describe('case loading from the synthetic fixture', () => {
  it('loads, validates geometry and computes metrics for every scripted prediction', async () => {
    const b = buildSyntheticBundle();
    const lc = await loadCase(b.manifest.cases[0], b.source);
    expect(lc.dims).toEqual([80, 96, 64]);
    expect(lc.modalities.map((m) => m.key)).toEqual(['t1n', 't1c', 't2w', 't2f']);
    expect(lc.models.every((m) => m.status === 'ok')).toBe(true);
    const by = Object.fromEntries(lc.models.map((m) => [m.entry.id, m]));
    // known failure modes
    expect(by['syn-a'].metrics!.fn).toBe(0);                 // over-segmenter never misses annotated voxels
    expect(by['syn-a'].metrics!.fp).toBeGreaterThan(0);
    expect(by['syn-b'].coverage!.nSmallCovered).toBe(0);     // misses every small region
    expect(by['syn-b'].coverage!.nSmall).toBeGreaterThanOrEqual(3);
    expect(by['syn-c'].metrics!.dice).toBeGreaterThan(0.3);
    expect(by['syn-c'].metrics!.dice).toBeLessThan(0.9);
    expect(by['syn-d'].metrics!.dice).toBeGreaterThan(0.85);
    lc.urls.forEach((u) => URL.revokeObjectURL(u));
  });
  it('rejects a prediction on a different affine (orientation flipped) instead of aligning it', async () => {
    const b = buildSyntheticBundle();
    const files = new Map(b.files);
    const flipped: Affine = [[-2, 0, 0, 79], [0, 2, 0, -95], [0, 0, 2.5, -78.75], [0, 0, 0, 1]];
    files.set('synthetic/syn-a.nii', writeNifti({ dims: [80, 96, 64], affine: flipped, data: new Uint8Array(80 * 96 * 64), datatype: 'uint8' }));
    const lc = await loadCase(b.manifest.cases[0], async (p) => files.get(p)!);
    const a = lc.models.find((m) => m.entry.id === 'syn-a')!;
    expect(a.status).toBe('rejected');
    expect(a.reason).toMatch(/affine/);
    expect(a.metrics).toBeUndefined();
    lc.urls.forEach((u) => URL.revokeObjectURL(u));
  });
  it('rejects a prediction with the wrong shape', async () => {
    const b = buildSyntheticBundle();
    const files = new Map(b.files);
    files.set('synthetic/syn-b.nii', writeNifti({ dims: [80, 96, 63], affine: [[2, 0, 0, -79], [0, 2, 0, -95], [0, 0, 2.5, -78.75], [0, 0, 0, 1]], data: new Uint8Array(80 * 96 * 63), datatype: 'uint8' }));
    const lc = await loadCase(b.manifest.cases[0], async (p) => files.get(p)!);
    expect(lc.models.find((m) => m.entry.id === 'syn-b')!.status).toBe('rejected');
    lc.urls.forEach((u) => URL.revokeObjectURL(u));
  });
  it('rejects non-binary (probability) predictions and marks missing predictions unavailable, not zero', async () => {
    const b = buildSyntheticBundle();
    const files = new Map(b.files);
    const prob = new Float32Array(80 * 96 * 64); prob[5] = 0.7;
    files.set('synthetic/syn-c.nii', writeNifti({ dims: [80, 96, 64], affine: [[2, 0, 0, -79], [0, 2, 0, -95], [0, 0, 2.5, -78.75], [0, 0, 0, 1]], data: prob, datatype: 'float32' }));
    const entry = clone(b.manifest.cases[0]);
    delete entry.models[3].path;
    const lc = await loadCase(entry, async (p) => files.get(p)!);
    expect(lc.models.find((m) => m.entry.id === 'syn-c')!.status).toBe('rejected');
    const missing = lc.models.find((m) => m.entry.id === 'syn-d')!;
    expect(missing.status).toBe('unavailable');
    expect(missing.metrics).toBeUndefined();
    lc.urls.forEach((u) => URL.revokeObjectURL(u));
  });
  it('fails the whole case when modalities do not share a grid', async () => {
    const b = buildSyntheticBundle();
    const files = new Map(b.files);
    files.set('synthetic/t2w.nii', writeNifti({ dims: [80, 96, 64], affine: [[2, 0, 0, -78], [0, 2, 0, -95], [0, 0, 2.5, -78.75], [0, 0, 0, 1]], data: new Float32Array(80 * 96 * 64), datatype: 'float32' }));
    await expect(loadCase(b.manifest.cases[0], async (p) => files.get(p)!)).rejects.toThrow(/Geometry validation failed/);
  });
  it('rejects annotation labels outside {0,1,2,3}', async () => {
    const b = buildSyntheticBundle();
    const files = new Map(b.files);
    const lab = new Uint8Array(80 * 96 * 64); lab[10] = 4;
    files.set('synthetic/annotation.nii', writeNifti({ dims: [80, 96, 64], affine: [[2, 0, 0, -79], [0, 2, 0, -95], [0, 0, 2.5, -78.75], [0, 0, 0, 1]], data: lab, datatype: 'uint8' }));
    await expect(loadCase(b.manifest.cases[0], async (p) => files.get(p)!)).rejects.toThrow(/unexpected annotation label/);
  });
});
