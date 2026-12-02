/**
 * Patient-level research tables (pseudonymous), built locally from ../data by scripts/build-research-data.mjs.
 * Used by automated tests and the development-only pages. It is NOT part of the distributable build: the product
 * imports lib/research.ts (aggregate-only), and the generated JSON is git-ignored.
 */
import type { ExploratoryRow, HyperRow, ModelId, ModelInfo, OfficialRow, PairedRow, SizeGroup } from './research';
export { MODEL_COLORS, fmt, int, pct } from './research';
export type { ModelId } from './research';

const files = import.meta.glob('../data/research.generated.json', { eager: true }) as Record<string, { default: unknown }>;
const raw = files['../data/research.generated.json']?.default;
/** false on a clean checkout without ../data: the patient-level tests then skip. */
export const hasFullResearch = raw !== undefined;

export interface FullModelInfo extends ModelInfo { notebook: string }
export interface PatientRow {
  patient: string; model: ModelId; dice: number; iou: number; predVoxels: number; truthVoxels: number; tp: number; fp: number; fn: number;
  regions: number; regionsAnyOverlap: number; regionsCovered: number; smallRegions: number; smallCovered: number;
}
export interface HistoricalRow { model: ModelId; name: string; testDice: number; testIou: number; validationDice: number; validationIou: number | null; validationGrid: string; validationIouSource: string | null }
export interface FullHyperRow extends HyperRow { source: string }
export interface FullExploratoryRow extends ExploratoryRow { looDelta?: number }
export interface HardCase { patient: string; fixedDice: number; bestDice: number; truthVoxels: number; predVoxelsFixed: number; components: { volume: number; meanBaseP: number; maxBaseP: number; meanZoomP: number; maxZoomP: number; baseOverlapVoxels: number }[] }
export interface Check { id: string; label: string; source: string; claim: number | null; artifact: number; recomputed: number | null; status: 'pass' | 'flag'; note: string }
export interface Discrepancy { id: string; severity: string; title: string; detail: string; values?: { source: string; value: number }[] }

export interface Research {
  split: { train: number; validation: number; test: number };
  models: FullModelInfo[];
  lock: { status: string; createdUtc: string; epoch: number; auxBlend: number; threshold: number; validationDiceBeforeTest: number; comparisonMetric: string; regionMetricNote: string; originalBaselineValidationProtocol: string; testDataTuningPerformed: boolean };
  official: OfficialRow[];
  patients: PatientRow[];
  sizeGroups: SizeGroup[];
  paired: PairedRow[];
  historical: HistoricalRow[];
  hyperparameters: FullHyperRow[];
  exploratory: FullExploratoryRow[];
  nb29Hard: HardCase[];
  nb29Delta: { patient: string; fixed: number; filtered15: number; truthVoxels: number }[];
  nb29Settings: { method: string; dice: number; iou: number; zero: number; fp: number; fn: number }[];
  keyNotebooks: { path: string; codeCells: number; executedCells: number }[];
  discrepancies: Discrepancy[];
  unavailable: { item: string; reason: string }[];
  checks: Check[];
  readOnlySourceFiles: Record<string, string>;
  provenance: { bootstrap: { resamples: number; seed: number; source: string } };
}

export const research = (raw ?? {}) as Research;

export const modelInfo = (id: ModelId): FullModelInfo => research.models.find((m) => m.id === id)!;
export const officialRow = (id: ModelId): OfficialRow => research.official.find((o) => o.model === id)!;

export function patientRows(model: ModelId): PatientRow[] {
  return research.patients.filter((p) => p.model === model);
}
