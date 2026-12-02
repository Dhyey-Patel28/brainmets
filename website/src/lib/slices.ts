/**
 * The four MRI sequences of one real patient, drawn at the same slice and the same crop, for the About page.
 * Volumes are decoded one at a time (never all four at once) and dropped after drawing; only small images are kept.
 */
import type { CaseEntry } from './manifest';
import { ANNOTATION_COLOR } from './colors';
import { CaseSession, fetchSource } from './session';

export interface StripPanel { key: string; plain: string; outlined: string }
export interface StripResult { caseId: string; focus: [number, number, number]; panels: StripPanel[] }

/** Display order: anatomy first, then the two T2-type sequences. */
export const STRIP_ORDER = ['t1n', 't1c', 't2w', 't2f'] as const;
const cache = new Map<string, Promise<StripResult>>();

export function renderModalityStrip(entry: CaseEntry): Promise<StripResult> {
  let p = cache.get(entry.id);
  if (!p) { p = build(entry); cache.set(entry.id, p); p.catch(() => cache.delete(entry.id)); }
  return p;
}

async function build(entry: CaseEntry): Promise<StripResult> {
  const s = new CaseSession(entry, fetchSource, { revokeDelayMs: 0 });
  try {
    const ann = await s.annotation();
    const [nx, ny, nz] = ann.dims;
    // the slice with the most annotated voxels, framed around the annotation on that slice
    const per = new Float64Array(nz);
    for (let i = 0; i < ann.targets.whole.length; i++) if (ann.targets.whole[i]) per[(i / (nx * ny)) | 0]++;
    let k = 0; for (let z = 1; z < nz; z++) if (per[z] > per[k]) k = z;
    let minX = nx, maxX = 0, minY = ny, maxY = 0, sx = 0, sy = 0, n = 0;
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (ann.targets.whole[x + nx * (y + ny * k)]) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; sx += x; sy += y; n++; }
    const focus: [number, number, number] = n ? [Math.round(sx / n), Math.round(sy / n), k] : [nx >> 1, ny >> 1, k];
    const extent = n ? Math.max(maxX - minX, maxY - minY) + 1 : 80;
    const crop = Math.max(96, Math.min(190, Math.round(extent * 1.9)));
    const scale = Math.max(2, Math.round(420 / crop)), size = crop * scale;
    const x0 = Math.max(0, Math.min(nx - crop, focus[0] - (crop >> 1)));
    const y0 = Math.max(0, Math.min(ny - crop, focus[1] - (crop >> 1)));
    const idx = (x: number, y: number) => x + nx * (y + ny * k);
    const inMask = (u: number, v: number) => u >= 0 && v >= 0 && u < crop && v < crop && ann.targets.whole[idx(x0 + u, y0 + (crop - 1 - v))] === 1;

    const panels: StripPanel[] = [];
    for (const key of STRIP_ORDER) {
      if (!entry.modalities.some((m) => m.key === key)) continue;
      const mri = await s.modalityVolume(key);
      const vals: number[] = [];
      for (let y = y0; y < y0 + crop; y++) for (let x = x0; x < x0 + crop; x++) { const v = mri.data[idx(x, y)]; if (v > 0) vals.push(v); }
      vals.sort((a, b) => a - b);
      const lo = vals[Math.floor(vals.length * 0.02)] ?? 0, hi = vals[Math.floor(vals.length * 0.995)] ?? 1;
      const gray = document.createElement('canvas'); gray.width = crop; gray.height = crop;
      const g2 = gray.getContext('2d')!;
      const img = g2.createImageData(crop, crop);
      for (let v = 0; v < crop; v++) for (let u = 0; u < crop; u++) {
        const g = Math.max(0, Math.min(255, ((mri.data[idx(x0 + u, y0 + (crop - 1 - v))] - lo) / (hi - lo || 1)) * 255));
        const o = 4 * (v * crop + u); img.data[o] = g; img.data[o + 1] = g; img.data[o + 2] = g; img.data[o + 3] = 255;
      }
      g2.putImageData(img, 0, 0);
      const draw = (withOutline: boolean) => {
        const c = document.createElement('canvas'); c.width = size; c.height = size;
        const ctx = c.getContext('2d')!;
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(gray, 0, 0, size, size);
        if (withOutline) {
          ctx.fillStyle = ANNOTATION_COLOR;
          const t = Math.max(2, Math.round(scale / 2.5));
          for (let v = 0; v < crop; v++) for (let u = 0; u < crop; u++) {
            if (!inMask(u, v)) continue;
            const x = u * scale, y = v * scale;
            if (!inMask(u - 1, v)) ctx.fillRect(x - t / 2, y, t, scale);
            if (!inMask(u + 1, v)) ctx.fillRect(x + scale - t / 2, y, t, scale);
            if (!inMask(u, v - 1)) ctx.fillRect(x, y - t / 2, scale, t);
            if (!inMask(u, v + 1)) ctx.fillRect(x, y + scale - t / 2, scale, t);
          }
        }
        return c.toDataURL('image/png');
      };
      panels.push({ key, plain: draw(false), outlined: draw(true) });
      s.releaseModalitiesExcept([]); // drop the decoded volume before reading the next sequence
    }
    return { caseId: entry.id, focus, panels };
  } finally { s.dispose(); }
}
