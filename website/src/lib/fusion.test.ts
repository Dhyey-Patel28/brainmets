import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FUSION, fuse } from '../components/AboutVisuals';
import { ARCHITECTURE_TEXT } from '../components/AboutVisuals';

/**
 * The fusion rule drawn on the About page, checked three ways: against an independent restatement of the formula,
 * against its algebraic properties, and (when the research repository is next to the site) against the text of the
 * notebook that defines it.
 */
describe('probability fusion of the proposed model', () => {
  const ref = (w: number, c: number, e: number) => (1 - 0.25) * w + 0.25 * (1 - (1 - c) * (1 - e));
  it('equals 0.75 × whole + 0.25 × [1 − (1 − core)(1 − edema)]', () => {
    for (const [w, c, e] of [[0.46, 0.62, 0.35], [0, 0, 0], [1, 1, 1], [0.2, 0.9, 0.1], [0.9, 0, 0], [0.5, 0.5, 0.5]]) {
      expect(fuse(w, c, e).fused).toBeCloseTo(ref(w, c, e), 12);
    }
  });
  it('is a probability, and the union of the two auxiliary outputs is never below either of them', () => {
    for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) for (let k = 0; k <= 10; k++) {
      const { union, fused } = fuse(i / 10, j / 10, k / 10);
      expect(fused).toBeGreaterThanOrEqual(0); expect(fused).toBeLessThanOrEqual(1);
      expect(union).toBeGreaterThanOrEqual(Math.max(j, k) / 10 - 1e-12);
    }
  });
  it('uses blend 0.25 and threshold 0.5 (the locked settings) and the sentence on the page says so', () => {
    expect(FUSION).toEqual({ blend: 0.25, threshold: 0.5 });
    expect(ARCHITECTURE_TEXT.join(' ')).toMatch(/0\.75 and 0\.25/);
    expect(ARCHITECTURE_TEXT.join(' ')).toMatch(/0\.5/);
  });

  const nb = new URL('../../../20_resnet50_t1c_flair_multitask_core_edema.ipynb', import.meta.url);
  const nb24 = new URL('../../../24_final_heldout_test_and_qualitative_analysis.ipynb', import.meta.url);
  const have = existsSync(nb) && existsSync(nb24);
  it.skipIf(!have)('matches the code of Notebook 20 and Notebook 24', () => {
    const src = (u: URL) => (JSON.parse(readFileSync(u, 'utf8')).cells as { cell_type: string; source: string[] }[]).filter((c) => c.cell_type === 'code').map((c) => c.source.join('')).join('\n');
    const n20 = src(nb), n24 = src(nb24);
    expect(n20).toContain('AUX_BLEND = 0.25');
    expect(n20).toContain('union_aux = 1 - (1 - p[:, 1:2]) * (1 - p[:, 2:3])');
    expect(n20).toContain('((1 - blend) * p[:, 0:1] + blend * union_aux).clamp(0, 1)');
    expect(n20).toContain('SELECT_THRESHOLD = 0.50');
    expect(n20).toContain("MODALITIES = ('t2f', 't1c', 't2w')");
    expect(n20).toContain('return torch.cat([self.out(y), self.core_head(y), self.edema_head(y)], dim=1)');
    expect(n20).toContain('whole + 0.75 * core + 0.35 * edema');
    // channel 1 is core and channel 2 is edema in the logits
    expect(n20).toContain('p[:, 1:2]'); expect(n20).toContain('p[:, 2:3]');
    // locked inference uses the same blend and threshold
    expect(n24).toContain('AUX_BLEND = 0.25');
    expect(n24).toContain('THRESHOLD = 0.50');
    expect(n24).toContain('auxiliary = 1 - (1 - p[:, 1:2]) * (1 - p[:, 2:3])');
    expect(n24).toContain('whole = ((1 - AUX_BLEND) * p[:, 0:1] + AUX_BLEND * auxiliary).clamp(0, 1)');
  });
});
