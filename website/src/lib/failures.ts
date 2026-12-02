/** Derive failure-gallery entries from the saved patient-level test metrics (anonymised labels). */
import { research, type PatientRow } from './researchFull';

export interface FailureCase {
  key: string;
  patient: string;
  title: string;
  why: string;
  row: PatientRow;
  /** proposed-model row compared against the best baseline for the same patient */
  baselineBestDice: number;
}

const proposed = () => research.patients.filter((p) => p.model === 'proposed');

export function highDiceMissedSmall(): FailureCase[] {
  return proposed()
    .filter((p) => p.dice >= 0.7 && p.smallRegions > 0 && p.smallCovered < p.smallRegions)
    .sort((a, b) => (b.smallRegions - b.smallCovered) - (a.smallRegions - a.smallCovered))
    .map((p) => build(p, 'high-dice-missed-small', 'High Dice, small regions missed',
      `Patient Dice ${p.dice.toFixed(3)} looks good, yet ${p.smallRegions - p.smallCovered} of ${p.smallRegions} small annotated regions (<100 voxels) are below the 5% overlap criterion. Large lesions dominate the voxel counts.`));
}

export function lowDice(limit = 5): FailureCase[] {
  return [...proposed()].sort((a, b) => a.dice - b.dice).slice(0, limit)
    .map((p) => build(p, 'low-dice', 'Lowest Dice for the proposed model',
      `Dice ${p.dice.toFixed(3)} with ${p.truthVoxels.toLocaleString('en-US')} annotated voxels; ${p.fn.toLocaleString('en-US')} false-negative and ${p.fp.toLocaleString('en-US')} false-positive voxels.`));
}

export function falsePositiveHeavy(limit = 3): FailureCase[] {
  return [...proposed()].filter((p) => p.predVoxels > 0).sort((a, b) => b.fp / b.predVoxels - a.fp / a.predVoxels).slice(0, limit)
    .map((p) => build(p, 'fp-heavy', 'Prediction dominated by false positives',
      `${((100 * p.fp) / p.predVoxels).toFixed(0)}% of predicted voxels (${p.fp.toLocaleString('en-US')} of ${p.predVoxels.toLocaleString('en-US')}) lie outside the annotation.`));
}

export function baselineBeatsProposed(): FailureCase[] {
  return proposed().map((p) => {
    const best = Math.max(...research.patients.filter((q) => q.patient === p.patient && q.model !== 'proposed').map((q) => q.dice));
    return { p, best };
  }).filter((x) => x.best > x.p.dice).sort((a, b) => (b.best - b.p.dice) - (a.best - a.p.dice))
    .map(({ p, best }) => build(p, 'baseline-better', 'A simpler model did better',
      `Best baseline Dice ${best.toFixed(3)} exceeds the proposed model's ${p.dice.toFixed(3)} (difference ${(best - p.dice).toFixed(3)}). The proposed model is not uniformly better.`));
}

function build(p: PatientRow, key: string, title: string, why: string): FailureCase {
  const best = Math.max(...research.patients.filter((q) => q.patient === p.patient && q.model !== 'proposed').map((q) => q.dice));
  return { key: `${key}-${p.patient}`, patient: p.patient, title, why, row: p, baselineBestDice: best };
}

export const allFailureCases = () => ({
  highDiceMissedSmall: highDiceMissedSmall(),
  lowDice: lowDice(),
  falsePositiveHeavy: falsePositiveHeavy(),
  baselineBeatsProposed: baselineBeatsProposed(),
});
