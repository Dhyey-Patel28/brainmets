/**
 * Two later notebooks, kept apart from the aggregate snapshot (src/data/research.public.json) because that file is generated
 * from the saved experiment artifacts. Values are cohort-level only, as reported for the 30 validation patients.
 *
 * NB52 is an exploratory validation experiment. NB53 is a training-only feasibility study with no completed validation
 * results: it has no scores here, and its internal pseudo Dice must never appear in a comparison with the other models.
 */
export interface ComponentAwareArm { id: 'parent' | 'control' | 'component'; label: string; dice: number; smallRecall: number }

export const NB52 = {
  title: 'Component-aware fine-tuning',
  extraEpochs: 6,
  arms: [
    { id: 'parent', label: 'Parent multitask model', dice: 0.606391, smallRecall: 0.1867 },
    { id: 'control', label: 'Matched control, 6 more epochs', dice: 0.598963, smallRecall: 0.16 },
    { id: 'component', label: 'Component-aware training, 6 more epochs', dice: 0.596915, smallRecall: 0.2 },
  ] as ComponentAwareArm[],
};

export const NB53 = {
  title: 'nnU-Net v2 ResEnc M',
  status: 'Discontinued: training-only feasibility study',
  points: [
    'A four-modality 3D network with a residual encoder (nnU-Net v2, ResEnc M).',
    'Dataset planning used the training patients only, and the validation patients were preprocessed separately.',
    'Training on a Tesla T4 GPU was shown to be feasible.',
    'Limited persistent storage and unreliable checkpoints prevented the run from finishing.',
  ],
  outcome: 'No native-grid validation results were completed and the held-out test patients were never accessed, so this direction has no scores and is not compared with any other model.',
};
