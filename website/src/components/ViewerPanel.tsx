import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Niivue, NVImage } from '@niivue/niivue';
import { labelColorMap } from '../lib/colors';
import { perfMark, timed, timedSync } from '../lib/perf';
import { preloadViewer } from '../lib/viewerLoader';
import { fitBox, gridBox, intensityWindow, signalBox, type Box, type Plane } from '../lib/framing';

export type PanelView = 'axial' | 'coronal' | 'sagittal' | 'render';

export interface PanelLayer {
  /** stable id; a layer is only re-read when its url changes */
  key: string;
  url: string;
  fileName: string;
  kind: 'modality' | 'overlay';
  opacity: number;
  colors?: Record<number, string>;
  names?: string[];
}

export interface PanelLocation { vox: [number, number, number]; mm: [number, number, number] }

interface Props {
  layers: PanelLayer[];
  view: PanelView;
  /** kept for callers; contours are drawn as their own mask (see CaseSession), not by NiiVue's atlas outline */
  outline?: boolean;
  crosshair: boolean;
  onReady?: (nv: Niivue) => void;
  onLocation?: (loc: PanelLocation) => void;
  /** called after the layer set has been (re)applied; the page re-applies the desired crosshair here */
  onLoaded?: (nv: Niivue) => void;
  /** key presses while this viewer has focus (slice stepping); scoped to the viewer, never to the whole page */
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  /** one sentence read out when the viewer receives focus (what the keys do) */
  keyHelp?: string;
  /** HTML drawn over the canvas (captions, legends) */
  children?: ReactNode;
  label: string;
  /** extra text while a layer the page is still preparing is pending */
  waiting?: string;
  /**
   * Called after the panel changed size (rotation, window or layout change) and the canvas has been resized, so the page can
   * re-frame the image for the new shape.
   */
  onResize?: (nv: Niivue) => void;
  /**
   * On touch screens: true lets a one-finger drag scroll the page (the viewer does not see it); false hands touches to the
   * viewer (move the crosshair, rotate the 3D view, pinch to change slice). Mouse and pen input are never affected.
   */
  touchPage?: boolean;
}

/** Touch events are the only input this gate withholds from the viewer. */
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;

const windowed = new WeakSet<object>();
const tags = new WeakMap<NVImage, { key: string; url: string }>();
const stats = () => ((window as unknown as { __nvStats?: Record<string, number> }).__nvStats ??= { baseLoads: 0, overlayLoads: 0 });

const sliceTypeOf = (nv: Niivue, v: PanelView) => ({ axial: nv.sliceTypeAxial, coronal: nv.sliceTypeCoronal, sagittal: nv.sliceTypeSagittal, render: nv.sliceTypeRender }[v]);

/** `?perf` in the address (or development mode) adds timings of the viewer's heavy calls to the performance timeline. */
const PROFILING = import.meta.env.DEV || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('perf'));
function profile(nv: Niivue): void {
  const wrap = (name: 'updateGLVolume' | 'setSliceType' | 'addVolume' | 'removeVolume') => {
    const orig = (nv[name] as (...a: unknown[]) => unknown).bind(nv);
    (nv as unknown as Record<string, unknown>)[name] = (...a: unknown[]) => {
      const t = performance.now();
      try { return orig(...a); } finally { try { performance.measure(`niivue:${name}`, { start: t, end: performance.now() }); } catch { /* ignore */ } }
    };
  };
  (['updateGLVolume', 'setSliceType', 'addVolume', 'removeVolume'] as const).forEach(wrap);
}

const sharedImages = new Map<string, Promise<NVImage>>();
/**
 * The MRI is read and decoded once for both panels (they show the same sequence): the second panel reuses the first one's image
 * instead of parsing the same 36 MB again. Only the two newest are remembered, so memory stays bounded.
 */
function sharedImage(l: PanelLayer): Promise<NVImage> {
  let p = sharedImages.get(l.url);
  if (!p) {
    p = timed(`niivue:read:${l.key}`, async () => (await preloadViewer()).NVImage.loadFromUrl({ url: l.url, name: l.fileName, colormap: 'gray', opacity: l.opacity }));
    sharedImages.set(l.url, p);
    p.catch(() => sharedImages.delete(l.url));
    while (sharedImages.size > 2) sharedImages.delete(sharedImages.keys().next().value!);
  }
  return p;
}

let webgl2: boolean | undefined;
/** Whether WebGL 2 exists. Asked once: every test context is a real GPU context that costs time to create. */
export function webgl2Available(): boolean {
  if (webgl2 === undefined) {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      webgl2 = !!gl;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { webgl2 = false; }
  }
  return webgl2;
}

let initQueue: Promise<void> = Promise.resolve();
let live = 0;
let firstImageShown = false;
let announceFirstImage: () => void = () => undefined;
let firstImage: Promise<void> = Promise.resolve();
/** Called when a viewer has put an image on screen: the next viewer may now start. */
const imageShown = () => { firstImageShown = true; announceFirstImage(); };
/**
 * Viewers start one after the other with a pause in between: each one compiles its shaders on the main thread (a few hundred
 * milliseconds), so starting them together would freeze the page for the sum. A viewer that was removed before its turn (React
 * StrictMode mounts, unmounts and mounts again in development) never starts at all.
 */
const inTurn = (job: () => Promise<void>, waitForFirstImage: boolean, removed: () => boolean): Promise<void> => {
  const run = initQueue.then(() => new Promise<void>((r) => setTimeout(r, 0))).then(async () => {
    if (removed()) return; // a viewer that is already gone must not hold up the ones behind it
    // A viewer that is not the first waits until the first one shows its image (at most 2.5 s): the first picture appears
    // sooner, and the work is the same.
    if (waitForFirstImage && !firstImageShown) await Promise.race([firstImage, new Promise<void>((r) => setTimeout(r, 2500))]);
    await job();
  });
  initQueue = run.catch(() => undefined);
  return run;
};

/** Move the crosshair to a voxel of the base volume (voxel -> world mm via the affine -> NiiVue fraction). */
export function moveCrosshair(nv: Niivue, affine: number[][], vox: [number, number, number]): void {
  const mm = [0, 1, 2].map((r) => affine[r][0] * vox[0] + affine[r][1] * vox[1] + affine[r][2] * vox[2] + affine[r][3]);
  const frac = nv.mm2frac([mm[0], mm[1], mm[2]] as unknown as Parameters<Niivue['mm2frac']>[0]);
  nv.scene.crosshairPos = [frac[0], frac[1], frac[2]] as unknown as typeof nv.scene.crosshairPos;
  nv.drawScene(); // a redraw is enough: the layers themselves did not change (updateGLVolume would re-upload all of them)
}

/**
 * 2D zoom centred on a voxel. NiiVue zooms about the world origin (its own wheel-zoom code adds (zoomChange x crosshair mm)
 * to the pan to keep a point fixed), so keeping the image centre on a chosen point needs pan = centre - zoom * point,
 * in world mm. Zoom 1 resets the view.
 */
export function setZoomOn(nv: Niivue, affine: number[][], vox: [number, number, number], zoom: number): void {
  const pan = (x: number, y: number, z: number, s: number) => { nv.setPan2Dxyzmm([x, y, z, s] as unknown as Parameters<Niivue['setPan2Dxyzmm']>[0]); nv.drawScene(); };
  if (zoom <= 1) { pan(0, 0, 0, 1); return; }
  const m = [0, 1, 2].map((r) => affine[r][0] * vox[0] + affine[r][1] * vox[1] + affine[r][2] * vox[2] + affine[r][3]);
  const c = nv.frac2mm([0.5, 0.5, 0.5]);
  pan(c[0] - zoom * m[0], c[1] - zoom * m[1], c[2] - zoom * m[2], zoom);
}

const boxCache = new WeakMap<object, Box | null>();

/** Bounding box (world mm) of the signal in the displayed MRI, read from the volume NiiVue already holds. Cached per volume. */
export function brainBox(nv: Niivue, affine: number[][]): Box | null {
  const vol = nv.volumes[0] as unknown as { img?: ArrayLike<number>; hdr?: { dims?: number[] } } | undefined;
  if (!vol?.img || !vol.hdr?.dims) return null;
  const cached = boxCache.get(vol);
  if (cached !== undefined) return cached;
  const box = signalBox(vol.img, vol.hdr.dims.slice(1, 4), affine);
  boxCache.set(vol, box);
  return box;
}

/**
 * Frame the whole brain in a 2D plane (see lib/framing.ts): the signal bounding box is centred and zoomed just enough to
 * fill the panel with a comfortable margin. Computed for each plane and panel shape. Returns the zoom used.
 */
export function fitBrainOn(nv: Niivue, affine: number[][], view: Plane): number {
  const vol = nv.volumes[0] as unknown as { hdr?: { dims?: number[] } } | undefined;
  const box = brainBox(nv, affine);
  const dims = vol?.hdr?.dims;
  const canvas = nv.canvas as HTMLCanvasElement | undefined;
  if (!box || !dims || !canvas || !canvas.width || !canvas.height) { setZoomOn(nv, affine, [0, 0, 0], 1); return 1; }
  const { zoom, pivot } = fitBox(view, gridBox(affine, dims.slice(1, 4)), box, canvas.width, canvas.height);
  const centre = nv.frac2mm([0.5, 0.5, 0.5]);
  nv.setPan2Dxyzmm([centre[0] - zoom * pivot[0], centre[1] - zoom * pivot[1], centre[2] - zoom * pivot[2], zoom] as unknown as Parameters<Niivue['setPan2Dxyzmm']>[0]);
  nv.drawScene();
  return zoom;
}

/** One NiiVue canvas. MRI is re-read only when the image URL changes; overlays are swapped independently. */
export function ViewerPanel({ layers, view, crosshair, onReady, onLocation, onLoaded, onKeyDown, keyHelp, children, label, waiting, onResize, touchPage = true }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const wellRef = useRef<HTMLDivElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const resizeCb = useRef(onResize);
  resizeCb.current = onResize;
  const touchPageRef = useRef(touchPage);
  touchPageRef.current = touchPage;
  const helpId = useId();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(true);
  const loadedCb = useRef(onLoaded);
  loadedCb.current = onLoaded;
  /** the viewer itself cannot run (no WebGL 2, context lost): permanent until the page is reloaded */
  const [fatal, setFatal] = useState('');
  /** the last layer update failed; cleared by the next successful update or by Retry */
  const [layerError, setLayerError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const locCb = useRef(onLocation);
  locCb.current = onLocation;
  const chain = useRef<Promise<void>>(Promise.resolve());
  /** request generation: only the newest layer update may touch the busy/error state or the page */
  const generation = useRef(0);

  useEffect(() => {
    // Canvas is created here so React StrictMode's mount/unmount/mount never reuses a released WebGL context.
    const host = hostRef.current!;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'group');
    canvas.setAttribute('aria-roledescription', 'MRI viewer');
    canvas.setAttribute('aria-label', label);
    canvas.setAttribute('aria-describedby', helpId);
    host.appendChild(canvas);
    if (!webgl2Available()) { setFatal('WebGL 2 is required to display the scans and is not available in this browser.'); return () => canvas.remove(); }
    const onLost = (e: Event) => { e.preventDefault(); setFatal('The graphics context was lost. Reload the page to continue.'); };
    canvas.addEventListener('webglcontextlost', onLost);
    let dead = false;
    let nv: Niivue | null = null;
    const isFirst = live === 0;
    live++;
    if (isFirst) { firstImageShown = false; firstImage = new Promise<void>((r) => { announceFirstImage = r; }); }
    void inTurn(async () => {
      if (dead) return;
      try {
        const { Niivue } = await preloadViewer();
        if (dead) return;
        nv = new Niivue({
          backColor: [0, 0, 0, 1], crosshairColor: [1, 1, 1, 0.55], crosshairWidth: 0.4, crosshairGap: 14,
          isColorbar: false, isRuler: false, isOrientCube: false, show3Dcrosshair: false,
          dragAndDropEnabled: false, loadingText: '', logLevel: 'error', textHeight: 0.035,
          isCornerOrientationText: true, // an option: calling setCornerOrientationText() re-uploads every layer to the GPU
        } as ConstructorParameters<typeof Niivue>[0]);
        nvRef.current = nv;
        if (import.meta.env.DEV) ((window as unknown as { __nvs?: Niivue[] }).__nvs ??= []).push(nv);
        if (PROFILING) profile(nv);
        nv.onLocationChange = (d: unknown) => {
          const loc = d as { mm?: ArrayLike<number>; vox?: ArrayLike<number> };
          if (!loc?.mm || !loc.vox) return;
          locCb.current?.({ vox: [loc.vox[0], loc.vox[1], loc.vox[2]], mm: [loc.mm[0], loc.mm[1], loc.mm[2]] });
        };
        perfMark('viewer:attach-start');
        await nv.attachToCanvas(canvas);
        perfMark('viewer:attached');
        if (!dead) { setReady(true); onReady?.(nv); }
      } catch (e) { if (!dead) setFatal(String(e)); }
    }, !isFirst, () => dead);
    return () => {
      dead = true;
      live--;
      canvas.removeEventListener('webglcontextlost', onLost);
      if (nv) {
        // release the GPU resources now rather than waiting for garbage collection
        try { nv.cleanup(); } catch { /* ignore */ }
        try { (nv.gl as WebGL2RenderingContext | undefined)?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* ignore */ }
      }
      canvas.remove();
      nvRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When the panel changes shape the canvas is resized by NiiVue's own observer; the framing (zoom to the brain) depends on the
  // canvas shape, so it is re-applied one frame after that, once per burst of size changes.
  useEffect(() => {
    const well = wellRef.current;
    if (!well || typeof ResizeObserver === 'undefined') return;
    let last = '';
    let frame = 0;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      const size = r ? `${Math.round(r.width)}x${Math.round(r.height)}` : '';
      if (size === last) return;
      const first = last === '';
      last = size;
      if (first) return; // the initial observation is not a change
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { const nv = nvRef.current; if (nv) resizeCb.current?.(nv); }); });
    });
    ro.observe(well);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); };
  }, []);

  // Touch gate: while `touchPage` is on, finger touches on the canvas are stopped before the viewer's own (non-passive)
  // listeners see them, so the browser scrolls the page natively. A tap still arrives as the usual emulated mouse click.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const stop = (e: Event) => { if (touchPageRef.current) e.stopPropagation(); };
    for (const t of TOUCH_EVENTS) host.addEventListener(t, stop, { capture: true, passive: true });
    return () => { for (const t of TOUCH_EVENTS) host.removeEventListener(t, stop, { capture: true }); };
  }, []);

  // Reconcile layers. Base image change => rebuild; overlay change => swap only that overlay.
  const sig = layers.map((l) => `${l.key}|${l.url}`).join(',');
  useEffect(() => {
    if (!ready) return;
    setBusy(true);
    const mine = ++generation.current;
    const current = () => mine === generation.current;
    chain.current = chain.current.then(async () => {
      const nv = nvRef.current;
      if (!nv || !current()) return; // a newer update is queued behind this one and will do the whole job
      const want = layersRef.current;
      const base = want.find((l) => l.kind === 'modality');
      const haveBase = nv.volumes.find((v) => tags.get(v)?.key === base?.key);
      const baseChanged = !!base && (!haveBase || tags.get(haveBase)!.url !== base.url);
      let keep: [number, number, number] | null = null;
      try { if (nv.volumes.length) keep = [...nv.scene.crosshairPos] as [number, number, number]; } catch { keep = null; }
      // NiiVue re-uploads every layer to the GPU on each add, reorder or opacity call (updateGLVolume, 40 to 90 ms each for a whole
      // head), so the work below is arranged to need as few refreshes as possible: the window and the opacity are set on the
      // image BEFORE it is added, and `dirty` records the only case where a refresh is still owed after the last add.
      let dirty = false;
      if (baseChanged) for (const v of [...nv.volumes]) { nv.removeVolume(v); dirty = true; }
      else for (const v of [...nv.volumes]) { const t = tags.get(v); const w = want.find((l) => l.key === t?.key); if (!w || w.url !== t!.url) { nv.removeVolume(v); dirty = true; } }
      for (const l of want) {
        if (nv.volumes.some((v) => tags.get(v)?.key === l.key)) continue;
        const vol = l.kind === 'modality'
          ? await sharedImage(l)
          : await timed(`niivue:read:${l.key}`, async () => (await preloadViewer()).NVImage.loadFromUrl({ url: l.url, name: l.fileName, colormap: 'gray', opacity: l.opacity }));
        if (!nvRef.current) return;
        // keep what was read only if it is still what the page wants (a newer selection may have replaced it meanwhile)
        const wanted = layersRef.current.find((x) => x.key === l.key);
        if (!wanted || wanted.url !== l.url) continue;
        if (l.kind === 'modality') stats().baseLoads++; else stats().overlayLoads++;
        tags.set(vol, { key: l.key, url: l.url });
        if (l.kind === 'overlay') vol.setColormapLabel(labelColorMap(l.colors ?? { 1: '#ffffff' }, l.names ?? ['', 'overlay']));
        // a fixed robust window (1st to 99.5th percentile of the signal) so every patient and sequence is readable; set on the
        // image after NiiVue has finished its own windowing and before it is shown, once per loaded MRI
        if (l.key === 'mri' && !windowed.has(vol)) {
          windowed.add(vol);
          const w = timedSync('window:intensity', () => intensityWindow((vol as unknown as { img: ArrayLike<number> }).img));
          if (w) { vol.cal_min = w.lo; vol.cal_max = w.hi; }
        }
        nv.addVolume(vol); // refreshes the GPU layers itself
        dirty = false;
      }
      want.forEach((l, i) => {
        const idx = nv.volumes.findIndex((v) => tags.get(v)?.key === l.key);
        if (idx >= 0 && idx !== i) { nv.setVolume(nv.volumes[idx], i); dirty = false; }
        const j = nv.volumes.findIndex((v) => tags.get(v)?.key === l.key);
        if (j >= 0 && nv.volumes[j].opacity !== l.opacity) { nv.volumes[j].opacity = l.opacity; dirty = true; }
      });
      nv.setSliceType(sliceTypeOf(nv, view));
      nv.setCrosshairWidth(crosshair ? 0.4 : 0);
      if (keep && baseChanged) { nv.scene.crosshairPos = keep as unknown as typeof nv.scene.crosshairPos; dirty = true; }
      if (dirty) nv.updateGLVolume(); else nv.drawScene();
      perfMark(`viewer:applied:${nv.volumes.length}`);
      if (nv.volumes.length > 0) imageShown();
      if (!current()) return;
      loadedCb.current?.(nv);
      setLayerError('');
      setBusy(false);
    }).catch((e: unknown) => {
      if (!current()) return; // an overtaken update failing (e.g. its blob URL was already replaced) is not an error
      setLayerError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, ready, attempt]);

  // cheap updates: opacity, view, outline, crosshair
  const opSig = layers.map((l) => `${l.key}:${l.opacity}`).join(',');
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;
    let changed = false;
    layers.forEach((l) => { const j = nv.volumes.findIndex((v) => tags.get(v)?.key === l.key); if (j >= 0 && nv.volumes[j].opacity !== l.opacity) { nv.volumes[j].opacity = l.opacity; changed = true; } });
    if (changed) nv.updateGLVolume(); // one refresh however many layers changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opSig, ready]);
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || !ready) return;
    nv.setSliceType(sliceTypeOf(nv, view));
    nv.setCrosshairWidth(crosshair ? 0.4 : 0);
  }, [view, crosshair, ready]);

  return (
    <div className="vp" ref={wellRef} data-touch={touchPage ? 'page' : 'scan'} onKeyDown={onKeyDown}>
      <div ref={hostRef} className="vp-host" />
      <span id={helpId} className="sr">{keyHelp ?? ''}</span>
      {fatal ? <div className="vp-overlay vp-error" role="alert">{fatal}</div> : children}
      {!fatal && layerError && (
        <div className="vp-overlay vp-error" role="alert">
          <span>Could not display this layer: {layerError}</span>
          <button className="pill on" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}
      {!fatal && !layerError && (!ready || busy || waiting) && <div className="vp-loading" role="status"><i />{!ready ? 'Starting viewer' : waiting ?? 'Loading'}</div>}
    </div>
  );
}
