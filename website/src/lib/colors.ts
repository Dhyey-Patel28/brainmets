/** Single source of truth for overlay colours (viewer, canvases, legends). */
export const LABEL_COLORS = {
  1: { name: 'Non-enhancing / necrotic core', hex: '#b36bff' },
  2: { name: 'Edema', hex: '#3ddc97' },
  3: { name: 'Enhancing tumor', hex: '#ffd23f' },
} as const;
/** Combined targets are defined from the three labels: whole tumor = 1+2+3, tumor core = 1+3 (not edema). */
/** Identity of the two things being compared everywhere on the site: expert annotation (amber), model prediction (teal). */
export const ANNOTATION_COLOR = '#f2b84b';
export const PREDICTION_COLOR = '#36c2b4';
/**
 * Error-map colours are chosen to stay distinguishable with red-green colour vision differences: a near-white for
 * agreement, orange for extra prediction, blue for missed annotation. Every legend also spells out the meaning.
 */
export const ERROR_COLORS = {
  1: { name: 'Correct overlap', formal: 'true positive', hint: 'predicted and annotated', hex: '#e9f2ef' },
  2: { name: 'Extra', formal: 'false positive', hint: 'predicted, but not annotated', hex: '#ff7a2f' },
  3: { name: 'Missed', formal: 'false negative', hint: 'annotated, but not predicted', hex: '#4c8dff' },
} as const;

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** NiiVue label colour map (ColorMap form); index 0 is fully transparent. */
export function labelColorMap(colors: Record<number, string>, names: string[]): { R: number[]; G: number[]; B: number[]; A: number[]; I: number[]; min: number; max: number; labels: string[] } {
  const max = Math.max(...Object.keys(colors).map(Number));
  const R: number[] = [], G: number[] = [], B: number[] = [], A: number[] = [], I: number[] = [];
  for (let i = 0; i <= max; i++) {
    const hex = colors[i];
    const [r, g, b] = hex ? hexToRgb(hex) : [0, 0, 0];
    R.push(r); G.push(g); B.push(b); A.push(hex ? 255 : 0); I.push(i);
  }
  return { R, G, B, A, I, min: 0, max, labels: names };
}
