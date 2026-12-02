/**
 * What is interesting about each exported example, in one or two sentences. These are authored from the saved
 * predictions and annotations of the eight exported cases; every number in a note is listed again as a machine-checkable
 * claim and verified against the real export by src/lib/caseNotes.test.ts (skipped when the export is not present),
 * so a note cannot silently drift away from the data.
 */
export interface Claim {
  /** model id from the manifest */
  model: string;
  dice?: [number, number];
  /** [covered, total] annotated regions (26-connected, at least 5% overlapped) */
  regions?: [number, number];
  /** [covered, total] small regions (under 100 voxels) */
  small?: [number, number];
  /** the model overlaps nothing / predicts nothing */
  noOverlap?: boolean;
  noPrediction?: boolean;
  /** more voxels missed than falsely added (an incomplete outline) */
  missesMoreThanAdds?: boolean;
  /** many voxels predicted outside the annotation */
  extraVoxelsAtLeast?: number;
}

export interface CaseNote {
  /** short name for the patient selector (the manifest description is the longer headline) */
  title: string;
  note: string;
  claims: Claim[];
  /** claims about the annotation itself */
  annotation?: { regions?: number; smallRegions?: number; edemaFractionAtLeast?: number; totalVoxels?: [number, number] };
}

export const CASE_NOTES: Record<string, CaseNote> = {
  'DEMO-01': {
    title: 'Strong segmentation',
    note: 'One large annotated region, about 95% of it edema. Every model overlaps it well (Dice 0.90 to 0.92), so a large target is the easy case.',
    annotation: { regions: 1, edemaFractionAtLeast: 0.94 },
    claims: ['scratch', 'frozen', 'finetuned', 'proposed'].map((model) => ({ model, dice: [0.895, 0.925] as [number, number] })),
  },
  'DEMO-02': {
    title: 'Improvement over a baseline',
    note: 'The clearest gain: a large lesion that the scratch U-Net almost misses. Step through the four models to watch the prediction fill in.',
    claims: [{ model: 'scratch', dice: [0.025, 0.035] }, { model: 'proposed', dice: [0.745, 0.755] }],
  },
  'DEMO-03': {
    title: 'Many tiny lesions',
    note: 'Seven small enhancing regions, five of them under 100 voxels. The three baselines find none of them; the multitask model reaches three regions, but only one of the five small ones.',
    annotation: { regions: 7, smallRegions: 5 },
    claims: [
      { model: 'scratch', regions: [0, 7] }, { model: 'frozen', regions: [0, 7] }, { model: 'finetuned', regions: [0, 7] },
      { model: 'proposed', regions: [3, 7], small: [1, 5] },
    ],
  },
  'DEMO-04': {
    title: 'Small tumor burden',
    note: 'A small total tumor volume (about 500 annotated voxels in two regions). Dice rises from 0 for the scratch U-Net to 0.66 for the multitask model, which still misses the second, tiny region.',
    annotation: { regions: 2, totalVoxels: [490, 500] },
    claims: [{ model: 'scratch', dice: [0, 0.001] }, { model: 'proposed', dice: [0.655, 0.665], regions: [1, 2], small: [0, 1] }],
  },
  'DEMO-05': {
    title: 'Incomplete outline',
    note: 'A case where the multitask model is not the best. It scores 0.47, below the two ResNet18 models (0.54 and 0.55), and leaves much of the annotation uncovered. Every model misses the small separate region.',
    annotation: { regions: 2, smallRegions: 1 },
    claims: [
      { model: 'proposed', dice: [0.465, 0.475], missesMoreThanAdds: true, small: [0, 1] },
      { model: 'frozen', dice: [0.54, 0.55], small: [0, 1] }, { model: 'finetuned', dice: [0.545, 0.555], small: [0, 1] }, { model: 'scratch', small: [0, 1] },
    ],
  },
  'DEMO-06': {
    title: 'Missed lesions, false positives',
    note: 'The hardest case: four tiny annotated regions (114 voxels together) and no model overlaps any of them, so every score is 0. The predictions land elsewhere; switch on the error map to see that volume as extra (false positive).',
    annotation: { regions: 4, smallRegions: 4, totalVoxels: [114, 114] },
    claims: ['scratch', 'frozen', 'finetuned', 'proposed'].map((model) => ({ model, noOverlap: true, extraVoxelsAtLeast: 10000 })),
  },
  'DEMO-07': {
    title: 'External pilot: models disagree',
    note: 'A training-partition patient used for the external-model pilot, so these scores are not held-out results. The project ensemble reaches Dice 0.61 and both HD-BM masks are empty. The public demo omits the Met-Seg and M2FTrans overlays.',
    claims: [{ model: 'nb29', dice: [0.605, 0.615] }, { model: 'hdbm_slim', noPrediction: true }, { model: 'hdbm_normal', noPrediction: true }],
  },
  'DEMO-08': {
    title: 'External pilot: excess prediction',
    note: 'A training-partition patient with seven annotated regions. The HD-BM models touch most of them but add tens of thousands of extra voxels (Dice below 0.1). The public demo omits the Met-Seg overlay. Its recorded tumor-core score is available on the Results page.',
    annotation: { regions: 7 },
    claims: [{ model: 'hdbm_slim', dice: [0, 0.1], extraVoxelsAtLeast: 20000 }, { model: 'hdbm_normal', dice: [0, 0.1], extraVoxelsAtLeast: 20000 }],
  },
};

/** Selector label for a case: the short title when there is one, else the manifest description. */
export const caseTitle = (id: string, description: string) => CASE_NOTES[id]?.title ?? description;
