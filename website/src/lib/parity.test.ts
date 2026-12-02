import { describe, expect, it } from 'vitest';
import { savedMetricParity } from './parity';
import type { ModelEntry } from './manifest';
import type { SegmentationMetrics } from './types';

const m = (dice: number, iou: number): SegmentationMetrics => ({ dice, iou, tp: 0, fp: 0, fn: 0, predVoxels: 0, truthVoxels: 0 } as unknown as SegmentationMetrics);
const entry = (over: Partial<ModelEntry> = {}): ModelEntry => ({
  id: 'x', name: 'X', notebook: '', target: 'whole', path: 'p.nii', scoreGrid: 'native',
  metricDefinition: 'Binary whole-tumour Dice/IoU on the exported native volume', savedMetric: { dice: 0.5, iou: 0.3333333, source: 's' }, ...over,
});

describe('recorded score versus score recomputed from the exported mask', () => {
  it('passes when the same target, mask and grid give the recorded Dice and IoU', () => {
    const r = savedMetricParity(entry(), m(0.5, 0.3333333));
    expect(r).toMatchObject({ comparable: true, ok: true });
  });
  it('fails (not merely "different") when the numbers disagree', () => {
    const r = savedMetricParity(entry(), m(0.52, 0.3333333));
    expect(r).toMatchObject({ comparable: true, ok: false });
    expect(savedMetricParity(entry(), m(0.5, 0.35))).toMatchObject({ comparable: true, ok: false });
  });
  it('is not comparable without a recorded score, without a mask, on another grid, or for another target', () => {
    expect(savedMetricParity(entry({ savedMetric: undefined }), m(0.5, 0.33))).toMatchObject({ comparable: false });
    expect(savedMetricParity(entry({ path: undefined }), m(0.5, 0.33))).toMatchObject({ comparable: false });
    expect(savedMetricParity(entry({ scoreGrid: 'resized-160' }), m(0.5, 0.33))).toMatchObject({ comparable: false, reason: expect.stringMatching(/resized-160/) });
    // recorded against the core while the mask is scored as whole tumor
    expect(savedMetricParity(entry({ metricDefinition: 'Binary core-tumour Dice/IoU on the exported native volume' }), m(0.5, 0.33))).toMatchObject({ comparable: false });
  });
  it('checks a core-target model against a core definition', () => {
    const e = entry({ target: 'core', metricDefinition: 'Binary core-tumour Dice/IoU on the exported native volume' });
    expect(savedMetricParity(e, m(0.5, 0.3333333))).toMatchObject({ comparable: true, ok: true });
  });
});
