/**
 * Parity between a score recorded by the research notebooks and the score recomputed here from the exported masks.
 * A recorded value is only comparable when it refers to the same target, the same mask and the same (native) grid; in
 * every other case the check reports "not comparable" and never "passed", so a coincidence cannot count as evidence.
 */
import type { ModelEntry } from './manifest';
import type { SegmentationMetrics } from './types';

export type Parity =
  | { comparable: false; reason: string }
  | { comparable: true; ok: boolean; dDice: number; dIou: number | null };

const DEFINITION_TARGET: Record<string, RegExp> = { whole: /whole/i, core: /core/i, enhancing: /enhanc/i, edema: /edema/i };

export function savedMetricParity(entry: ModelEntry, recomputed: SegmentationMetrics, tol = 1e-6): Parity {
  const saved = entry.savedMetric;
  if (!saved) return { comparable: false, reason: 'no recorded score for this case and model' };
  if (!entry.path) return { comparable: false, reason: 'no exported mask' };
  if (entry.scoreGrid !== 'native') return { comparable: false, reason: `recorded on the ${entry.scoreGrid} grid, not the exported native grid` };
  const targetRe = DEFINITION_TARGET[entry.target];
  if (!targetRe?.test(entry.metricDefinition)) return { comparable: false, reason: `the metric definition ("${entry.metricDefinition}") does not name the ${entry.target} target the mask is scored against` };
  const dDice = Math.abs(recomputed.dice - saved.dice);
  const dIou = saved.iou === undefined ? null : Math.abs(recomputed.iou - saved.iou);
  return { comparable: true, ok: dDice <= tol && (dIou === null || dIou <= tol), dDice, dIou };
}
