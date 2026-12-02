import { describe, expect, it } from 'vitest';
import { research, officialRow } from './research';
import { research as full, officialRow as fullRow, patientRows, hasFullResearch } from './researchFull';
import { allFailureCases } from './failures';
import { meanPatientDice, diceIouFromCounts } from './metrics';

/** Values transcribed independently from BrainMets_Explorer_Data_and_Metrics.md section 2. */
const DOC = {
  scratch: { dice: 0.4389533, iou: 0.3493443, zero: 10, cov: 37, small: 0 },
  frozen: { dice: 0.5177699, iou: 0.4276131, zero: 7, cov: 48, small: 1 },
  finetuned: { dice: 0.5268112, iou: 0.4354506, zero: 6, cov: 51, small: 1 },
  proposed: { dice: 0.6366639, iou: 0.5236600, zero: 0, cov: 84, small: 11 },
} as const;

// ---------------------------------------------------------------------------------------------------------------
// The aggregate-only snapshot is what the distributable site is built from, so these always run (also on a clean
// checkout that has no ../data folder).
// ---------------------------------------------------------------------------------------------------------------
describe('aggregate snapshot: official results match the handoff document', () => {
  for (const [id, d] of Object.entries(DOC)) {
    it(id, () => {
      const o = officialRow(id as keyof typeof DOC);
      expect(o.meanDice).toBeCloseTo(d.dice, 7);
      expect(o.meanIou).toBeCloseTo(d.iou, 7);
      expect(o.zeroDice).toBe(d.zero);
      expect(`${o.regionsCovered}/${o.regions}`).toBe(`${d.cov}/108`);
      expect(`${o.smallCovered}/${o.smallRegions}`).toBe(`${d.small}/24`);
    });
  }
  it('11/24 small regions and 84/108 regions for the proposed model; 13 small regions missed', () => {
    const p = officialRow('proposed');
    expect([p.smallCovered, p.smallRegions, p.regionsCovered, p.regions]).toEqual([11, 24, 84, 108]);
    expect(p.smallRegions - p.smallCovered).toBe(13);
  });
  it('shown four-decimal values and the ~45% relative gain follow from the saved means', () => {
    const [s, f, t, p] = (['scratch', 'frozen', 'finetuned', 'proposed'] as const).map(officialRow);
    expect([s, f, t, p].map((r) => r.meanDice.toFixed(4))).toEqual(['0.4390', '0.5178', '0.5268', '0.6367']);
    expect([s, f, t, p].map((r) => r.meanIou.toFixed(4))).toEqual(['0.3493', '0.4276', '0.4355', '0.5237']);
    expect(Math.round((p.meanDice / s.meanDice - 1) * 100)).toBe(45); // relative improvement
    expect((p.meanDice - s.meanDice) * 100).toBeCloseTo(19.77, 2); // percentage points, a different quantity
  });
  it('original split is 140/30/30', () => {
    expect(research.split).toEqual({ train: 140, validation: 30, test: 30 });
  });
  it('locked setting: epoch 6, blend 0.25, threshold 0.5, validation 0.6063922', () => {
    expect(research.lock.epoch).toBe(6);
    expect(research.lock.auxBlend).toBe(0.25);
    expect(research.lock.threshold).toBe(0.5);
    expect(research.lock.validationDiceBeforeTest).toBeCloseTo(0.6063922, 7);
    expect(research.lock.testDataTuningPerformed).toBe(false);
  });
  it('bootstrap provenance: 5,000 patient-level resamples, seed 2026 (Notebook 25 report manifest)', () => {
    expect(research.provenance.bootstrap).toMatchObject({ resamples: 5000, seed: 2026 });
  });
});

describe('aggregate snapshot: exploratory results stay separate and are labelled as validation-only', () => {
  const by = Object.fromEntries(research.exploratory.map((e) => [e.id, e]));
  it('matches the documented validation scores', () => {
    expect(by.nb29.dice).toBeCloseTo(0.6402107, 7);
    expect(by.nb29.iou!).toBeCloseTo(0.5394399, 7);
    expect(by.nb29.zero).toBe(4);
    expect(by.nb27ref.dice).toBeCloseTo(0.6370916, 7);
    expect(by.nb41.dice).toBeCloseTo(0.6440411, 7);
    expect(by.nb42.dice).toBeCloseTo(0.6442931, 7);
    expect(by.nb42.delta!).toBeCloseTo(0.000252, 6);
  });
  it('NB42 gain over NB41 has a bootstrap interval that spans zero', () => {
    const [lo, hi] = by.nb42.ci!;
    expect(lo).toBeLessThan(0);
    expect(hi).toBeGreaterThan(0);
  });
});

describe('aggregate snapshot contains no patient-level data', () => {
  const text = JSON.stringify(research);
  const KEYS = ['schemaVersion', 'kind', 'split', 'models', 'lock', 'official', 'sizeGroups', 'paired', 'hyperparameters', 'exploratory', 'provenance'];
  it('has exactly the whitelisted aggregate sections', () => {
    expect(Object.keys(research).sort()).toEqual([...KEYS].sort());
    expect(research.kind).toBe('aggregate-only');
  });
  it('has no patient rows, pseudonymous patient labels, original identifiers or file hashes', () => {
    expect(text).not.toMatch(/"patient"/);
    expect(text).not.toMatch(/\b[TV]\d{2}\b/);
    expect(text).not.toMatch(/BraTS-MET-\d+/);
    expect(text).not.toMatch(/[0-9a-f]{40,}/i);
    for (const k of ['patients', 'nb29Hard', 'nb29Delta', 'checks', 'readOnlySourceFiles', 'keyNotebooks']) expect(k in research).toBe(false);
  });
  it('size groups are cohort aggregates of more than one patient', () => {
    for (const g of research.sizeGroups) expect(g.nPatients).toBeGreaterThanOrEqual(5);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Patient-level recomputation: needs the locally generated full tables (git-ignored). Skipped without ../data.
// ---------------------------------------------------------------------------------------------------------------
describe.skipIf(!hasFullResearch)('patient-level recomputation (local only)', () => {
  it('recomputing mean Dice from patient rows reproduces the summary', () => {
    for (const m of full.models) {
      expect(meanPatientDice(patientRows(m.id).map((r) => r.dice))).toBeCloseTo(fullRow(m.id).meanDice, 12);
      expect(patientRows(m.id)).toHaveLength(30);
    }
  });
  it('each patient row is internally consistent with its TP/FP/FN counts', () => {
    for (const r of full.patients) {
      const { dice, iou } = diceIouFromCounts({ tp: r.tp, fp: r.fp, fn: r.fn, tn: 0 });
      expect(r.dice).toBeCloseTo(dice, 9);
      expect(r.iou).toBeCloseTo(iou, 9);
      expect(r.tp + r.fp).toBe(r.predVoxels);
      expect(r.tp + r.fn).toBe(r.truthVoxels);
    }
  });
  it('patient identifiers are anonymised in the local data', () => {
    expect(JSON.stringify(full)).not.toMatch(/BraTS-MET-\d+/);
    expect(new Set(full.patients.map((p) => p.patient)).size).toBe(30);
  });
  it('the distributable snapshot equals the local tables for every shared aggregate', () => {
    expect(research.official).toEqual(full.official);
    expect(research.sizeGroups).toEqual(full.sizeGroups);
    expect(research.paired).toEqual(full.paired);
    expect(research.provenance).toEqual(full.provenance);
  });
  it('size groups are recomputed from patient truth volumes', () => {
    const rows = patientRows('proposed');
    const groups: [number, number][] = [[100, 999], [1000, 9999], [10000, Infinity]];
    groups.forEach(([lo, hi], i) => {
      const inGroup = rows.filter((r) => r.truthVoxels >= lo && r.truthVoxels <= hi);
      expect(inGroup).toHaveLength(research.sizeGroups[i].nPatients);
      for (const m of ['scratch', 'frozen', 'finetuned', 'proposed'] as const) {
        const mean = meanPatientDice(patientRows(m).filter((r) => r.truthVoxels >= lo && r.truthVoxels <= hi).map((r) => r.dice));
        expect(mean).toBeCloseTo(research.sizeGroups[i].meanDice[m], 10);
      }
    });
  });
  it('verification table: every check passes except the one known, flagged discrepancy', () => {
    const flagged = full.checks.filter((c) => c.status === 'flag').map((c) => c.label);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatch(/NB29 selected Dice quoted by/);
    expect(full.checks.length).toBeGreaterThan(100);
  });
  it('the unresolved fragments are documented and not shown as metrics', () => {
    const d = full.discrepancies.find((x) => x.id === 'unresolved-fragments')!;
    expect(d.detail).toMatch(/11\/32/);
    const metricText = JSON.stringify([research.official, research.sizeGroups, research.paired, research.exploratory, research.hyperparameters]);
    expect(metricText).not.toMatch(/0\.001024/);
  });
  it('provenance notes: bootstrap seed/resamples and Notebook 20 inputs are recorded as verified', () => {
    const b = full.discrepancies.find((x) => x.id === 'bootstrap-provenance')!;
    expect(b.detail).toMatch(/5000/);
    expect(b.detail).toMatch(/2026/);
    const n = full.discrepancies.find((x) => x.id === 'proposed-notebook-title')!;
    expect(n.detail).toMatch(/t2f, t1c, t2w/);
  });
  it('lists unavailable data explicitly', () => {
    expect(full.unavailable.length).toBeGreaterThanOrEqual(4);
  });
});

describe.skipIf(!hasFullResearch)('failure gallery derivation (local only)', () => {
  const f = hasFullResearch ? allFailureCases() : null;
  it('finds real high-Dice-but-missed-small-region cases', () => {
    expect(f!.highDiceMissedSmall.length).toBeGreaterThan(0);
    for (const c of f!.highDiceMissedSmall) {
      expect(c.row.dice).toBeGreaterThanOrEqual(0.7);
      expect(c.row.smallCovered).toBeLessThan(c.row.smallRegions);
    }
  });
  it('the proposed model is not best for every patient', () => {
    expect(f!.baselineBeatsProposed.length).toBeGreaterThanOrEqual(Math.max(...full.paired.map((p) => p.worse)));
    expect(f!.baselineBeatsProposed.length).toBeGreaterThan(0);
  });
});
