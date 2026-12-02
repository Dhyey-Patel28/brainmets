/**
 * Guided entry points into Explore, and the rules for where the viewer starts.
 * A guide is only a deep link: patient, model, sequence, voxel (hence slice), zoom and error map, so it uses the same
 * address-driven viewer as every other link and never depends on regions loaded for a different patient.
 */
export type GuideId = 'compare' | 'perspectives' | 'missed';
export type Voxel = [number, number, number];

export interface Guide {
  id: GuideId;
  label: string;
  /** short heading shown above the viewer while the guide is active */
  heading: string;
  /** one sentence shown while the guide is active */
  story: string;
  caseId: string;
  model: string;
  mri: string;
  /** voxel (i, j, k); slice number shown to visitors is k + 1 */
  at: Voxel;
  /** localized zoom; omitted means the whole brain is framed */
  zoom?: number;
  err?: boolean;
}

/**
 * Display defaults (chosen by looking at the MRI, see docs). Framing is not a zoom number: by default each plane shows the
 * whole brain, fitted to the panel (see fitBrainOn); `focusZoom` is only used when a visitor asks to focus on a lesion.
 */
export const DISPLAY = { fillOpacity: 0.4, crosshair: false, focusZoom: 2.5 } as const;

export const GUIDES: Guide[] = [
  {
    id: 'compare', label: 'Compare models', heading: 'Same brain. Different predictions.', caseId: 'DEMO-02', model: 'proposed', mri: 't1c', at: [104, 76, 40],
    story: 'Dice here: scratch U-Net 0.034, multitask ResNet50 0.750. Switch models on the right.',
  },
  {
    id: 'perspectives', label: 'Four MRI perspectives', heading: 'One brain, four MRI sequences.', caseId: 'DEMO-02', model: 'proposed', mri: 't1n', at: [104, 76, 40],
    story: 'Step through T1, T1c, T2 and FLAIR. The anatomy stays put; different tissue stands out.',
  },
  {
    id: 'missed', label: 'Missed small regions', heading: 'A small region the model misses.', caseId: 'DEMO-03', model: 'proposed', mri: 't1c', at: [160, 80, 22], zoom: 3, err: true,
    story: 'This 63-voxel region is annotated (left) but missed by the multitask model (blue, right). Use the region list below to visit the others.',
  },
];

/** Where Explore opens when the address names no patient: the first guide. */
export const DEFAULT_GUIDE = GUIDES[0];

export const guideById = (id: string | null): Guide | undefined => GUIDES.find((g) => g.id === id);
export const sliceNumber = (v: Voxel) => v[2] + 1;

/** Address parameters that open exactly what a guide shows. */
export function guideParams(g: Guide, base: URLSearchParams = new URLSearchParams()): URLSearchParams {
  const p = new URLSearchParams(base);
  p.set('case', g.caseId); p.set('model', g.model); p.set('mri', g.mri); p.set('at', g.at.join(',')); p.set('guide', g.id);
  if (g.zoom) p.set('zoom', String(g.zoom)); else p.delete('zoom');
  if (g.err) p.set('err', '1'); else p.delete('err');
  p.delete('view');
  return p;
}

const parseVoxel = (s: string | null): Voxel | null => {
  const a = s?.split(',').map(Number);
  return a && a.length === 3 && a.every((n) => Number.isInteger(n) && n >= 0) ? (a as Voxel) : null;
};

/**
 * Where to put the crosshair and how far to zoom for the patient now on screen.
 * Priority: the address, then this patient's own default position, then the middle of this patient's largest region.
 * `regions` must belong to `caseId`; callers only pass regions that were loaded for the current patient.
 */
export function resolveStart(params: URLSearchParams, caseId: string, regions: { voxel: Voxel }[]): { start: Voxel | null; zoom: number | null } {
  const z = Number(params.get('zoom'));
  // a zoom in the address is a deliberate focus; without one the whole brain is framed
  const explicitZoom = params.has('zoom') && Number.isFinite(z) && z > 1 && z <= 8 ? z : null;
  const at = parseVoxel(params.get('at'));
  if (at) return { start: at, zoom: explicitZoom };
  const own = GUIDES.find((g) => g.caseId === caseId && g.id === 'compare');
  if (own && !params.has('at')) return { start: own.at, zoom: explicitZoom ?? own.zoom ?? null };
  return { start: regions[0]?.voxel ?? null, zoom: explicitZoom };
}

/**
 * Changes whenever the visitor asked to go somewhere new: another patient, another address position or zoom, or the same
 * guide again (`jump` counter). Scrolling through slices does not change it, so it never yanks the view back.
 */
export const navKey = (params: URLSearchParams, caseId: string, jump: number) => `${caseId}|${params.get('at') ?? ''}|${params.get('zoom') ?? ''}|${jump}`;
