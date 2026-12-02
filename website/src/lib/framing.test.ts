import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitBox, gridBox, signalBox, visibleWindow, type Plane } from './framing';
import { validateManifest } from './manifest';
import { parseNifti } from './nifti';

const identity = [[1, 0, 0, -120], [0, 1, 0, -129], [0, 0, 1, -68], [0, 0, 0, 1]];
const grid = gridBox(identity, [240, 240, 155]);
const PLANES: Plane[] = ['axial', 'coronal', 'sagittal'];
const PANELS: [number, number][] = [[640, 440], [1100, 1100], [500, 900], [1000, 600]];

describe('whole-brain framing', () => {
  it('a brain that fills a quarter of the grid is zoomed in; one that fills all of it is not', () => {
    const small = { min: [-60, -60, -40], max: [60, 60, 40] };
    expect(fitBox('axial', grid, small, 640, 440).zoom).toBeGreaterThan(1.5);
    const full = { min: grid.min, max: grid.max };
    expect(fitBox('axial', grid, full, 640, 440).zoom).toBe(1);
  });
  it('is computed per plane: the same brain needs a different zoom in axial and in coronal', () => {
    const brain = { min: [-70, -100, -45], max: [70, 70, 65] }; // 140 wide, 170 long, 110 tall
    const z = Object.fromEntries(PLANES.map((p) => [p, fitBox(p, grid, brain, 640, 440).zoom]));
    expect(z.axial).not.toBeCloseTo(z.coronal, 1);
    // the old behaviour (one zoom, centred on a low lesion) cut the top of the brain off in coronal; fitting does not
    const lesion = [-20, -60, -35];
    const old = visibleWindow('coronal', grid, 640, 440, 1.4, lesion);
    expect(brain.max[2]).toBeGreaterThan(old.v[1]);
    const fit = fitBox('coronal', grid, brain, 640, 440);
    const now = visibleWindow('coronal', grid, 640, 440, fit.zoom, fit.pivot);
    expect(brain.max[2]).toBeLessThan(now.v[1]); expect(brain.min[2]).toBeGreaterThan(now.v[0]);
  });
  it('centres on the brain, not on a lesion', () => {
    const brain = { min: [-70, -100, -45], max: [70, 70, 65] };
    expect(fitBox('axial', grid, brain, 640, 440).pivot).toEqual([0, -15, 10]);
  });
});

/** On every real patient, in every plane and several panel shapes, the complete signal box is inside the window. */
const root = new URL('../../demo-data/', import.meta.url);
const have = existsSync(new URL('manifest.json', root));
describe.skipIf(!have)('framing on the real scans', () => {
  it('shows the complete brain in axial, coronal and sagittal for all eight patients, with margin, and fills the panel', async () => {
    const manifest = validateManifest(JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))).manifest!;
    const report: string[] = [];
    for (const c of manifest.cases) {
      const key = c.modalities.some((m) => m.key === 't1c') ? 't1c' : c.modalities[0].key;
      const vol = await parseNifti(new Uint8Array(readFileSync(new URL(c.modalities.find((m) => m.key === key)!.path, root))));
      const box = signalBox(vol.data, vol.dims, vol.affine);
      expect(box, `${c.id} has signal`).not.toBeNull();
      const g = gridBox(vol.affine, vol.dims);
      for (const plane of PLANES) for (const [w, h] of PANELS) {
        const { zoom, pivot } = fitBox(plane, g, box!, w, h);
        const win = visibleWindow(plane, g, w, h, zoom, pivot);
        const [u, v] = plane === 'axial' ? [0, 1] : plane === 'coronal' ? [0, 2] : [1, 2];
        const label = `${c.id} ${plane} ${w}x${h}`;
        expect(box!.min[u], label).toBeGreaterThan(win.u[0]); expect(box!.max[u], label).toBeLessThan(win.u[1]);
        expect(box!.min[v], label).toBeGreaterThan(win.v[0]); expect(box!.max[v], label).toBeLessThan(win.v[1]);
        // the brain fills most of the limiting direction (never a tiny image in a big panel), unless the zoom is capped
        const fillU = (box!.max[u] - box!.min[u]) / (win.u[1] - win.u[0]), fillV = (box!.max[v] - box!.min[v]) / (win.v[1] - win.v[0]);
        if (zoom < 4 && zoom > 1) expect(Math.max(fillU, fillV), label).toBeGreaterThan(0.85);
        if (w === 640) report.push(`${c.id} ${plane} zoom ${zoom.toFixed(2)}`);
      }
    }
    expect(report.length).toBe(24);
  });
});
