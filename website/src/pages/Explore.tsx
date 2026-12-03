import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Niivue } from '@niivue/niivue';
import { fitBrainOn, moveCrosshair, setZoomOn, ViewerPanel, type PanelLayer, type PanelLocation, type PanelView } from '../components/ViewerPanel';
import { Segmented } from '../components/Segmented';
import { Info } from '../components/Info';
import { LabelHelp, ModelHelp, RegionHelp, ScoreHelp, SequenceHelp } from '../components/ExploreHelp';
import { cycleIndex, viewerKeyAction } from '../lib/keys';
import { CaseSession, fetchSource, SessionClosedError, type AnnotationBundle, type AnnotationMode, type Lesion, type ModalityBundle, type ModelBundle } from '../lib/session';
import { timedSync } from '../lib/perf';
import { useManifest } from '../lib/useManifest';
import { ANNOTATION_COLOR, ERROR_COLORS, LABEL_COLORS, PREDICTION_COLOR } from '../lib/colors';
import { displayOf, LABEL_TEXT, SEQUENCE_INFO, TARGET_LABELS_TEXT, TARGET_TEXT } from '../lib/models';
import { CASE_NOTES, caseTitle } from '../lib/caseNotes';
import { DEFAULT_GUIDE, DISPLAY, GUIDES, guideById, guideParams, navKey, resolveStart, sliceNumber, type Guide } from '../lib/guides';
import { voxelVolumeMm3 } from '../lib/metrics';
import type { CaseEntry } from '../lib/manifest';
import type { Affine } from '../lib/types';

const MODALITY_NAMES: Record<string, string> = { t1c: 'T1c', t1n: 'T1', t2w: 'T2', t2f: 'FLAIR' };
const MODALITY_ORDER = ['t1c', 't2f', 't1n', 't2w'];
/** Reading order of the four perspectives guide. */
const PERSPECTIVE_ORDER = ['t1n', 't1c', 't2w', 't2f'];
const VIEWS: { id: PanelView; label: string }[] = [{ id: 'axial', label: 'Axial' }, { id: 'coronal', label: 'Coronal' }, { id: 'sagittal', label: 'Sagittal' }, { id: 'render', label: '3D' }];
const KEY_HELP = 'Arrow keys or Page Up and Page Down change the slice, Shift steps by five, Home and End jump to the first and last slice. Square brackets jump to the previous or next annotated region.';
const RENDER_DEFAULT = { azimuth: 110, elevation: 10, scale: 1.25 };
const GENERIC_LINE = 'Switch models and sequences on the right to see where they agree with the expert outline.';

/** Voxel axis along which a plane's slices are stacked (works for any orientation of the affine). */
function axisForPlane(affine: Affine, plane: PanelView): number {
  const worldAxis = plane === 'axial' ? 2 : plane === 'coronal' ? 1 : 0;
  let best = 0;
  for (let a = 1; a < 3; a++) if (Math.abs(affine[worldAxis][a]) > Math.abs(affine[worldAxis][best])) best = a;
  return best;
}

/**
 * Runs an async loader when `deps` change. A value is only returned for the `scope` it was loaded under, so results of
 * the previous patient / model never leak into the next one; within one scope the previous value stays until replaced.
 * An answer that arrives after its request was replaced (or after the case was closed) is dropped.
 */
function useLazy<T>(factory: (() => Promise<T>) | null, deps: unknown[], scope: string): { value: T | null; error: string | null; loading: boolean } {
  const [state, setState] = useState<{ value: T | null; error: string | null; loading: boolean; scope: string }>({ value: null, error: null, loading: !!factory, scope });
  useEffect(() => {
    if (!factory) { setState({ value: null, error: null, loading: false, scope }); return; }
    let cancelled = false;
    setState((s) => ({ value: s.scope === scope ? s.value : null, error: null, loading: true, scope }));
    factory().then((v) => { if (!cancelled) setState({ value: v, error: null, loading: false, scope }); })
      .catch((e: unknown) => {
        if (cancelled || e instanceof SessionClosedError) return;
        setState({ value: null, error: e instanceof Error ? e.message : String(e), loading: false, scope });
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const current = state.scope === scope;
  return { value: current ? state.value : null, error: current ? state.error : null, loading: current ? state.loading : !!factory };
}

const dist = (a: [number, number, number], b: [number, number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const compact = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const fmt3 = (x: number) => x.toFixed(3);
const PARTITION_LABEL = { val: 'Validation example', train: 'Training-partition pilot', test: 'Held-out test case', synthetic: 'Synthetic (development only)' } as const;

function ErrorLine({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="vp-overlay vp-error" role="alert">
      <span>{message}</span>
      <button className="pill on" onClick={onRetry}>Try again</button>
    </div>
  );
}

export function Explore() {
  const manifest = useManifest();
  const [params, setParams] = useSearchParams();
  const entries = useMemo(() => (manifest.state === 'ready' ? manifest.manifest.cases : []), [manifest]);
  const entry: CaseEntry | undefined = entries.find((c) => c.id === (params.get('case') ?? DEFAULT_GUIDE.caseId)) ?? entries[0];

  const defaultModel = (e: CaseEntry | undefined) => e?.models.find((m) => m.id === 'proposed' && m.path)?.id ?? e?.models.find((m) => m.path && displayOf(m.id).group !== 'ensemble')?.id ?? e?.models.find((m) => m.path)?.id ?? '';
  /** The visitor's preferred model survives patient changes: it is only replaced when this patient has no such prediction. */
  const askedModel = params.get('model');
  const askedOk = !!entry?.models.some((m) => m.id === askedModel && m.path);
  const modelId = askedOk ? askedModel! : defaultModel(entry);
  const fellBack = !!askedModel && !askedOk && !!entry;

  // sequence, view, error map and guide live in the address, so a pasted or shared link always shows exactly what it says
  const modalityKey = params.get('mri') ?? DEFAULT_GUIDE.mri;
  const view: PanelView = VIEWS.some((v) => v.id === params.get('view')) ? (params.get('view') as PanelView) : 'axial';
  const errorMap = params.get('err') === '1';
  const guide: Guide | undefined = guideById(params.get('guide'));
  const patchParams = (change: (p: URLSearchParams) => void) => { const p = new URLSearchParams(params); change(p); setParams(p, { replace: true }); };
  const setModalityKey = (k: string) => patchParams((p) => p.set('mri', k));
  // changing the plane always returns to the whole-brain framing: a zoom that suits one plane crops another
  const setView = (v: PanelView) => { zoomState.current = { zoom: null, at: zoomState.current.at }; setFocused(false); patchParams((p) => (v === 'axial' ? p.delete('view') : p.set('view', v))); };
  const setErrorMap = (on: boolean) => patchParams((p) => (on ? p.set('err', '1') : p.delete('err')));
  const [showAnn, setShowAnn] = useState(true);
  const [showPred, setShowPred] = useState(true);
  const [subregions, setSubregions] = useState(false);
  const [opAnn, setOpAnn] = useState<number>(DISPLAY.fillOpacity);
  const [opPred, setOpPred] = useState<number>(DISPLAY.fillOpacity);
  const [outline, setOutline] = useState(false);
  const [crosshair, setCrosshair] = useState<boolean>(DISPLAY.crosshair);
  /** touch screens only: does a one-finger drag on a scan move the scan (true) or scroll the page (false, the default)? */
  const [touchScan, setTouchScan] = useState(false);
  // the Display panel closes on a press anywhere outside it (it covers part of the page on small screens)
  useEffect(() => {
    const onDown = (e: PointerEvent) => document.querySelectorAll<HTMLDetailsElement>('.adv[open]').forEach((d) => { if (!d.contains(e.target as Node)) d.open = false; });
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);
  const [vox, setVox] = useState<[number, number, number] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [jump, setJump] = useState(0);
  const retry = () => setAttempt((n) => n + 1);

  // ---- session (one per open case) ---------------------------------------------------------------------------
  const [session, setSession] = useState<CaseSession | null>(null);
  const desired = useRef<[number, number, number] | null>(null);
  /** zoom === null means 'whole brain'; a number is a deliberate focus on `at` */
  const zoomState = useRef<{ zoom: number | null; at: [number, number, number] }>({ zoom: null, at: [0, 0, 0] });
  const [focused, setFocused] = useState(false);
  const [regionFilter, setRegionFilter] = useState<'all' | 'small' | 'missed'>('all');
  const [activeRegion, setActiveRegion] = useState<number | null>(null);
  useEffect(() => {
    if (!entry) return;
    const s = new CaseSession(entry, fetchSource);
    setSession(s);
    // everything tied to the previous patient's coordinates is dropped with it
    setVox(null); desired.current = null;
    zoomState.current = { zoom: null, at: [0, 0, 0] }; setFocused(false);
    setRegionFilter('all'); setActiveRegion(null);
    // downloads for the patient being left stop now; decoded data stays valid for a moment so a viewer still reading it can finish
    return () => { s.cancel(); window.setTimeout(() => s.dispose(), 2000); };
  }, [entry?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const modKey = entry?.modalities.some((m) => m.key === modalityKey) ? modalityKey : (MODALITY_ORDER.find((k) => entry?.modalities.some((m) => m.key === k)) ?? entry?.modalities[0]?.key ?? '');

  const sid = session ? session.entry.id + ':' + (entry?.id === session.entry.id ? 'ok' : 'old') : '';
  const ann = useLazy<AnnotationBundle>(session ? () => session.annotation() : null, [session, attempt], sid);
  const modality = useLazy<ModalityBundle>(session && modKey ? () => session.selectModality(modKey) : null, [session, modKey, attempt], sid);
  const model = useLazy<ModelBundle>(session && modelId ? () => session.model(modelId) : null, [session, modelId, attempt], `${sid}/${modelId}`);
  const modelOk = model.value?.status === 'ok' ? model.value : null;
  const target = modelOk?.entry.target ?? 'whole';
  const annMode: AnnotationMode = target === 'core' ? 'core' : subregions ? 'multi' : 'whole';
  const annUrl = useLazy<string>(session && ann.value ? () => session.annotationUrl(annMode, outline) : null, [session, ann.value, annMode, outline, attempt], sid);
  const predUrl = useLazy<string>(session && modelOk && !errorMap ? () => session.predictionUrl(modelId, outline) : null, [session, modelOk, modelId, errorMap, outline, attempt], `${sid}/${modelId}`);
  const errUrl = useLazy<string>(session && modelOk && errorMap ? () => session.errorUrl(modelId) : null, [session, modelOk, modelId, errorMap, attempt], `${sid}/${modelId}`);
  const lesionsQ = useLazy<Lesion[]>(session && ann.value ? () => session.lesions(target) : null, [session, ann.value, target, attempt], `${sid}/${target}`);
  const lesions = useMemo(() => lesionsQ.value ?? [], [lesionsQ.value]);

  // ---- crosshair: one desired position shared by both panels, re-applied after any reload ---------------------
  const nvs = useRef<{ left?: Niivue; right?: Niivue }>({});
  const affine = ann.value?.affine;
  const applyTo = useCallback((nv: Niivue | undefined) => {
    if (!nv || !affine || !desired.current) return;
    try {
      timedSync('explore:applyTo', () => {
        moveCrosshair(nv, affine, desired.current!);
        const z = zoomState.current;
        if (view === 'render') setZoomOn(nv, affine, z.at, 1);
        else if (z.zoom === null) fitBrainOn(nv, affine, view);
        else setZoomOn(nv, affine, z.at, z.zoom);
      });
    } catch { /* volume not ready yet */ }
  }, [affine, view]);
  /** Jump to a voxel. `zoom` (optional): a number focuses both panels on it, null frames the whole brain, undefined keeps the framing. */
  const goTo = useCallback((v: [number, number, number], zoom?: number | null) => {
    desired.current = v; setVox(v);
    if (zoom !== undefined) { zoomState.current = { zoom, at: v }; setFocused(zoom !== null); }
    applyTo(nvs.current.left); applyTo(nvs.current.right);
  }, [applyTo]);
  useEffect(() => { applyTo(nvs.current.left); applyTo(nvs.current.right); }, [view, applyTo]);
  // the 3D size is set whenever the 3D view is chosen, the patient's geometry arrives, or a viewer finishes starting (whichever is last)
  const [viewersReady, setViewersReady] = useState(0);
  useEffect(() => {
    if (view !== 'render') return;
    for (const nv of [nvs.current.left, nvs.current.right]) { try { if (nv) { nv.scene.volScaleMultiplier = RENDER_DEFAULT.scale; nv.drawScene(); } } catch { /* not ready */ } }
  }, [view, affine, viewersReady]);
  const onLocation = useCallback((l: PanelLocation) => {
    const v: [number, number, number] = [Math.round(l.vox[0]), Math.round(l.vox[1]), Math.round(l.vox[2])];
    desired.current = v; setVox(v);
  }, []);
  const onReady = (side: 'left' | 'right') => (nv: Niivue) => {
    nvs.current[side] = nv;
    setViewersReady((n) => n + 1);
    const { left, right } = nvs.current;
    if (left && right) { left.broadcastTo(right, { '2d': true, '3d': true }); right.broadcastTo(left, { '2d': true, '3d': true }); }
  };
  const resetRender = () => {
    for (const nv of [nvs.current.left, nvs.current.right]) {
      try { if (!nv) continue; nv.setRenderAzimuthElevation(RENDER_DEFAULT.azimuth, RENDER_DEFAULT.elevation); nv.scene.volScaleMultiplier = RENDER_DEFAULT.scale; nv.drawScene(); } catch { /* not ready */ }
    }
  };

  // Go where the address says: on opening, on every new patient, on a new address position or zoom, and again whenever a
  // guide is chosen (even for the patient already on screen). Only regions loaded for THIS patient are used.
  const key = entry ? navKey(params, entry.id, jump) : '';
  const appliedNav = useRef('');
  useEffect(() => {
    if (!entry || !session || session.entry.id !== entry.id || !ann.value || !lesionsQ.value || appliedNav.current === key) return;
    const { start, zoom } = resolveStart(params, entry.id, lesionsQ.value);
    if (start) { appliedNav.current = key; goTo(start, zoom); }
  }, [entry, session, ann.value, lesionsQ.value, goTo, params, key]);

  // ---- layers -------------------------------------------------------------------------------------------------
  const base: PanelLayer[] = modality.value ? [{ key: `mri`, url: modality.value.url, fileName: modality.value.fileName, kind: 'modality', opacity: 1 }] : [];
  const multi = annMode === 'multi';
  const leftLayers: PanelLayer[] = [...base, ...(annUrl.value && modality.value ? [{
    key: 'annotation', url: annUrl.value, fileName: 'annotation.nii', kind: 'overlay' as const, opacity: showAnn ? (outline ? 0.95 : opAnn) : 0,
    colors: multi ? { 1: LABEL_COLORS[1].hex, 2: LABEL_COLORS[2].hex, 3: LABEL_COLORS[3].hex } : { 1: ANNOTATION_COLOR }, names: ['', 'annotation', 'edema', 'enhancing'],
  }] : [])];
  const rightOverlay: PanelLayer | null = modality.value
    ? errorMap && errUrl.value ? { key: 'error', url: errUrl.value, fileName: 'error.nii', kind: 'overlay', opacity: showPred ? Math.max(opPred, 0.6) : 0, colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, names: ['', 'correct', 'extra', 'missed'] }
      : !errorMap && predUrl.value ? { key: 'prediction', url: predUrl.value, fileName: 'prediction.nii', kind: 'overlay', opacity: showPred ? (outline ? 0.95 : opPred) : 0, colors: { 1: PREDICTION_COLOR }, names: ['', 'prediction'] }
        : null
    : null;
  const rightLayers: PanelLayer[] = [...base, ...(rightOverlay ? [rightOverlay] : [])];

  // ---- slice stepping (only while a viewer has focus) -----------------------------------------------------------
  const axis = affine ? axisForPlane(affine, view === 'render' ? 'axial' : view) : 2;
  const nSlices = ann.value ? ann.value.dims[axis] : 1;
  const slice = vox ? vox[axis] : 0;
  const setSlice = (n: number) => { if (!vox) return; const v: [number, number, number] = [...vox]; v[axis] = Math.max(0, Math.min(nSlices - 1, n)); goTo(v); };

  // ---- annotated regions: navigation -----------------------------------------------------------------------------
  const covered = modelOk?.coverage;
  useEffect(() => { setActiveRegion(null); }, [target]);
  const visible = lesions.filter((l) => regionFilter === 'all' || (regionFilter === 'small' ? l.small : !covered?.regions[l.label - 1]?.covered));
  const numberOf = (l: Lesion) => lesions.indexOf(l) + 1;
  const nMissed = lesions.filter((l) => !covered?.regions[l.label - 1]?.covered).length;
  const jumpTo = (l: Lesion) => { setActiveRegion(l.label); goTo(l.voxel, l.small ? 4 : l.size < 3000 ? DISPLAY.focusZoom : null); };
  /** Focus on the selected region, else the region nearest the crosshair, else the crosshair itself. */
  const focusLesion = () => {
    if (!vox) return;
    const here = lesions.find((l) => l.label === activeRegion) ?? [...lesions].sort((a, b) => dist(a.voxel, vox) - dist(b.voxel, vox))[0];
    if (here) { setActiveRegion(here.label); goTo(here.voxel, here.small ? 4 : DISPLAY.focusZoom); } else goTo(vox, DISPLAY.focusZoom);
  };
  const stepRegion = (dir: 1 | -1) => {
    if (!visible.length) return;
    jumpTo(visible[cycleIndex(visible.length, visible.findIndex((l) => l.label === activeRegion), dir)]);
  };

  const onViewerKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const act = viewerKeyAction(e, view !== 'render' && !!vox);
    if (!act) return;
    e.preventDefault();
    if (act.kind === 'region') stepRegion(act.dir);
    else if (act.kind === 'step') setSlice(slice + act.delta);
    else setSlice(act.to === 'first' ? 0 : nSlices - 1);
  };

  // ---- guides -----------------------------------------------------------------------------------------------------
  const openGuide = (g: Guide) => { setParams(guideParams(g, params), { replace: true }); setJump((n) => n + 1); };
  const setParam = (k: string, v: string) => patchParams((p) => {
    p.set(k, v);
    if (k === 'case') { p.delete('at'); p.delete('zoom'); p.delete('guide'); }
  });
  const nextPerspective = () => { const i = PERSPECTIVE_ORDER.indexOf(modKey); setModalityKey(PERSPECTIVE_ORDER[(i + 1) % PERSPECTIVE_ORDER.length]); };

  // ---- text ---------------------------------------------------------------------------------------------------
  const anns = ann.value;
  const wholeVox = anns ? anns.counts[1] + anns.counts[2] + anns.counts[3] : 0;
  const nSmall = lesions.filter((l) => l.small).length;
  const mmPerVoxel = affine ? voxelVolumeMm3(affine) : 1;

  if (manifest.state === 'loading') return <div className="explore-empty" role="status">Loading…</div>;
  if (manifest.state !== 'ready' || !entry) {
    return (
      <div className="explore-empty" role="alert">
        <h1>{manifest.state === 'invalid' ? 'The scan list is not valid' : 'The scans are not part of this build'}</h1>
        {manifest.state === 'invalid'
          ? <p>The local data manifest failed validation, so nothing was loaded. Check the export against the documented schema.</p>
          : <>
              <p>Explore shows real patient MRI. This build does not include any scans (the public demonstration includes eight published cases; the full local export stays on an authorized machine). The Results and About pages work without them.</p>
              <p className="muted">To use Explore on an authorized machine, place the exported case folder in <code>website/public/data/real/</code> and run the local viewer (see the README).</p>
              <button className="pill on" onClick={manifest.retry}>Check again</button>
            </>}
      </div>
    );
  }

  const sel = displayOf(modelId, model.value?.entry.name);
  const primary = entry.models.filter((m) => displayOf(m.id, m.name).group === 'primary');
  const others = entry.models.filter((m) => displayOf(m.id, m.name).group !== 'primary');
  const othersSelected = others.some((m) => m.id === modelId);
  const caseIndex = entries.findIndex((c) => c.id === entry.id);
  const note = CASE_NOTES[entry.id]?.note;
  const partitionNote = entry.partition === 'val'
    ? 'A validation patient, shown to illustrate behaviour. The held-out test results are on the Results page.'
    : entry.partition === 'train'
      ? 'A training-partition patient used for the external-model comparison. Not a held-out result.'
      : 'A held-out test patient.';
  const valEntries = entries.map((c, i) => ({ c, i })).filter((x) => x.c.partition === 'val');
  const trainEntries = entries.map((c, i) => ({ c, i })).filter((x) => x.c.partition !== 'val');
  const leftError = ann.error ?? modality.error ?? annUrl.error;
  const rightError = modality.error ?? model.error ?? predUrl.error ?? errUrl.error;
  const goCase = (d: number) => setParam('case', entries[(caseIndex + d + entries.length) % entries.length].id);
  const heading = guide ? guide.heading : DEFAULT_GUIDE.heading;
  const line = guide ? guide.story : entry.id === DEFAULT_GUIDE.caseId ? DEFAULT_GUIDE.story : GENERIC_LINE;

  return (
    <div className="explore">
      <div className="stage">
        <div className="stage-text">
          <h1>{heading}</h1>
          <p aria-live="polite">
            {line}
            {guide?.id === 'perspectives' && <button type="button" className="text-btn" onClick={nextPerspective}>Next sequence <span aria-hidden="true">›</span></button>}
          </p>
        </div>
        <div className="guides" role="group" aria-label="Guided views">
          {GUIDES.map((g) => (
            <button key={g.id} type="button" className={`guide-btn ${guide?.id === g.id ? 'on' : ''}`} aria-pressed={guide?.id === g.id} onClick={() => openGuide(g)}
              title={`Patient ${entries.findIndex((c) => c.id === g.caseId) + 1}, slice ${sliceNumber(g.at)}`}>{g.label}</button>
          ))}
        </div>
      </div>

      <div className="toolbar">
        <div className="tb-group case-picker">
          <label className="tb-label" htmlFor="case-select">Patient</label>
          <button className="step step-prev" aria-label="Previous patient" onClick={() => goCase(-1)}>‹</button>
          <select id="case-select" value={entry.id} onChange={(e) => setParam('case', e.target.value)}>
            <optgroup label="Validation examples">{valEntries.map(({ c, i }) => <option key={c.id} value={c.id}>{i + 1} · {caseTitle(c.id, c.description)}</option>)}</optgroup>
            {trainEntries.length > 0 && <optgroup label="Training-partition pilots">{trainEntries.map(({ c, i }) => <option key={c.id} value={c.id}>{i + 1} · {caseTitle(c.id, c.description)}</option>)}</optgroup>}
          </select>
          <button className="step step-next" aria-label="Next patient" onClick={() => goCase(1)}>›</button>
          <span className={`partition ${entry.partition}`}>{PARTITION_LABEL[entry.partition]}</span>
        </div>
        <div className="tb-group"><span className="tb-label" id="mri-label">MRI</span>
          <Segmented label="MRI sequence" value={modKey} onChange={setModalityKey} options={[...entry.modalities].sort((a, b) => MODALITY_ORDER.indexOf(a.key) - MODALITY_ORDER.indexOf(b.key)).map((m) => ({ id: m.key, label: MODALITY_NAMES[m.key] ?? m.label, title: SEQUENCE_INFO[m.key]?.name }))} />
          <Info label="the MRI sequences"><SequenceHelp /></Info>
        </div>
        <div className="tb-group"><span className="tb-label">View</span>
          <Segmented label="View" value={view} onChange={setView} options={VIEWS.map((v) => ({ id: v.id, label: v.label }))} />
        </div>
      </div>

      <div className="viewer-block">
      <div className="panels">
        <section className="panel" aria-label="MRI with expert annotation">
          <header className="panel-head">
            <div className="ph-row">
              <div className="panel-title"><i className="swatch" style={{ background: multi ? LABEL_COLORS[3].hex : ANNOTATION_COLOR }} />Expert annotation<Info label="the annotation labels"><LabelHelp /></Info></div>
              <div className="panel-tools"><button className={`pill toggle ${showAnn ? 'on' : ''}`} aria-pressed={showAnn} onClick={() => setShowAnn(!showAnn)}>{showAnn ? 'Shown' : 'Hidden'}</button></div>
            </div>
            <div className="ph-sub">{multi ? 'Annotation labels, coloured by class' : `${target === 'core' ? 'Tumor core' : 'Whole tumor'}: ${TARGET_LABELS_TEXT[target]}`}</div>
          </header>
          <ViewerPanel label="MRI with expert annotation" layers={leftLayers} view={view} crosshair={crosshair} keyHelp={KEY_HELP} onKeyDown={onViewerKey}
            onReady={onReady('left')} onLocation={onLocation} onLoaded={(nv) => applyTo(nv)} onResize={(nv) => applyTo(nv)} touchPage={!touchScan}
            waiting={ann.loading || modality.loading || annUrl.loading ? (modality.loading ? `Loading ${MODALITY_NAMES[modKey] ?? 'MRI'}` : 'Loading annotation') : undefined}>
            {leftError && <ErrorLine message={leftError} onRetry={retry} />}
            {multi && <div className="vp-legend">{([1, 2, 3] as const).map((l) => <span key={l}><i style={{ background: LABEL_COLORS[l].hex }} />{l} {LABEL_TEXT[l]}</span>)}</div>}
            {!multi && showAnn && <div className="vp-legend"><span><i style={{ background: ANNOTATION_COLOR }} />Expert annotation</span></div>}
          </ViewerPanel>
        </section>

        <section className="panel" aria-label="MRI with model prediction">
          <header className="panel-head">
            <div className="ph-row">
              <div className="panel-title when-narrow"><i className="swatch" style={{ background: errorMap ? ERROR_COLORS[1].hex : PREDICTION_COLOR }} />Model prediction</div>
              <div className="models">
                {primary.length > 0 && (
                  <Segmented label="Primary model" value={primary.some((m) => m.id === modelId) ? modelId : ''} onChange={(id) => setParam('model', id)}
                    options={primary.map((m) => ({ id: m.id, label: displayOf(m.id, m.name).tab, disabled: !m.path, title: displayOf(m.id, m.name).name + (m.path ? '' : ' (not available)') }))} />
                )}
                {others.length > 0 && (
                  <label className="model-select"><span className="sr">{primary.length ? 'Other models' : 'Model'}</span>
                    <select className={othersSelected ? 'picked' : ''} value={othersSelected ? modelId : ''} aria-label={primary.length ? 'Other models' : 'Model'} onChange={(e) => e.target.value && setParam('model', e.target.value)}>
                      {!othersSelected && <option value="" disabled>{primary.length ? 'More' : 'Choose a model…'}</option>}
                      {others.map((m) => <option key={m.id} value={m.id} disabled={!m.path}>{displayOf(m.id, m.name).name}{!m.path ? ' (not available)' : ''}</option>)}
                    </select>
                  </label>
                )}
                              </div>
              <div className="panel-tools"><button className={`pill toggle ${showPred ? 'on' : ''}`} aria-pressed={showPred} onClick={() => setShowPred(!showPred)}>{showPred ? 'Shown' : 'Hidden'}</button></div>
            </div>
            <div className="ph-sub">
              <span className="predicts"><i className="swatch sm" style={{ background: errorMap ? ERROR_COLORS[1].hex : PREDICTION_COLOR }} />Predicts <b>{TARGET_TEXT[target]}</b><Info label="the models"><ModelHelp /></Info></span>
              {modelOk?.metrics && (
                <span className="score" title={`Overlap with the expert ${TARGET_TEXT[target]}, computed over every slice of the 3D scan`}>
                  <b>Dice {fmt3(modelOk.metrics.dice)}</b> · IoU {fmt3(modelOk.metrics.iou)} <em>whole volume</em><Info label="Dice and IoU" align="end"><ScoreHelp /></Info>
                </span>
              )}
            </div>
          </header>
          <ViewerPanel label="MRI with model prediction" layers={rightLayers} view={view} crosshair={crosshair} keyHelp={KEY_HELP} onKeyDown={onViewerKey}
            onReady={onReady('right')} onLocation={onLocation} onLoaded={(nv) => applyTo(nv)} onResize={(nv) => applyTo(nv)} touchPage={!touchScan}
            waiting={modality.loading ? `Loading ${MODALITY_NAMES[modKey] ?? 'MRI'}` : model.loading || predUrl.loading || errUrl.loading ? 'Loading prediction' : undefined}>
            {model.value && model.value.status !== 'ok' && (
              <div className="vp-overlay vp-note" role="status"><b>{sel.name}</b><span>{model.value.status === 'unavailable' ? 'No prediction was exported for this patient. It is not shown as a score.' : model.value.reason}</span></div>
            )}
            {rightError && <ErrorLine message={rightError} onRetry={retry} />}
            {errorMap && modelOk && (
              <div className="vp-legend stack">
                {([1, 2, 3] as const).map((k) => <span key={k}><i style={{ background: ERROR_COLORS[k].hex }} /><b>{ERROR_COLORS[k].name}</b><span className="lg-hint"> {ERROR_COLORS[k].formal}: {ERROR_COLORS[k].hint}</span></span>)}
              </div>
            )}
            {!errorMap && modelOk && showPred && <div className="vp-legend"><span><i style={{ background: PREDICTION_COLOR }} />Model prediction</span></div>}
          </ViewerPanel>
        </section>
      </div>

      <div className="controls">
        <div className="slice">
          {view === 'render'
            ? <><span className="tb-label">3D</span><span className="hint"><span className="hint-pointer">Drag to rotate, scroll to zoom. </span><span className="hint-touch">Set Touch drag to Moves scan, then drag to rotate. </span>Both views turn together.</span><button className="pill on" onClick={resetRender}>Reset view</button></>
            : <>
                <label htmlFor="slice" className="tb-label">Slice</label>
                <input id="slice" type="range" min={0} max={Math.max(0, nSlices - 1)} value={Math.min(slice, nSlices - 1)} disabled={!vox}
                  onChange={(e) => setSlice(+e.target.value)} aria-label={`${view} slice`} aria-valuetext={`slice ${slice + 1} of ${nSlices}`} />
                <output className="mono">{`${slice + 1} / ${nSlices}`}</output>
              </>}
        </div>
        <div className="toggles">
          {view !== 'render' && vox && (
            <Segmented label="Framing" value={focused ? 'focus' : 'fit'} className="mini" onChange={(m) => (m === 'fit' ? goTo(vox, null) : focusLesion())}
              options={[{ id: 'fit', label: 'Whole brain', title: 'Show the complete slice' }, { id: 'focus', label: 'Focus lesion', title: 'Zoom in on the selected region, or the nearest one' }]} />
          )}
          <label className={`switch ${errorMap ? 'on' : ''} ${!modelOk ? 'off' : ''}`}><input type="checkbox" checked={errorMap} disabled={!modelOk} onChange={(e) => setErrorMap(e.target.checked)} />Error map</label>
          <div className="touch-pick"><span className="tb-label" id="touch-label">Touch drag</span>
            <Segmented label="Touch drag" value={touchScan ? 'scan' : 'page'} className="mini" onChange={(m) => setTouchScan(m === 'scan')}
              options={[{ id: 'page', label: 'Scrolls page', title: 'One-finger drags scroll the page; tap a scan to place the crosshair' }, { id: 'scan', label: 'Moves scan', title: 'One-finger drags move the crosshair or rotate the 3D view; pinch changes the slice' }]} />
          </div>
          <details className="adv" onKeyDown={(e) => { const d = e.currentTarget; if (e.key === 'Escape' && d.open) { d.open = false; d.querySelector('summary')?.focus(); } }}>
            <summary>Display</summary>
            <div className="adv-body">
              <label className="slider"><span>Annotation fill ({Math.round(opAnn * 100)}%)</span><input type="range" min={0.1} max={1} step={0.05} value={opAnn} onChange={(e) => setOpAnn(+e.target.value)} /></label>
              <label className="slider"><span>Prediction fill ({Math.round(opPred * 100)}%)</span><input type="range" min={0.1} max={1} step={0.05} value={opPred} onChange={(e) => setOpPred(+e.target.value)} /></label>
              <label className="check"><input type="checkbox" checked={outline} onChange={(e) => setOutline(e.target.checked)} />Outlines instead of fill</label>
              <label className="check"><input type="checkbox" checked={crosshair} onChange={(e) => setCrosshair(e.target.checked)} />Crosshair</label>
              <label className="check"><input type="checkbox" checked={subregions} disabled={target === 'core'} onChange={(e) => setSubregions(e.target.checked)} />Colour annotation labels (core, edema, enhancing)</label>
            </div>
          </details>
        </div>
      </div>
      </div>

      <div className="case-info">
        <div className="case-text">
          <p className="eyebrow">Patient {caseIndex + 1} of {entries.length} · {PARTITION_LABEL[entry.partition]}</p>
          <h2>{entry.description}</h2>
          {note && <p className="lede">{note}</p>}
          <p className="facts">
            {anns ? <>{lesions.length ? `${lesions.length} annotated ${target === 'core' ? 'core ' : ''}region${lesions.length === 1 ? '' : 's'}` : 'No annotated region'}{nSmall ? `, ${nSmall} small` : ''} · {compact(wholeVox)} annotated voxels{mmPerVoxel === 1 ? ' (1 mm³ each)' : ''}.</> : 'Reading the annotation…'}
          </p>
          {target === 'core' && <p className="muted">{sel.short} predicts the tumor core, so it is compared with the expert core (labels 1 and 3), not the whole tumor.</p>}
          {!(entry.partition === 'train' && note) && <p className="muted">{partitionNote}</p>}
          {model.value?.entry.note && entry.partition !== 'val' && target !== 'core' && <p className="muted">{model.value.entry.note}</p>}
          {fellBack && <p className="muted" role="status">{displayOf(askedModel!).name} has no prediction for this patient, so {sel.name} is shown.</p>}
        </div>

        <div className="lesions">
          <p className="eyebrow">Annotated regions<Info label="region detection"><RegionHelp /></Info></p>
          {lesions.length === 0 ? <p className="muted small">{lesionsQ.loading ? 'Finding regions…' : lesionsQ.error ? 'Could not list the regions.' : 'None in this patient.'}</p> : (
            <>
              <div className="region-summary">
                {covered ? (
                  <>
                    <p><b>{covered.nCovered} of {covered.nRegions} regions detected</b> by {sel.short}{covered.nSmall ? <span> · {covered.nSmallCovered} of {covered.nSmall} small</span> : null}</p>
                    <div className="coverbar" role="img" aria-label={`${covered.nCovered} of ${covered.nRegions} regions detected`}><i style={{ width: `${(covered.nCovered / covered.nRegions) * 100}%` }} /></div>
                    <p className="muted small">A region counts as detected when the model covers at least 5% of it. This counts regions, not voxels, and is separate from Dice.</p>
                  </>
                ) : <p><b>{lesions.length} annotated region{lesions.length === 1 ? '' : 's'}</b> in this patient</p>}
              </div>
              <div className="region-nav">
                <Segmented label="Show regions" value={regionFilter} onChange={setRegionFilter} className="mini"
                  options={[
                    { id: 'all', label: `All ${lesions.length}` },
                    { id: 'small', label: `Small ${nSmall}`, disabled: nSmall === 0, title: 'Fewer than 100 voxels' },
                    { id: 'missed', label: `Missed ${nMissed}`, disabled: !covered || nMissed === 0 },
                  ]} />
                <span className="stepper">
                  <button className="step" onClick={() => stepRegion(-1)} aria-label="Previous region" disabled={!visible.length}>‹</button>
                  <button className="step" onClick={() => stepRegion(1)} aria-label="Next region" disabled={!visible.length}>›</button>
                </span>
              </div>
              <ul className="region-list" aria-label="Annotated regions">
                {visible.map((l) => {
                  const r = covered?.regions[l.label - 1];
                  const pct = r ? (r.fraction * 100).toFixed(r.fraction < 0.1 ? 1 : 0) : null;
                  return (
                    <li key={l.label}>
                      <button className="region-row" aria-current={activeRegion === l.label ? 'true' : undefined} onClick={() => jumpTo(l)}
                        aria-label={`Region ${numberOf(l)}, ${l.size.toLocaleString('en-US')} voxels${l.small ? ', small' : ''}${r ? `, ${r.covered ? 'detected' : 'missed'} by ${sel.short}, ${pct}% of the region covered` : ''}. Jump to slice ${l.voxel[axis] + 1}.`}>
                        <span className="rr-main"><b>Region {numberOf(l)}</b>{l.small && <em>small</em>}<span>{l.size.toLocaleString('en-US')} voxels · slice {l.voxel[axis] + 1}</span></span>
                        {r && <span className={`rr-state ${r.covered ? 'hit' : 'miss'}`}><span><span aria-hidden="true">{r.covered ? '✓' : '✕'}</span> {r.covered ? 'Detected' : 'Missed'}</span><small>{pct}% covered</small></span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="muted small">Select a region to jump to it in both views. In a viewer, [ and ] step through them.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
