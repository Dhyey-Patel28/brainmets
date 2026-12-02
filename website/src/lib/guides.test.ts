import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_GUIDE, DISPLAY, GUIDES, guideParams, navKey, resolveStart, sliceNumber } from './guides';
import { edgeVoxels } from './metrics';
import { validateManifest, type CaseManifest } from './manifest';
import { CaseSession } from './session';

const P = (s: string) => new URLSearchParams(s);

describe('guided entry points', () => {
  it('open exactly the three requested views', () => {
    const [compare, perspectives, missed] = GUIDES;
    expect([compare.caseId, compare.mri, compare.model, sliceNumber(compare.at), compare.at]).toEqual(['DEMO-02', 't1c', 'proposed', 41, [104, 76, 40]]);
    // only the small-region guide zooms locally; the others keep the whole brain in view
    expect([compare.zoom, perspectives.zoom, missed.zoom]).toEqual([undefined, undefined, 3]);
    expect([perspectives.caseId, perspectives.at]).toEqual(['DEMO-02', [104, 76, 40]]); // same anatomical location
    expect([missed.caseId, missed.mri, missed.err, sliceNumber(missed.at)]).toEqual(['DEMO-03', 't1c', true, 23]);
    expect(DEFAULT_GUIDE).toBe(compare);
  });
  it('are plain deep links: patient, model, sequence, voxel, zoom, error map, guide', () => {
    const p = guideParams(GUIDES[2], P('view=render&x=1'));
    expect(Object.fromEntries(p)).toMatchObject({ case: 'DEMO-03', model: 'proposed', mri: 't1c', at: '160,80,22', zoom: '3', err: '1', guide: 'missed', x: '1' });
    expect(p.has('view')).toBe(false); // a guide always opens an axial slice
    expect(guideParams(GUIDES[0], P('err=1&zoom=3')).has('err')).toBe(false);
    expect(guideParams(GUIDES[0], P('zoom=3')).has('zoom')).toBe(false); // a guide without zoom clears an old one
  });
});

describe('where the viewer starts', () => {
  const regions = [{ voxel: [10, 20, 30] as [number, number, number] }, { voxel: [1, 2, 3] as [number, number, number] }];
  it('an explicit position and zoom in the address win', () => {
    expect(resolveStart(P('case=DEMO-05&at=7,8,9&zoom=2'), 'DEMO-05', regions)).toEqual({ start: [7, 8, 9], zoom: 2 });
    expect(resolveStart(P('case=DEMO-05&at=7,8,9'), 'DEMO-05', regions)).toEqual({ start: [7, 8, 9], zoom: null });
  });
  it('the default patient opens at slice 41, voxel [104, 76, 40], framing the whole brain (no fixed zoom)', () => {
    expect(resolveStart(P(''), 'DEMO-02', regions)).toEqual({ start: [104, 76, 40], zoom: null });
    expect(DISPLAY.focusZoom).toBeGreaterThan(1);
  });
  it('any other patient opens on the middle of ITS OWN largest region, never on coordinates from another patient', () => {
    expect(resolveStart(P('case=DEMO-05'), 'DEMO-05', regions).start).toEqual([10, 20, 30]);
    expect(resolveStart(P('case=DEMO-05'), 'DEMO-05', []).start).toBeNull(); // regions not loaded yet: wait, do not guess
  });
  it('rejects malformed positions and out-of-range zooms', () => {
    expect(resolveStart(P('at=1,2'), 'DEMO-05', regions).start).toEqual([10, 20, 30]);
    expect(resolveStart(P('at=a,b,c'), 'DEMO-05', regions).start).toEqual([10, 20, 30]);
    expect(resolveStart(P('at=1,2,3&zoom=40'), 'DEMO-05', regions).zoom).toBeNull();
    expect(resolveStart(P('at=1,2,3&zoom=1'), 'DEMO-05', regions).zoom).toBeNull();
  });
});

describe('navigation key (same-patient guides and stale coordinates)', () => {
  it('changes for another patient, another address position, another zoom, and a repeated guide click', () => {
    const base = navKey(P('case=DEMO-02&at=104,76,40&zoom=1.3'), 'DEMO-02', 0);
    expect(navKey(P('case=DEMO-03&at=104,76,40&zoom=1.3'), 'DEMO-03', 0)).not.toBe(base);
    expect(navKey(P('case=DEMO-02&at=160,80,22&zoom=1.3'), 'DEMO-02', 0)).not.toBe(base);
    expect(navKey(P('case=DEMO-02&at=104,76,40&zoom=3'), 'DEMO-02', 0)).not.toBe(base);
    expect(navKey(P('case=DEMO-02&at=104,76,40&zoom=1.3'), 'DEMO-02', 1)).not.toBe(base);
  });
  it('does not change for the sequence, model, view or error map, so those never move the view', () => {
    const a = navKey(P('case=DEMO-02&at=104,76,40&zoom=1.3&mri=t1c&model=proposed'), 'DEMO-02', 0);
    expect(navKey(P('case=DEMO-02&at=104,76,40&zoom=1.3&mri=t2f&model=scratch&err=1&view=coronal'), 'DEMO-02', 0)).toBe(a);
  });
  it('returning to a patient is a new request (A, B, A are three different keys in a row)', () => {
    const keys = ['DEMO-02', 'DEMO-03', 'DEMO-02'].map((c) => navKey(P(`case=${c}`), c, 0));
    expect(keys[0]).not.toBe(keys[1]); expect(keys[1]).not.toBe(keys[2]);
  });
});

describe('contour masks', () => {
  it('keep only the skin of a solid block, with its label, and leave a single voxel alone', () => {
    const dims: [number, number, number] = [5, 5, 5];
    const a = new Uint8Array(125);
    for (let z = 1; z <= 3; z++) for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) a[x + 5 * (y + 5 * z)] = 2;
    const e = edgeVoxels(a, dims);
    expect(e.reduce((s, v) => s + (v ? 1 : 0), 0)).toBe(26); // 27 voxels minus the single interior one
    expect(e[2 + 5 * (2 + 5 * 2)]).toBe(0);
    expect(e[1 + 5 * (1 + 5 * 1)]).toBe(2);
    const one = new Uint8Array(125); one[62] = 1;
    expect(edgeVoxels(one, dims)[62]).toBe(1);
  });
  it('treat the border between two labels as an edge for both', () => {
    const e = edgeVoxels(Uint8Array.from([1, 1, 2, 2]), [4, 1, 1]);
    expect(Array.from(e)).toEqual([1, 1, 2, 2]);
  });
});

/** Against the real export (skipped when it is not present): the guide positions are what they claim to be. */
const root = new URL('../../demo-data/', import.meta.url);
const have = existsSync(new URL('manifest.json', root));
const manifest: CaseManifest | null = have ? (validateManifest(JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))).manifest ?? null) : null;
describe.skipIf(!have)('guide positions in the real export', () => {
  const session = (id: string) => new CaseSession(manifest!.cases.find((c) => c.id === id)!, async (p) => new Uint8Array(readFileSync(new URL(p, root))), { revokeDelayMs: 0 });
  const at = (a: { dims: [number, number, number] }, v: [number, number, number]) => v[0] + a.dims[0] * (v[1] + a.dims[1] * v[2]);

  it('Compare models: [104, 76, 40] lies inside the annotation of DEMO-02, and the Dice values quoted are the real ones', async () => {
    const g = GUIDES[0];
    const s = session(g.caseId);
    try {
      const a = await s.annotation();
      expect(a.targets.whole[at(a, g.at)]).toBe(1);
      expect(sliceNumber(g.at)).toBe(41);
      const scratch = await s.model('scratch'), proposed = await s.model('proposed');
      expect(scratch.metrics!.dice.toFixed(3)).toBe('0.034');
      expect(proposed.metrics!.dice.toFixed(3)).toBe('0.750');
      expect(g.story).toContain('0.034'); expect(g.story).toContain('0.750');
    } finally { s.dispose(); }
  });
  it('Missed small regions: the voxel is inside the 63-voxel region of DEMO-03, on slice 23, and the multitask model misses it', async () => {
    const g = GUIDES[2];
    const s = session(g.caseId);
    try {
      const a = await s.annotation();
      expect(a.targets.whole[at(a, g.at)]).toBe(1);
      const lesions = await s.lesions('whole');
      const here = lesions.find((l) => l.voxel[0] === g.at[0] && l.voxel[1] === g.at[1] && l.voxel[2] === g.at[2]);
      expect(here, 'the guide voxel is the in-region representative of a region').toBeTruthy();
      expect(here!.size).toBe(63);
      expect(here!.small).toBe(true);
      const m = await s.model('proposed');
      expect(m.coverage!.regions[here!.label - 1].covered).toBe(false);
      expect(sliceNumber(g.at)).toBe(23);
    } finally { s.dispose(); }
  });
  it('every one of the eight cases is in the manifest, including those whose predictions failed (Dice 0)', () => {
    expect(manifest!.cases).toHaveLength(8);
    expect(GUIDES.every((g) => manifest!.cases.some((c) => c.id === g.caseId))).toBe(true);
  });
});
