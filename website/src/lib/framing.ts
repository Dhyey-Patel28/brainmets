/**
 * Framing of the 2D views, as pure functions.
 *
 * NiiVue fits the whole image grid to the panel (px per mm = min(W / fovU, H / fovV)) and then applies pan and zoom, so the
 * visible window along each in-plane axis is (grid range - pan) / zoom. The anatomy fills very different shares of the
 * grid in the three planes (the grid is 240 x 240 x 155 voxels: a coronal or sagittal slice is only 155 slices tall), so
 * one zoom number cannot suit every plane. The zoom that shows the whole brain is computed per plane and per panel shape.
 */
export type Plane = 'axial' | 'coronal' | 'sagittal';
export interface Box { min: number[]; max: number[] }

/** World axes shown by each plane: axial (x, y), coronal (x, z), sagittal (y, z). */
export const PLANE_AXES: Record<Plane, [number, number]> = { axial: [0, 1], coronal: [0, 2], sagittal: [1, 2] };

const corners = (affine: number[][], lo: number[], hi: number[]): Box => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const i of [lo[0], hi[0]]) for (const j of [lo[1], hi[1]]) for (const k of [lo[2], hi[2]]) {
    for (let r = 0; r < 3; r++) { const m = affine[r][0] * i + affine[r][1] * j + affine[r][2] * k + affine[r][3]; if (m < min[r]) min[r] = m; if (m > max[r]) max[r] = m; }
  }
  return { min, max };
};

/** World-space extent of the whole image grid. */
export const gridBox = (affine: number[][], dims: number[]): Box => corners(affine, [0, 0, 0], [dims[0], dims[1], dims[2]]);

/** World-space bounding box of the voxels with signal (> 0) in `img` (file order, i fastest), or null if there are none. */
export function signalBox(img: ArrayLike<number>, dims: number[], affine: number[][]): Box | null {
  const [nx, ny, nz] = dims;
  if (img.length !== nx * ny * nz) return null;
  let i0 = nx, i1 = -1, j0 = ny, j1 = -1, k0 = nz, k1 = -1;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    const row = (k * ny + j) * nx;
    let lo = -1, hi = -1;
    for (let i = 0; i < nx; i++) if (img[row + i] > 0) { lo = i; break; }
    if (lo < 0) continue;
    for (let i = nx - 1; i >= lo; i--) if (img[row + i] > 0) { hi = i; break; }
    if (lo < i0) i0 = lo; if (hi > i1) i1 = hi; if (j < j0) j0 = j; if (j > j1) j1 = j; if (k < k0) k0 = k; if (k > k1) k1 = k;
  }
  return i1 < 0 ? null : corners(affine, [i0, j0, k0], [i1 + 1, j1 + 1, k1 + 1]);
}

export interface Fit { zoom: number; pivot: number[] }

/**
 * Zoom and centre that show `box` completely in `plane`: the signal box fills the panel with a small margin, centred on the
 * box. Never below 1 (the full grid) and never above `maxZoom`.
 */
export function fitBox(plane: Plane, grid: Box, box: Box, panelW: number, panelH: number, margin = 0.9, maxZoom = 4): Fit {
  const [u, v] = PLANE_AXES[plane];
  const fovU = grid.max[u] - grid.min[u], fovV = grid.max[v] - grid.min[v];
  const boxU = Math.max(box.max[u] - box.min[u], 1), boxV = Math.max(box.max[v] - box.min[v], 1);
  const pxPerMm = Math.min(panelW / fovU, panelH / fovV);
  const zoom = Math.max(1, Math.min(maxZoom, margin * Math.min(panelW / (pxPerMm * boxU), panelH / (pxPerMm * boxV))));
  return { zoom, pivot: [0, 1, 2].map((r) => (box.min[r] + box.max[r]) / 2) };
}

/** The in-plane window (world mm) that NiiVue shows for a given zoom and pivot, used to check that a box is fully visible. */
export function visibleWindow(plane: Plane, grid: Box, panelW: number, panelH: number, zoom: number, pivot: number[]): { u: [number, number]; v: [number, number] } {
  const [u, v] = PLANE_AXES[plane];
  const fovU = grid.max[u] - grid.min[u], fovV = grid.max[v] - grid.min[v];
  const pxPerMm = Math.min(panelW / fovU, panelH / fovV) * zoom;
  return {
    u: [pivot[u] - panelW / pxPerMm / 2, pivot[u] + panelW / pxPerMm / 2],
    v: [pivot[v] - panelH / pxPerMm / 2, pivot[v] + panelH / pxPerMm / 2],
  };
}

/**
 * Display window (low, high) for an MRI: the 1st to 99.5th percentile of the voxels with signal, from a strided sample and
 * a histogram (no sorting). A fixed robust window keeps every patient and sequence readable; NiiVue's default window can
 * wash out volumes whose brightest tissue is far above the rest. It changes how the MRI is displayed, never its data.
 */
export function intensityWindow(img: ArrayLike<number>, lowPct = 0.01, highPct = 0.995, stride = 7): { lo: number; hi: number } | null {
  let min = Infinity, max = -Infinity, n = 0;
  for (let i = 0; i < img.length; i += stride) { const v = img[i]; if (v > 0) { if (v < min) min = v; if (v > max) max = v; n++; } }
  if (n < 100 || !(max > min)) return null;
  const bins = 2048, hist = new Uint32Array(bins), scale = (bins - 1) / (max - min);
  for (let i = 0; i < img.length; i += stride) { const v = img[i]; if (v > 0) hist[Math.floor((v - min) * scale)]++; }
  const at = (frac: number) => { let acc = 0; const target = frac * n; for (let b = 0; b < bins; b++) { acc += hist[b]; if (acc >= target) return min + b / scale; } return max; };
  const lo = at(lowPct), hi = at(highPct);
  return hi > lo ? { lo, hi } : null;
}
