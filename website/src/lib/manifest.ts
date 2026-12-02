/**
 * Case manifest contract (see docs/DATA_SCHEMA.md and schema/case-manifest.schema.json).
 * The same shape is used for synthetic fixtures and for the real JupyterHub export.
 */
export const MANIFEST_SCHEMA_VERSION = 1;

export type ModalityKey = 't1n' | 't1c' | 't2w' | 't2f';
export type Partition = 'train' | 'val' | 'test' | 'synthetic';
export type Origin = 'research' | 'synthetic';
export type TargetKind = 'whole' | 'core' | 'enhancing' | 'edema';
export type ScoreGrid = 'native' | 'resized-160' | 'resized-240';

export interface ModalityEntry { key: ModalityKey; label: string; path: string }
export interface AnnotationEntry { path: string; labelMap: Record<string, string>; wholeTumor: 'nonzero' }
export interface SavedMetric { dice: number; iou?: number; source: string }
export interface ModelEntry {
  id: string;
  name: string;
  notebook: string;
  target: TargetKind;
  /** Binary prediction mask (0/1) on the same grid as the images. Absent => unavailable, never scored as 0. */
  path?: string;
  scoreGrid: ScoreGrid;
  metricDefinition: string;
  threshold?: number;
  recipe?: string;
  /** Metric row saved by the research notebooks for this exact case/model (optional). */
  savedMetric?: SavedMetric;
  /** Free text, e.g. "synthetic stand-in; not an output of any trained model" */
  note?: string;
}
export interface CaseEntry {
  id: string;
  partition: Partition;
  origin: Origin;
  description: string;
  modalities: ModalityEntry[];
  annotation: AnnotationEntry;
  models: ModelEntry[];
  /** Suggested crosshair in world mm coordinates (preferred) */
  suggestedWorldCoordinate?: [number, number, number];
  /** Shape and affine recorded at export time; re-validated against headers at load. */
  shape?: [number, number, number];
  affine?: number[];
  tags?: string[];
}
export interface CaseManifest {
  schemaVersion: number;
  generatedUtc: string;
  basePath?: string;
  cases: CaseEntry[];
}

const MODALITIES: ModalityKey[] = ['t1n', 't1c', 't2w', 't2f'];
const PARTITIONS: Partition[] = ['train', 'val', 'test', 'synthetic'];
const TARGETS: TargetKind[] = ['whole', 'core', 'enhancing', 'edema'];
const GRIDS: ScoreGrid[] = ['native', 'resized-160', 'resized-240'];

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
/** Relative, forward-slash, no traversal, no scheme: keeps everything local to the data folder. */
export function isSafeRelativePath(p: unknown): p is string {
  return isStr(p) && !/^([a-z]+:|\/|\\)/i.test(p) && !p.split(/[\\/]/).includes('..') && /\.nii(\.gz)?$/i.test(p);
}

export function validateManifest(input: unknown): { ok: boolean; errors: string[]; manifest?: CaseManifest } {
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);
  if (!isObj(input)) return { ok: false, errors: ['Manifest must be a JSON object'] };
  if (input.schemaVersion !== MANIFEST_SCHEMA_VERSION) err(`schemaVersion must be ${MANIFEST_SCHEMA_VERSION}`);
  if (!isStr(input.generatedUtc)) err('generatedUtc missing');
  if (!Array.isArray(input.cases) || input.cases.length === 0) err('cases must be a non-empty array');
  const seen = new Set<string>();
  (Array.isArray(input.cases) ? input.cases : []).forEach((c: unknown, i: number) => {
    const at = `cases[${i}]`;
    if (!isObj(c)) return err(`${at} must be an object`);
    if (!isStr(c.id)) err(`${at}.id missing`);
    else {
      if (seen.has(c.id)) err(`${at}.id "${c.id}" duplicated`);
      seen.add(c.id);
      if (/BraTS|MET-\d{3,}|\d{5}-\d{3}/i.test(c.id)) err(`${at}.id "${c.id}" looks like an original patient identifier; use an anonymous demo ID`);
    }
    if (!PARTITIONS.includes(c.partition as Partition)) err(`${at}.partition must be one of ${PARTITIONS.join('|')}`);
    if (c.origin !== 'research' && c.origin !== 'synthetic') err(`${at}.origin must be research|synthetic`);
    if ((c.origin === 'synthetic') !== (c.partition === 'synthetic')) err(`${at}: origin "synthetic" and partition "synthetic" must go together (do not mix research and fixtures)`);
    if (!isStr(c.description)) err(`${at}.description missing`);
    if (!Array.isArray(c.modalities) || c.modalities.length === 0) err(`${at}.modalities must be non-empty`);
    else c.modalities.forEach((m: unknown, j: number) => {
      if (!isObj(m) || !MODALITIES.includes(m.key as ModalityKey) || !isStr(m.label) || !isSafeRelativePath(m.path)) err(`${at}.modalities[${j}] invalid (key, label, safe relative .nii/.nii.gz path)`);
    });
    if (!isObj(c.annotation) || !isSafeRelativePath(c.annotation.path) || !isObj(c.annotation.labelMap) || c.annotation.wholeTumor !== 'nonzero') err(`${at}.annotation invalid (path, labelMap, wholeTumor:"nonzero")`);
    if (!Array.isArray(c.models)) err(`${at}.models must be an array (may be empty)`);
    else {
      const mseen = new Set<string>();
      c.models.forEach((m: unknown, j: number) => {
        const mat = `${at}.models[${j}]`;
        if (!isObj(m)) return err(`${mat} must be an object`);
        if (!isStr(m.id) || mseen.has(m.id)) err(`${mat}.id missing or duplicated`);
        else mseen.add(m.id);
        if (!isStr(m.name) || !isStr(m.notebook)) err(`${mat} needs name and notebook`);
        if (!TARGETS.includes(m.target as TargetKind)) err(`${mat}.target must be ${TARGETS.join('|')}`);
        if (m.path !== undefined && !isSafeRelativePath(m.path)) err(`${mat}.path must be a safe relative .nii/.nii.gz path`);
        if (!GRIDS.includes(m.scoreGrid as ScoreGrid)) err(`${mat}.scoreGrid must be ${GRIDS.join('|')}`);
        if (!isStr(m.metricDefinition)) err(`${mat}.metricDefinition missing`);
        if (m.threshold !== undefined && !isNum(m.threshold)) err(`${mat}.threshold must be a number`);
        if (m.savedMetric !== undefined) {
          const s = m.savedMetric;
          if (!isObj(s) || !isNum(s.dice) || s.dice < 0 || s.dice > 1 || !isStr(s.source) || (s.iou !== undefined && (!isNum(s.iou) || s.iou < 0 || s.iou > 1))) err(`${mat}.savedMetric invalid (dice in [0,1], source)`);
        }
        if (c.origin === 'synthetic' && !isStr(m.note)) err(`${mat}: synthetic models need a note stating they are not trained-model outputs`);
      });
    }
    if (c.shape !== undefined && !(Array.isArray(c.shape) && c.shape.length === 3 && c.shape.every((n) => Number.isInteger(n) && n > 0))) err(`${at}.shape must be [nx,ny,nz]`);
    if (c.affine !== undefined && !(Array.isArray(c.affine) && c.affine.length === 16 && c.affine.every(isNum))) err(`${at}.affine must be 16 numbers (row-major 4x4)`);
    if (c.suggestedWorldCoordinate !== undefined && !(Array.isArray(c.suggestedWorldCoordinate) && c.suggestedWorldCoordinate.length === 3 && c.suggestedWorldCoordinate.every(isNum))) err(`${at}.suggestedWorldCoordinate must be 3 numbers`);
  });
  return errors.length ? { ok: false, errors } : { ok: true, errors, manifest: input as unknown as CaseManifest };
}

export function affineFromFlat(a: number[]): number[][] {
  return [a.slice(0, 4), a.slice(4, 8), a.slice(8, 12), a.slice(12, 16)];
}
