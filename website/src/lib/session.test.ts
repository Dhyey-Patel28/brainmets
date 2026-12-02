import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaseSession, SessionClosedError } from './session';
import { buildSyntheticBundle } from '../synthetic/syntheticCase';
import { writeNifti } from './nifti';
import { buildRegionMap, coverageFromRegionMap, regionCoverage, regionRepresentatives } from './components';
import type { ByteSource } from './caseLoader';

/** Synthetic fixtures only (automated tests); the user-facing app never generates synthetic data. */
const bundle = buildSyntheticBundle();
const entry = bundle.manifest.cases[0];
const counting = (extra?: Map<string, Uint8Array>) => {
  const calls: string[] = [];
  const source: ByteSource = async (p) => { calls.push(p); return (extra?.get(p) ?? bundle.files.get(p))!; };
  return { calls, source };
};

describe('lazy case session', () => {
  it('opening a case reads only the annotation', async () => {
    const { calls, source } = counting();
    const s = new CaseSession(entry, source);
    await s.annotation();
    expect(calls).toEqual([entry.annotation.path]);
    s.dispose();
  });
  it('a modality is read once, only when asked, and cached', async () => {
    const { calls, source } = counting();
    const s = new CaseSession(entry, source);
    await s.modality('t1c');
    await s.modality('t1c');
    expect(calls.filter((c) => c.endsWith('t1c.nii'))).toHaveLength(1);
    expect(calls.some((c) => c.endsWith('t2f.nii'))).toBe(false);
    s.dispose();
  });
  it('choosing another model reads only that prediction and never the MRI again', async () => {
    const { calls, source } = counting();
    const s = new CaseSession(entry, source);
    await s.modality('t1c');
    await s.model('syn-a');
    const before = calls.length;
    await s.model('syn-b');
    expect(calls.slice(before)).toEqual(['synthetic/syn-b.nii']);
    await s.model('syn-a'); // cached
    expect(calls.length).toBe(before + 1);
    expect(calls.filter((c) => c.endsWith('t1c.nii'))).toHaveLength(1);
    s.dispose();
  });
  it('error maps are only built when requested', async () => {
    const { source } = counting();
    const s = new CaseSession(entry, source);
    await s.model('syn-a');
    const nUrls = s.urls.length;
    await s.errorUrl('syn-a');
    expect(s.urls.length).toBe(nUrls + 1);
    s.dispose();
  });
  it('scores a model against its own target, and unavailable models are not scored', async () => {
    const e2 = JSON.parse(JSON.stringify(entry)) as typeof entry;
    e2.models[0].target = 'core'; // pretend the first model predicts the tumor core
    delete e2.models[1].path;
    const s = new CaseSession(e2, bundle.source);
    const a = await s.annotation();
    const core = await s.model('syn-a');
    expect(core.status).toBe('ok');
    // a core-target model is scored against labels 1+3, not the whole tumor
    expect(core.truth).toBe(a.targets.core);
    expect(core.metrics!.truthVoxels).toBe(a.counts[1] + a.counts[3]);
    const missing = await s.model('syn-b');
    expect(missing.status).toBe('unavailable');
    expect(missing.metrics).toBeUndefined();
    s.dispose();
  });
  it('rejects a modality or prediction whose affine differs from the annotation', async () => {
    const dims: [number, number, number] = [80, 96, 64];
    const flipped = [[-2, 0, 0, 79], [0, 2, 0, -95], [0, 0, 2.5, -78.75], [0, 0, 0, 1]];
    const files = new Map<string, Uint8Array>([
      ['synthetic/t1c.nii', writeNifti({ dims, affine: flipped, data: new Float32Array(80 * 96 * 64), datatype: 'float32' })],
      ['synthetic/syn-c.nii', writeNifti({ dims, affine: flipped, data: new Uint8Array(80 * 96 * 64), datatype: 'uint8' })],
    ]);
    const { source } = counting(files);
    const s = new CaseSession(entry, source);
    await expect(s.modality('t1c')).rejects.toThrow(/affine/);
    const m = await s.model('syn-c');
    expect(m.status).toBe('rejected');
    expect(m.reason).toMatch(/affine/);
    s.dispose();
  });
  it('lists lesions with an in-region jump voxel and flags small ones', async () => {
    const s = new CaseSession(entry, bundle.source);
    const a = await s.annotation();
    const lesions = await s.lesions('whole');
    expect(lesions).toHaveLength(6);
    expect(lesions[0].size).toBeGreaterThan(lesions[5].size);
    expect(lesions.filter((l) => l.small).map((l) => l.size).sort((x, y) => x - y)).toEqual([19, 33, 81]);
    for (const l of lesions) expect(a.targets.whole[l.voxel[0] + a.dims[0] * (l.voxel[1] + a.dims[1] * l.voxel[2])]).toBe(1);
    s.dispose();
  });
});

describe('precomputed region map gives the same coverage as the direct computation', () => {
  it('matches regionCoverage for every scripted prediction', async () => {
    const s = new CaseSession(entry, bundle.source);
    const a = await s.annotation();
    const map = buildRegionMap({ data: a.targets.whole, dims: a.dims });
    for (const m of entry.models) {
      const mb = await s.model(m.id);
      const direct = regionCoverage({ dims: a.dims, affine: a.affine, data: mb.mask! }, { dims: a.dims, affine: a.affine, data: a.targets.whole });
      const cached = coverageFromRegionMap(mb.mask!, map);
      expect([cached.nRegions, cached.nCovered, cached.nSmall, cached.nSmallCovered]).toEqual([direct.nRegions, direct.nCovered, direct.nSmall, direct.nSmallCovered]);
    }
    expect(regionRepresentatives(map)).toHaveLength(6);
    s.dispose();
  });
});

/** A source whose reads finish only when the test says so, to reproduce overlapping requests deterministically. */
function gated() {
  const waiting = new Map<string, () => void>();
  const failNext = new Set<string>();
  const reads: string[] = [];
  const source: ByteSource = (path) => new Promise((resolve, reject) => {
    reads.push(path);
    const settle = () => { if (failNext.delete(path)) reject(new Error(`network error reading ${path}`)); else resolve(bundle.files.get(path)!); };
    waiting.set(path, settle);
  });
  const release = (path: string) => { const f = waiting.get(path); if (!f) throw new Error(`no pending read for ${path}`); waiting.delete(path); f(); };
  const flush = () => new Promise<void>((r) => setTimeout(r, 0));
  return { source, release, failNext, reads, flush };
}
const modPath = (key: string) => entry.modalities.find((m) => m.key === key)!.path;

describe('request lifecycle', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('a request that finishes after dispose() creates no object URL and reports that the case closed', async () => {
    const g = gated();
    const create = vi.spyOn(URL, 'createObjectURL');
    const s = new CaseSession(entry, g.source, { revokeDelayMs: 0 });
    const pending = s.annotationUrl('whole');
    const outcome = pending.then(() => 'resolved', (e: unknown) => e);
    await g.flush();
    s.dispose();
    g.release(entry.annotation.path);
    expect(await outcome).toBeInstanceOf(SessionClosedError);
    expect(create).not.toHaveBeenCalled();
    expect(s.urls).toHaveLength(0);
  });

  it('a slow earlier MRI request cannot revoke the volume of a newer selection (newest finishes first)', async () => {
    const g = gated();
    const revoked: string[] = [];
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u); });
    const s = new CaseSession(entry, g.source, { revokeDelayMs: 0 });
    const ann = s.annotation(); await g.flush(); g.release(entry.annotation.path); await ann;
    const first = s.selectModality('t1c');   // slow
    const second = s.selectModality('t2f');  // newer
    await g.flush();
    g.release(modPath('t2f')); const b2 = await second;
    expect(revoked).not.toContain(b2.url);
    g.release(modPath('t1c')); const b1 = await first;
    await g.flush();
    // the older request was overtaken: its own volume is freed, the newer one is untouched
    expect(revoked).toContain(b1.url);
    expect(revoked).not.toContain(b2.url);
    s.dispose();
  });

  it('a slow earlier MRI request cannot revoke the volume of a newer selection (oldest finishes first)', async () => {
    const g = gated();
    const revoked: string[] = [];
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u); });
    const s = new CaseSession(entry, g.source, { revokeDelayMs: 0 });
    const ann = s.annotation(); await g.flush(); g.release(entry.annotation.path); await ann;
    const first = s.selectModality('t1c');
    const second = s.selectModality('t2f');
    await g.flush();
    g.release(modPath('t1c')); const b1 = await first;
    await g.flush();
    expect(revoked).toEqual([]);           // nothing is released by the overtaken request
    g.release(modPath('t2f')); const b2 = await second;
    await g.flush();
    expect(revoked).toContain(b1.url);
    expect(revoked).not.toContain(b2.url);
    s.dispose();
  });

  it('keeps a replaced blob URL alive for the grace period so a viewer that is still reading it can finish', async () => {
    vi.useFakeTimers();
    try {
      const revoked: string[] = [];
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u); });
      const s = new CaseSession(entry, bundle.source, { revokeDelayMs: 1500 });
      const a = await s.selectModality('t1c');
      await s.selectModality('t2f');
      expect(revoked).not.toContain(a.url);
      await vi.advanceTimersByTimeAsync(1600);
      expect(revoked).toContain(a.url);
      s.dispose();
    } finally { vi.useRealTimers(); }
  });

  it('a failed read is reported, not cached: the next request retries and succeeds', async () => {
    const g = gated();
    const s = new CaseSession(entry, g.source, { revokeDelayMs: 0 });
    g.failNext.add(entry.annotation.path);
    const bad = s.annotation().then(() => 'ok', (e: Error) => e.message);
    await g.flush(); g.release(entry.annotation.path);
    expect(await bad).toMatch(/network error/);
    const good = s.annotation();
    await g.flush(); g.release(entry.annotation.path);
    expect((await good).dims).toEqual(entry.shape);
    // same for a prediction: the failure is a rejection (retryable), not a 'rejected' verdict
    const p = entry.models[0].path!;
    g.failNext.add(p);
    const badModel = s.model('syn-a').then(() => 'ok', (e: Error) => e.message);
    await g.flush(); g.release(p);
    expect(await badModel).toMatch(/network error/);
    const goodModel = s.model('syn-a');
    await g.flush(); g.release(p);
    expect((await goodModel).status).toBe('ok');
    s.dispose();
  });

  it('a prediction that was read but is invalid stays rejected with a reason, and is not retried silently', async () => {
    const files = new Map<string, Uint8Array>([[entry.models[1].path!, new Uint8Array([1, 2, 3, 4])]]);
    const { calls, source } = counting(files);
    const s = new CaseSession(entry, source);
    const first = await s.model('syn-b');
    expect(first.status).toBe('rejected');
    expect(first.reason).toBeTruthy();
    await s.model('syn-b');
    expect(calls.filter((c) => c === entry.models[1].path)).toHaveLength(1);
    s.dispose();
  });

  it('an unavailable prediction yields no overlay URL and no score', async () => {
    const e2 = JSON.parse(JSON.stringify(entry)) as typeof entry;
    delete e2.models[1].path;
    const s = new CaseSession(e2, bundle.source);
    await expect(s.predictionUrl('syn-b')).rejects.toThrow(/unavailable/i);
    await expect(s.errorUrl('syn-b')).rejects.toThrow(/unavailable/i);
    const m = await s.model('syn-b');
    expect(m.metrics).toBeUndefined();
    expect(m.coverage).toBeUndefined();
    s.dispose();
  });
});
