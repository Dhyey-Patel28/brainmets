/** User-facing model names and grouping. Notebook numbers are intentionally not shown in the interface. */
export type ModelGroup = 'primary' | 'ensemble' | 'external';

export interface ModelDisplay {
  name: string;
  short: string;
  /** compact label for switch buttons */
  tab: string;
  group: ModelGroup;
  blurb: string;
  /** how this primary model differs from the one before it (primary models only) */
  step?: string;
}

export const MODEL_DISPLAY: Record<string, ModelDisplay> = {
  scratch: { name: 'Scratch U-Net', short: 'Scratch U-Net', tab: 'U-Net', group: 'primary', blurb: 'A U-Net trained from scratch on FLAIR images.', step: 'The baseline: a small U-Net with randomly initialised weights, reading the FLAIR sequence only.' },
  frozen: { name: 'Frozen ResNet18 U-Net', short: 'Frozen ResNet18', tab: 'Frozen R18', group: 'primary', blurb: 'A U-Net with a frozen ImageNet-pretrained ResNet18 encoder, FLAIR input.', step: 'Compared with the scratch U-Net: the encoder is a ResNet18 pretrained on everyday photographs (ImageNet) and kept frozen; only the decoder learns from MRI.' },
  finetuned: { name: 'Fine-tuned ResNet18 U-Net', short: 'Fine-tuned ResNet18', tab: 'Fine-tuned R18', group: 'primary', blurb: 'The same encoder with selected stages fine-tuned.', step: 'Compared with the frozen model: the same ResNet18 encoder, but selected encoder stages are also trained on MRI.' },
  proposed: { name: 'Proposed multitask ResNet50', short: 'Multitask ResNet50', tab: 'Multitask R50', group: 'primary', blurb: 'ResNet50 U-Net on FLAIR, T1c and T2w, with auxiliary core and edema outputs.', step: 'Compared with the fine-tuned model: a larger ResNet50 encoder that reads FLAIR, T1c and T2 together, with extra tumor-core and edema outputs fused into the final mask. Several things change at once, so this comparison does not show which of them helped.' },
  nb29: { name: 'Multimodel ensemble', short: 'Ensemble', tab: 'Ensemble', group: 'ensemble', blurb: 'Exploratory ensemble with size filtering; selected on the validation cohort.' },
  metseg: { name: 'Met-Seg', short: 'Met-Seg', tab: 'Met-Seg', group: 'external', blurb: 'External pretrained 3D model. It predicts tumor core, not whole tumor.' },
  hdbm_slim: { name: 'HD-BM (slim)', short: 'HD-BM slim', tab: 'HD-BM slim', group: 'external', blurb: 'External pretrained nnU-Net, reduced ensemble.' },
  hdbm_normal: { name: 'HD-BM (full)', short: 'HD-BM full', tab: 'HD-BM full', group: 'external', blurb: 'External pretrained nnU-Net.' },
  mmformer: { name: 'mmFormer', short: 'mmFormer', tab: 'mmFormer', group: 'external', blurb: 'External transformer pretrained on glioma data.' },
  m2ftrans: { name: 'M2FTrans', short: 'M2FTrans', tab: 'M2FTrans', group: 'external', blurb: 'External transformer pretrained on glioma data.' },
};

export const GROUP_LABEL: Record<ModelGroup, string> = {
  primary: 'Primary models',
  ensemble: 'Exploratory ensemble',
  external: 'External pretrained models',
};

export const displayOf = (id: string, fallbackName = id): ModelDisplay =>
  MODEL_DISPLAY[id] ?? { name: fallbackName, short: fallbackName, tab: fallbackName, group: 'external', blurb: '' };

export const TARGET_TEXT = { whole: 'whole tumor', core: 'tumor core', enhancing: 'enhancing tumor', edema: 'edema' } as const;
/** Which annotation labels make up each target (labels: 1 non-enhancing/necrotic core, 2 edema, 3 enhancing tumor). */
export const TARGET_LABELS_TEXT = { whole: 'labels 1, 2 and 3', core: 'labels 1 and 3 (without edema)', enhancing: 'label 3', edema: 'label 2' } as const;

/** The four MRI sequences: what each shows, without implying that brightness alone identifies tumor. */
export const SEQUENCE_INFO: Record<string, { name: string; text: string }> = {
  t1c: { name: 'T1 after contrast (T1c)', text: 'Scanned after a contrast agent is injected. Tissue where the blood-brain barrier is disrupted, such as enhancing tumor, turns bright, and so do normal blood vessels.' },
  t2f: { name: 'FLAIR', text: 'A fluid-sensitive sequence that suppresses the signal of free cerebrospinal fluid. Edema around a lesion shows up bright, as can other tissue changes.' },
  t1n: { name: 'T1 before contrast (T1)', text: 'Scanned before the contrast agent. It shows anatomy, and comparing it with T1c shows which areas brightened after the injection.' },
  t2w: { name: 'T2-weighted (T2)', text: 'Sensitive to water content. Fluid and edema appear bright, which helps outline swelling around a lesion.' },
};
export const SEQUENCE_CAUTION = 'Brightness alone does not identify tumor: normal structures also enhance, and unrelated conditions can look similar.';

/** Annotation labels as defined for this dataset. */
export const LABEL_TEXT = { 1: 'Non-enhancing / necrotic core', 2: 'Edema', 3: 'Enhancing tumor' } as const;
