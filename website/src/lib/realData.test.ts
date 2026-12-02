import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadCase, revokeCase, type LoadedCase } from './caseLoader';
import { validateManifest, type CaseManifest } from './manifest';
import { savedMetricParity } from './parity';

/**
 * Runs against the published demonstration data (demo-data/). Verifies geometry, labels, binary masks and
 * metrics of every exported case. Output contains anonymous demo IDs only. Never touches the network.
 */
const root = new URL('../../demo-data/', import.meta.url);
const have = existsSync(new URL('manifest.json', root));
const manifest: CaseManifest | null = have ? (() => { const r = validateManifest(JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))); return r.ok ? r.manifest! : null; })() : null;

describe.skipIf(!have)('local real export', () => {
  it('manifest is valid and matches the documented counts', () => {
    expect(manifest).not.toBeNull();
    const cases = manifest!.cases;
    expect(cases).toHaveLength(8);
    expect(cases.reduce((s, c) => s + c.modalities.length, 0)).toBe(32);
    expect(cases.reduce((s, c) => s + c.models.filter((m) => m.path).length, 0)).toBe(36);
    expect(cases.filter((c) => c.partition === 'val')).toHaveLength(6);
    expect(cases.filter((c) => c.partition === 'train')).toHaveLength(2);
  });

  const rows: string[] = [];
  let parityChecked = 0;
  for (const id of ['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-05', 'DEMO-06', 'DEMO-07', 'DEMO-08']) {
    it(`loads ${id}: geometry aligned, labels valid, metrics finite`, async () => {
      const entry = manifest!.cases.find((c) => c.id === id)!;
      let lc: LoadedCase | null = null;
      try {
        lc = await loadCase(entry, async (p) => new Uint8Array(readFileSync(new URL(p, root))));
        expect(lc.issues).toEqual([]);
        expect(lc.dims).toEqual(entry.shape);
        const whole = lc.labelCounts[1] + lc.labelCounts[2] + lc.labelCounts[3];
        expect(whole).toBeGreaterThan(0);
        for (const m of lc.models) {
          if (!m.entry.path) { expect(m.status).toBe('unavailable'); continue; }
          expect(m.status, `${id}/${m.entry.id}: ${m.reason}`).toBe('ok');
          expect(Number.isFinite(m.metrics!.dice)).toBe(true);
          // a recorded score for the same target, mask and grid must be reproduced by the exported mask
          if (m.entry.savedMetric) {
            const par = savedMetricParity(m.entry, m.metrics!);
            expect(par.comparable, `${id}/${m.entry.id}: ${par.comparable ? '' : par.reason}`).toBe(true);
            if (par.comparable) {
              expect(par.ok, `${id}/${m.entry.id}: Dice differs by ${par.dDice}`).toBe(true);
              parityChecked++;
            }
            rows.push(`${id}/${m.entry.id} (${m.entry.target}) recomputed ${m.metrics!.dice.toFixed(6)} saved ${m.entry.savedMetric.dice.toFixed(6)}`);
          }
          rows.push(`${id} ${m.entry.id.padEnd(11)} ${m.entry.target.padEnd(5)} dice ${m.metrics!.dice.toFixed(3)} iou ${m.metrics!.iou.toFixed(3)} regions ${m.coverage!.nCovered}/${m.coverage!.nRegions} small ${m.coverage!.nSmallCovered}/${m.coverage!.nSmall}`);
        }
        rows.push(`${id} annotation voxels 1/2/3: ${lc.labelCounts[1]}/${lc.labelCounts[2]}/${lc.labelCounts[3]} affine diag ${[0, 1, 2].map((i) => lc!.affine[i][i]).join(',')}`);
      } finally { revokeCase(lc); }
    });
  }
  it('all nine recorded scores are preserved and all six published overlays with scores reproduce them', () => {
    const withRecorded = manifest!.cases.reduce((n, c) => n + c.models.filter((x) => x.path && x.savedMetric).length, 0);
    expect(manifest!.cases.flatMap((c) => c.models).filter((m) => m.savedMetric)).toHaveLength(9);
    expect(withRecorded).toBe(6);
    expect(parityChecked).toBe(withRecorded);
  });
  it('prints summary', async () => {
    const { writeFileSync } = await import('node:fs');
    if (process.env.REAL_SUMMARY_FILE) writeFileSync(process.env.REAL_SUMMARY_FILE, rows.join('\n'));
  });
});
