/**
 * Static example thumbnails for the Results and About pages. Each one reads only what it needs for one patient
 * (annotation, one MRI sequence, one or two prediction masks), draws a cropped axial slice with the outlines onto a
 * canvas, keeps the small resulting image in memory and drops the volumes. No viewer and no network beyond this origin.
 * The same slice, sequence and window are used for every model of one example so images are directly comparable.
 */
import type { CaseEntry } from './manifest';
import { ANNOTATION_COLOR, ERROR_COLORS, PREDICTION_COLOR, hexToRgb } from './colors';
import { CaseSession, fetchSource } from './session';

export type FocusRule =
  /** the middle of the largest annotated region */
  | 'largest'
  /** the largest small (<100 voxels) annotated region that the last model misses */
  | 'missedSmall'
  /** the slice with most predicted-but-not-annotated voxels of the first model */
  | 'extra'
  /** the slice with most annotated-but-missed voxels of the first model */
  | 'missed';

export interface ExampleSpec {
  /** one or two model ids drawn on the same slice */
  models: string[];
  focus: FocusRule;
  /** MRI sequence key; 'auto' uses T1c unless edema dominates the annotation */
  mri?: string;
  /** crop width in voxels; 'auto' frames the annotation and prediction on the slice */
  crop?: number | 'auto';
  /** with a single model, add a second image that shows where it is correct, extra and missed */
  errorMap?: boolean;
}

export interface ExampleImage {
  kind: 'outline' | 'error';
  modelId: string;
  dice: number;
  iou: number;
  regions: { covered: number; total: number };
  small: { covered: number; total: number };
  image: string;
}

export interface ExampleResult {
  caseId: string;
  mri: string;
  images: ExampleImage[];
  /** voxel (i,j,k) of the displayed slice; opening Explore at this voxel shows the same slice */
  focus: [number, number, number];
  /** zoom that frames the same area in Explore */
  zoom: number;
}

const cache = new Map<string, Promise<ExampleResult>>();

/** Edge segments of a binary slice mask, drawn as thin lines on voxel boundaries. */
function outline(ctx: CanvasRenderingContext2D, mask: (u: number, v: number) => boolean, w: number, h: number, scale: number, color: string) {
  ctx.fillStyle = color;
  const t = Math.max(2, Math.round(scale / 2.5));
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    if (!mask(u, v)) continue;
    const x = u * scale, y = v * scale;
    if (!mask(u - 1, v)) ctx.fillRect(x - t / 2, y, t, scale);
    if (!mask(u + 1, v)) ctx.fillRect(x + scale - t / 2, y, t, scale);
    if (!mask(u, v - 1)) ctx.fillRect(x, y - t / 2, scale, t);
    if (!mask(u, v + 1)) ctx.fillRect(x, y + scale - t / 2, scale, t);
  }
}

export function renderExample(entry: CaseEntry, spec: ExampleSpec): Promise<ExampleResult> {
  const key = `${entry.id}/${JSON.stringify(spec)}`;
  let p = cache.get(key);
  if (!p) { p = build(entry, spec); cache.set(key, p); p.catch(() => cache.delete(key)); }
  return p;
}

async function build(entry: CaseEntry, spec: ExampleSpec): Promise<ExampleResult> {
  const s = new CaseSession(entry, fetchSource);
  try {
    const ann = await s.annotation();
    const models = await Promise.all(spec.models.map((id) => s.model(id)));
    for (const m of models) if (m.status !== 'ok') throw new Error(`${m.entry.id} unavailable for ${entry.id}`);
    const [nx, ny, nz] = ann.dims;
    const useFlair = !spec.mri || spec.mri === 'auto' ? ann.counts[2] > 2 * ann.counts[3] && entry.modalities.some((m) => m.key === 't2f') : false;
    const mriKey = spec.mri && spec.mri !== 'auto' ? spec.mri : useFlair || !entry.modalities.some((m) => m.key === 't1c') ? 't2f' : 't1c';
    const mri = await s.modalityVolume(mriKey);
    const lesions = await s.lesions('whole');
    const first = models[0], last = models[models.length - 1];

    const sliceStat = (pred: Uint8Array, truth: Uint8Array, wantExtra: boolean): [number, number, number] | null => {
      const per = new Float64Array(nz), cx = new Float64Array(nz), cy = new Float64Array(nz);
      for (let i = 0; i < pred.length; i++) {
        const hit = wantExtra ? pred[i] === 1 && truth[i] === 0 : pred[i] === 0 && truth[i] === 1;
        if (!hit) continue;
        const z = (i / (nx * ny)) | 0; per[z]++; cx[z] += i % nx; cy[z] += ((i / nx) | 0) % ny;
      }
      let bz = 0; for (let z = 1; z < nz; z++) if (per[z] > per[bz]) bz = z;
      return per[bz] > 0 ? [Math.round(cx[bz] / per[bz]), Math.round(cy[bz] / per[bz]), bz] : null;
    };

    let focus: [number, number, number] = lesions[0]?.voxel ?? [nx >> 1, ny >> 1, nz >> 1];
    if (spec.focus === 'extra') focus = sliceStat(first.mask!, ann.targets.whole, true) ?? focus;
    else if (spec.focus === 'missed') focus = sliceStat(first.mask!, ann.targets.whole, false) ?? focus;
    else if (spec.focus === 'missedSmall') {
      const missed = lesions.filter((l) => l.small && !last.coverage!.regions[l.label - 1]?.covered);
      focus = (missed[0] ?? lesions.find((l) => l.small) ?? lesions[0])?.voxel ?? focus;
    }

    let crop: number;
    if (typeof spec.crop === 'number') crop = spec.crop;
    else {
      // frame everything drawn on this slice (annotation and the models' masks) with some margin
      let minX = nx, maxX = 0, minY = ny, maxY = 0;
      const k0 = focus[2];
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * k0);
        if (ann.targets.whole[i] || models.some((m) => m.mask![i])) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      }
      const extent = maxX >= minX ? Math.max(maxX - minX, maxY - minY) + 1 : 60;
      crop = Math.max(64, Math.min(200, Math.round(extent * 1.45)));
    }
    crop = Math.min(crop, nx, ny);
    const scale = Math.max(2, Math.round(560 / crop)), size = crop * scale;
    const x0 = Math.max(0, Math.min(nx - crop, focus[0] - (crop >> 1)));
    const y0 = Math.max(0, Math.min(ny - crop, focus[1] - (crop >> 1)));
    const k = focus[2];
    const idx = (x: number, y: number) => x + nx * (y + ny * k);
    // one display window for every image of the example (1st..99.5th percentile of non-zero voxels on the slice)
    const vals: number[] = [];
    for (let y = 0; y < ny; y += 2) for (let x = 0; x < nx; x += 2) { const v = mri.data[idx(x, y)]; if (v > 0) vals.push(v); }
    vals.sort((a, b) => a - b);
    const lo = vals[Math.floor(vals.length * 0.01)] ?? 0, hi = vals[Math.floor(vals.length * 0.995)] ?? 1;
    const gray = document.createElement('canvas'); gray.width = crop; gray.height = crop;
    const gimg = gray.getContext('2d')!.createImageData(crop, crop);
    for (let v = 0; v < crop; v++) for (let u = 0; u < crop; u++) {
      const g = Math.max(0, Math.min(255, ((mri.data[idx(x0 + u, y0 + (crop - 1 - v))] - lo) / (hi - lo || 1)) * 255));
      const o = 4 * (v * crop + u); gimg.data[o] = g; gimg.data[o + 1] = g; gimg.data[o + 2] = g; gimg.data[o + 3] = 255;
    }
    gray.getContext('2d')!.putImageData(gimg, 0, 0);
    const at = (m: Uint8Array) => (u: number, v: number) => u >= 0 && v >= 0 && u < crop && v < crop && m[idx(x0 + u, y0 + (crop - 1 - v))] === 1;

    const draw = (kind: 'outline' | 'error', m: (typeof models)[number]): ExampleImage => {
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(gray, 0, 0, size, size);
      if (kind === 'outline') {
        outline(ctx, at(ann.targets.whole), crop, crop, scale, ANNOTATION_COLOR);
        outline(ctx, at(m.mask!), crop, crop, scale, PREDICTION_COLOR);
      } else {
        const truth = at(ann.targets.whole), pred = at(m.mask!);
        const paint = (hex: string, alpha: number, test: (u: number, v: number) => boolean) => {
          const [r, g, b] = hexToRgb(hex); ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`;
          for (let v = 0; v < crop; v++) for (let u = 0; u < crop; u++) if (test(u, v)) ctx.fillRect(u * scale, v * scale, scale, scale);
        };
        paint(ERROR_COLORS[1].hex, 0.6, (u, v) => truth(u, v) && pred(u, v));
        paint(ERROR_COLORS[2].hex, 0.8, (u, v) => pred(u, v) && !truth(u, v));
        paint(ERROR_COLORS[3].hex, 0.8, (u, v) => truth(u, v) && !pred(u, v));
      }
      return {
        kind,
        modelId: m.entry.id, dice: m.metrics!.dice, iou: m.metrics!.iou,
        regions: { covered: m.coverage!.nCovered, total: m.coverage!.nRegions },
        small: { covered: m.coverage!.nSmallCovered, total: m.coverage!.nSmall },
        image: c.toDataURL('image/png'),
      };
    };
    const images: ExampleImage[] = models.map((m) => draw('outline', m));
    if (spec.errorMap && models.length === 1) images.push(draw('error', models[0]));
    return { caseId: entry.id, mri: mriKey, images, focus, zoom: crop >= 150 ? 1 : crop >= 90 ? 2 : 4 };
  } finally { s.dispose(); }
}

/** Address that opens Explore on exactly what an example shows: patient, sequence, slice, model and (optionally) the error map. */
export function exploreLink(r: ExampleResult, modelId: string, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ case: r.caseId, model: modelId, mri: r.mri, at: r.focus.join(','), ...(r.zoom > 1 ? { zoom: String(r.zoom) } : {}), ...extra });
  return `/?${q.toString()}`;
}
