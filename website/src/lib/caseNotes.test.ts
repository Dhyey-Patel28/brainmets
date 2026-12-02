import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CASE_NOTES } from './caseNotes';
import { validateManifest, type CaseManifest } from './manifest';
import { CaseSession } from './session';

/**
 * Every number and claim in the one-line case notes is re-derived from the real exported annotations and predictions.
 * Skipped when the local export is not present. Prints nothing about the patients.
 */
const root = new URL('../../demo-data/', import.meta.url);
const have = existsSync(new URL('manifest.json', root));
const manifest: CaseManifest | null = have ? (validateManifest(JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))).manifest ?? null) : null;

describe.skipIf(!have)('case notes agree with the exported data', () => {
  for (const [id, note] of Object.entries(CASE_NOTES)) {
    it(id, async () => {
      const entry = manifest!.cases.find((c) => c.id === id);
      expect(entry, `${id} is in the manifest`).toBeTruthy();
      const s = new CaseSession(entry!, async (p) => new Uint8Array(readFileSync(new URL(p, root))), { revokeDelayMs: 0 });
      try {
        const a = await s.annotation();
        const lesions = await s.lesions('whole');
        const total = a.counts[1] + a.counts[2] + a.counts[3];
        const an = note.annotation;
        if (an?.regions !== undefined) expect(lesions.length).toBe(an.regions);
        if (an?.smallRegions !== undefined) expect(lesions.filter((l) => l.small).length).toBe(an.smallRegions);
        if (an?.edemaFractionAtLeast !== undefined) expect(a.counts[2] / total).toBeGreaterThanOrEqual(an.edemaFractionAtLeast);
        if (an?.totalVoxels) { expect(total).toBeGreaterThanOrEqual(an.totalVoxels[0]); expect(total).toBeLessThanOrEqual(an.totalVoxels[1]); }
        for (const c of note.claims) {
          const m = await s.model(c.model);
          expect(m.status, `${id}/${c.model}`).toBe('ok');
          const k = m.metrics!, cov = m.coverage!;
          const where = `${id}/${c.model}`;
          if (c.dice) { expect(k.dice, `${where} dice`).toBeGreaterThanOrEqual(c.dice[0]); expect(k.dice, `${where} dice`).toBeLessThanOrEqual(c.dice[1]); }
          if (c.regions) expect([cov.nCovered, cov.nRegions], `${where} regions`).toEqual(c.regions);
          if (c.small) expect([cov.nSmallCovered, cov.nSmall], `${where} small`).toEqual(c.small);
          if (c.noOverlap) expect(k.tp, `${where} overlap`).toBe(0);
          if (c.noPrediction) expect(k.predVoxels, `${where} predicted voxels`).toBe(0);
          if (c.missesMoreThanAdds) expect(k.fn, `${where} fn vs fp`).toBeGreaterThan(k.fp);
          if (c.extraVoxelsAtLeast !== undefined) expect(k.fp, `${where} extra voxels`).toBeGreaterThanOrEqual(c.extraVoxelsAtLeast);
        }
      } finally { s.dispose(); }
    });
  }
  it('has a note for every exported case', () => {
    for (const c of manifest!.cases) expect(CASE_NOTES[c.id], c.id).toBeTruthy();
  });
});
