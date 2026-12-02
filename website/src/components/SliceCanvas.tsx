import { useEffect, useRef } from 'react';
import type { Affine, Dims, NumericArray } from '../lib/types';
import { hexToRgb } from '../lib/colors';

export type Plane = 'axial' | 'coronal' | 'sagittal';

export interface OverlayLayer {
  data: ArrayLike<number>;
  /** value -> hex colour; values not listed are transparent */
  colors: Record<number, string>;
  opacity: number;
}

interface Props {
  dims: Dims;
  affine: Affine;
  base: NumericArray;
  layers: OverlayLayer[];
  plane: Plane;
  /** slice index along the plane's normal axis (voxel units) */
  index: number;
  width?: number;
  label?: string;
  /** optional marker (voxel coords) drawn as a crosshair, e.g. for a lesion */
  marker?: [number, number, number];
  ariaLabel?: string;
}

/** In-plane geometry for RAS-canonical arrays (x: left->right, y: posterior->anterior, z: inferior->superior). */
function planeGeometry(plane: Plane, dims: Dims, vs: [number, number, number]) {
  if (plane === 'axial') return { w: dims[0], h: dims[1], sx: vs[0], sy: vs[1], at: (u: number, v: number, k: number) => [u, dims[1] - 1 - v, k] as const };
  if (plane === 'coronal') return { w: dims[0], h: dims[2], sx: vs[0], sy: vs[2], at: (u: number, v: number, k: number) => [u, k, dims[2] - 1 - v] as const };
  return { w: dims[1], h: dims[2], sx: vs[1], sy: vs[2], at: (u: number, v: number, k: number) => [k, u, dims[2] - 1 - v] as const };
}

export const planeAxisSize = (plane: Plane, dims: Dims) => (plane === 'axial' ? dims[2] : plane === 'coronal' ? dims[1] : dims[0]);

/** Lightweight Canvas2D slice renderer used for static galleries and analysis pages (the explorer uses NiiVue). */
export function SliceCanvas({ dims, affine, base, layers, plane, index, width = 260, label, marker, ariaLabel }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const vs: [number, number, number] = [0, 1, 2].map((c) => Math.hypot(affine[0][c], affine[1][c], affine[2][c])) as [number, number, number];
    const g = planeGeometry(plane, dims, vs);
    const k = Math.max(0, Math.min(planeAxisSize(plane, dims) - 1, Math.round(index)));
    const off = document.createElement('canvas');
    off.width = g.w; off.height = g.h;
    const octx = off.getContext('2d')!;
    const img = octx.createImageData(g.w, g.h);
    // robust display window from sampled percentiles
    const sample: number[] = [];
    for (let i = 0; i < base.length; i += 37) sample.push(base[i]);
    sample.sort((a, b) => a - b);
    const lo = sample[Math.floor(sample.length * 0.01)] ?? 0;
    const hi = sample[Math.floor(sample.length * 0.995)] ?? 1;
    const rgb = layers.map((l) => Object.fromEntries(Object.entries(l.colors).map(([v, hex]) => [v, hexToRgb(hex)])));
    for (let v = 0; v < g.h; v++) for (let u = 0; u < g.w; u++) {
      const [x, y, z] = g.at(u, v, k);
      const i = x + dims[0] * (y + dims[1] * z);
      const gray = Math.max(0, Math.min(255, ((base[i] - lo) / (hi - lo || 1)) * 255));
      let r = gray, gg = gray, b = gray;
      layers.forEach((l, li) => {
        const c = rgb[li][l.data[i]];
        if (c && l.opacity > 0) { r = r * (1 - l.opacity) + c[0] * l.opacity; gg = gg * (1 - l.opacity) + c[1] * l.opacity; b = b * (1 - l.opacity) + c[2] * l.opacity; }
      });
      const o = 4 * (v * g.w + u);
      img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    const aspect = (g.h * g.sy) / (g.w * g.sx);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(width * aspect * dpr);
    canvas.style.width = `${width}px`; canvas.style.height = `${width * aspect}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    if (marker) {
      // project marker into this plane
      const [mx, my, mz] = marker;
      const [mu, mv] = plane === 'axial' ? [mx, dims[1] - 1 - my] : plane === 'coronal' ? [mx, dims[2] - 1 - mz] : [my, dims[2] - 1 - mz];
      const px = ((mu + 0.5) / g.w) * canvas.width, py = ((mv + 0.5) / g.h) * canvas.height;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = dpr;
      ctx.beginPath(); ctx.arc(px, py, 9 * dpr, 0, Math.PI * 2); ctx.stroke();
    }
  }, [dims, affine, base, layers, plane, index, width, marker]);
  return (
    <figure className="slice-figure">
      <canvas ref={ref} role="img" aria-label={ariaLabel ?? label ?? `${plane} slice ${index}`} />
      {label && <figcaption>{label}</figcaption>}
    </figure>
  );
}
