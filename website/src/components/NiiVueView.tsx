import { useEffect, useRef, useState } from 'react';
import { Niivue } from '@niivue/niivue';
import { labelColorMap } from '../lib/colors';

export type ViewKind = 'modality' | 'labels' | 'binary' | 'error';

export interface ViewLayer {
  /** stable id; changing urls reloads, changing only opacity does not */
  key: string;
  url: string;
  fileName: string;
  kind: ViewKind;
  opacity: number;
  /** colours for label-like layers (value -> hex) */
  colors?: Record<number, string>;
  names?: string[];
  window?: [number, number];
}

export type ViewLayout = 'multiplanar' | 'axial' | 'coronal' | 'sagittal';

export interface CursorInfo {
  mm: [number, number, number];
  vox: [number, number, number];
  values: { key: string; value: number }[];
}

interface Props {
  layers: ViewLayer[];
  layout: ViewLayout;
  height?: number;
  title?: string;
  onReady?: (nv: Niivue) => void;
  onCursor?: (info: CursorInfo) => void;
  showCrosshair?: boolean;
  orientationText?: boolean;
  /** if true, show a 3D render tile in multiplanar layout */
  showRender?: boolean;
}

const sliceTypeOf = (nv: Niivue, layout: ViewLayout) => ({
  multiplanar: nv.sliceTypeMultiplanar, axial: nv.sliceTypeAxial, coronal: nv.sliceTypeCoronal, sagittal: nv.sliceTypeSagittal,
}[layout]);

export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch { return false; }
}

/** NiiVue wrapper. All volumes come from same-origin blob: URLs; nothing leaves the browser. */
export function NiiVueView({ layers, layout, height = 440, title, onReady, onCursor, showCrosshair = true, orientationText = true, showRender = false }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const [status, setStatus] = useState<'init' | 'ready' | 'error'>('init');
  const [message, setMessage] = useState('');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (status !== 'init') return;
    const t = window.setTimeout(() => setSlow(true), 8000);
    return () => window.clearTimeout(t);
  }, [status]);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const cursorCb = useRef(onCursor);
  cursorCb.current = onCursor;

  // create once
  useEffect(() => {
    // The canvas is created here (not in JSX) so React StrictMode's mount/unmount/mount cycle never reuses a
    // canvas whose WebGL context was already released.
    const host = hostRef.current!;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', title ?? 'MRI viewer');
    host.appendChild(canvas);
    if (!webglAvailable()) { setStatus('error'); setMessage('WebGL 2 is not available in this browser, so the NiiVue viewer cannot start. The 2D canvas pages still work.'); return; }
    const nv = new Niivue({
      backColor: [0.043, 0.055, 0.082, 1],
      crosshairColor: [1, 1, 1, 0.55],
      crosshairWidth: 1,
      isColorbar: false,
      isRuler: false,
      isOrientCube: false,
      show3Dcrosshair: true,
      multiplanarShowRender: showRender ? 1 : 0,
      multiplanarLayout: 2, // 2x2 grid
      dragAndDropEnabled: false, // no loading of arbitrary dropped files; real data comes from /data/real only
      loadingText: 'Loading local volume...',
      logLevel: 'error',
    } as ConstructorParameters<typeof Niivue>[0]);
    nvRef.current = nv;
    if (import.meta.env.DEV) ((window as unknown as { __nvs?: Niivue[] }).__nvs ??= []).push(nv); // debugging aid, dev only
    nv.onLocationChange = (data: unknown) => {
      const d = data as { mm: ArrayLike<number>; vox: ArrayLike<number>; values: { value: number }[] };
      if (!d?.mm || !cursorCb.current) return;
      cursorCb.current({
        mm: [d.mm[0], d.mm[1], d.mm[2]], vox: [d.vox[0], d.vox[1], d.vox[2]],
        values: d.values.map((v, i) => ({ key: layersRef.current[i]?.key ?? String(i), value: v.value })),
      });
    };
    let dead = false;
    nv.attachToCanvas(canvas).then(() => { if (!dead) { setStatus('ready'); onReady?.(nv); } }).catch((e: unknown) => { if (!dead) { setStatus('error'); setMessage(String(e)); } });
    return () => {
      dead = true;
      try { nv.cleanup(); } catch { /* ignore */ }
      try { (nv.gl as WebGL2RenderingContext | undefined)?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* ignore */ }
      canvas.remove();
      nvRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // (re)load volumes when the set of urls changes
  const urlSig = layers.map((l) => `${l.key}|${l.url}`).join(',');
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || status !== 'ready') return;
    let cancelled = false;
    const keep = nv.volumes.length ? ([...nv.scene.crosshairPos] as [number, number, number]) : null;
    const list = layersRef.current.map((l) => {
      const base = { url: l.url, name: l.fileName, opacity: l.opacity };
      if (l.kind === 'modality') {
        return { ...base, colormap: 'gray', ...(l.window ? { cal_min: l.window[0], cal_max: l.window[1], trustCalMinMax: true } : {}) };
      }
      return { ...base, colormap: 'gray' };
    });
    nv.loadVolumes(list).then(() => {
      if (cancelled) return;
      // label-like layers: discrete colours, value 0 transparent
      layersRef.current.forEach((l, i) => {
        if (l.kind === 'modality') return;
        const colors = l.colors ?? { 1: '#ffffff' };
        nv.volumes[i].setColormapLabel(labelColorMap(colors, l.names ?? ['', ...Object.keys(colors)]));
      });
      nv.updateGLVolume();
      nv.setSliceType(sliceTypeOf(nv, layout));
      if (orientationText) nv.setCornerOrientationText(true);
      nv.setCrosshairWidth(showCrosshair ? 1 : 0);
      nv.setAtlasOutline(0);
      layersRef.current.forEach((l, i) => nv.setOpacity(i, l.opacity));
      if (keep) { nv.scene.crosshairPos = keep; nv.updateGLVolume(); }
    }).catch((e: unknown) => { if (!cancelled) { setStatus('error'); setMessage(String(e)); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSig, status]);

  // opacity / layout changes never reload
  const opSig = layers.map((l) => l.opacity).join(',');
  useEffect(() => {
    const nv = nvRef.current;
    if (!nv || status !== 'ready' || nv.volumes.length !== layers.length) return;
    layers.forEach((l, i) => nv.setOpacity(i, l.opacity));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opSig, status]);
  useEffect(() => {
    const nv = nvRef.current;
    if (nv && status === 'ready') nv.setSliceType(sliceTypeOf(nv, layout));
  }, [layout, status]);

  return (
    <div className="nv-wrap" style={{ height }}>
      {title && <div className="nv-title">{title}</div>}
      <div ref={hostRef} className="nv-host" />
      {status === 'init' && <div className="nv-msg">{slow ? 'The viewer is slow to start. If this persists, reload the page (browsers limit how many WebGL contexts can be open at once).' : 'Starting viewer...'}</div>}
      {status === 'error' && <div className="nv-msg nv-err" role="alert">{message}</div>}
    </div>
  );
}
