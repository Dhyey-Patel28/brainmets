import { useMemo, useRef, useState } from 'react';
import type { Niivue } from '@niivue/niivue';
import { CaseSelector } from '../components/CaseSelector';
import { NiiVueView, type CursorInfo, type ViewLayer, type ViewLayout } from '../components/NiiVueView';
import { Callout, Legend, PageHeader, SyntheticBanner } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { ERROR_COLORS, LABEL_COLORS, PREDICTION_COLOR } from '../lib/colors';
import { physicalVolumeMm3 } from '../lib/metrics';
import { voxelToWorld } from '../lib/alignment';
import { PHANTOM_LESIONS } from '../synthetic/phantom';
import { int } from '../lib/researchFull';

export function Explorer() {
  const { loaded, loading, error } = useCases();
  const [modality, setModality] = useState('t1c');
  const [layout, setLayout] = useState<ViewLayout>('multiplanar');
  const [modelId, setModelId] = useState('');
  const [opAnn, setOpAnn] = useState(0.55);
  const [opPred, setOpPred] = useState(0);
  const [opErr, setOpErr] = useState(0);
  const [cursor, setCursor] = useState<CursorInfo | null>(null);
  const nvRef = useRef<Niivue | null>(null);

  const model = loaded?.models.find((m) => m.entry.id === modelId && m.status === 'ok') ?? null;
  const mod = loaded?.modalities.find((m) => m.key === modality) ?? loaded?.modalities[0];

  const layers = useMemo<ViewLayer[]>(() => {
    if (!loaded || !mod) return [];
    const out: ViewLayer[] = [
      { key: 'mri', url: mod.url, fileName: mod.fileName, kind: 'modality', opacity: 1 },
      { key: 'annotation', url: loaded.annotationUrl, fileName: 'annotation.nii', kind: 'labels', opacity: opAnn,
        colors: { 1: LABEL_COLORS[1].hex, 2: LABEL_COLORS[2].hex, 3: LABEL_COLORS[3].hex }, names: ['', 'core', 'edema', 'enhancing'] },
    ];
    if (model?.predUrl && model.errorUrl) {
      out.push({ key: 'prediction', url: model.predUrl, fileName: 'prediction.nii', kind: 'binary', opacity: opPred, colors: { 1: PREDICTION_COLOR }, names: ['', 'prediction'] });
      out.push({ key: 'error', url: model.errorUrl, fileName: 'error.nii', kind: 'error', opacity: opErr,
        colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, names: ['', 'TP', 'FP', 'FN'] });
    }
    return out;
  }, [loaded, mod, model, opAnn, opPred, opErr]);

  const goTo = (vox: [number, number, number]) => {
    const nv = nvRef.current;
    if (!nv || !loaded) return;
    const mm = voxelToWorld(loaded.affine, vox);
    nv.scene.crosshairPos = nv.mm2frac([mm[0], mm[1], mm[2]] as unknown as Parameters<Niivue['mm2frac']>[0]) as unknown as typeof nv.scene.crosshairPos;
    nv.updateGLVolume();
  };

  const isSyn = loaded?.entry.origin === 'synthetic';
  const vox = (n: number) => `${int(n)} voxels · ${int(Math.round(physicalVolumeMm3(n, loaded!.affine)))} mm³`;

  return (
    <>
      <PageHeader title="MRI explorer" lead="Linked axial, coronal and sagittal views with a shared crosshair. Switch modality, overlay the annotation, a prediction or its error map, and set each opacity independently." />
      <CaseSelector />
      {isSyn && <SyntheticBanner />}
      {loading && <p className="muted">Loading and validating geometry…</p>}
      {error && <Callout kind="flag" title="Case rejected">{error}</Callout>}
      {loaded && (
        <div className="explorer">
          <div className="viewer-col">
            <NiiVueView layers={layers} layout={layout} height={560} showRender title={`${loaded.entry.id} · ${mod?.label}`}
              onReady={(nv) => { nvRef.current = nv; }} onCursor={setCursor} />
            <div className="viewer-foot">
              <Legend mode="all" />
              <span className="muted small">Scroll to change slice · click to move the crosshair · all three views stay in sync</span>
            </div>
            <div className="readout mono" aria-live="polite">
              {cursor ? (
                <>
                  <span>voxel ({cursor.vox.map((v) => Math.round(v)).join(', ')})</span>
                  <span>world mm ({cursor.mm.map((v) => v.toFixed(1)).join(', ')})</span>
                  {cursor.values.map((v) => <span key={v.key}>{v.key}: {Number.isInteger(v.value) ? v.value : v.value.toFixed(1)}</span>)}
                </>
              ) : <span className="muted">Click the image to read voxel values.</span>}
            </div>
          </div>
          <aside className="controls">
            <section>
              <h3>Modality</h3>
              <div className="seg" role="radiogroup" aria-label="MRI modality">
                {loaded.modalities.map((m) => (
                  <button key={m.key} role="radio" aria-checked={m.key === (mod?.key)} className={m.key === mod?.key ? 'on' : ''} onClick={() => setModality(m.key)}>{m.label}</button>
                ))}
              </div>
            </section>
            <section>
              <h3>Layout</h3>
              <div className="seg" role="radiogroup" aria-label="View layout">
                {(['multiplanar', 'axial', 'coronal', 'sagittal'] as ViewLayout[]).map((l) => (
                  <button key={l} role="radio" aria-checked={layout === l} className={layout === l ? 'on' : ''} onClick={() => setLayout(l)}>{l === 'multiplanar' ? 'All three' : l}</button>
                ))}
              </div>
            </section>
            <section>
              <h3>Overlays</h3>
              <label className="slider"><span><i className="dot" style={{ background: LABEL_COLORS[3].hex }} />Annotation</span>
                <input type="range" min={0} max={1} step={0.05} value={opAnn} onChange={(e) => setOpAnn(+e.target.value)} aria-label="Annotation opacity" /><output>{Math.round(opAnn * 100)}%</output></label>
              <label className="field"><span>Prediction / model</span>
                <select value={modelId} onChange={(e) => { setModelId(e.target.value); if (e.target.value) { setOpPred((p) => p || 0.5); } }} aria-label="Prediction model">
                  <option value="">None</option>
                  {loaded.models.map((m) => <option key={m.entry.id} value={m.entry.id} disabled={m.status !== 'ok'}>{m.entry.name}{m.status !== 'ok' ? ` — ${m.status}` : ''}</option>)}
                </select></label>
              <label className="slider"><span><i className="dot" style={{ background: PREDICTION_COLOR }} />Prediction</span>
                <input type="range" min={0} max={1} step={0.05} value={opPred} disabled={!model} onChange={(e) => setOpPred(+e.target.value)} aria-label="Prediction opacity" /><output>{Math.round(opPred * 100)}%</output></label>
              <label className="slider"><span><i className="dot" style={{ background: ERROR_COLORS[2].hex }} />TP / FP / FN</span>
                <input type="range" min={0} max={1} step={0.05} value={opErr} disabled={!model} onChange={(e) => setOpErr(+e.target.value)} aria-label="Error map opacity" /><output>{Math.round(opErr * 100)}%</output></label>
              {loaded.models.filter((m) => m.status !== 'ok').map((m) => <p key={m.entry.id} className="small flag-text">{m.entry.name}: {m.reason}</p>)}
            </section>
            {isSyn && (
              <section>
                <h3>Jump to lesion</h3>
                <div className="chips">
                  {PHANTOM_LESIONS.map((l) => <button key={l.name} className="chip" title={l.note} onClick={() => goTo(l.centre)}>{l.name}</button>)}
                </div>
              </section>
            )}
            {!isSyn && loaded.entry.suggestedWorldCoordinate && (
              <section><h3>Suggested location</h3>
                <button className="chip" onClick={() => {
                  const nv = nvRef.current; if (!nv) return;
                  nv.scene.crosshairPos = nv.mm2frac(loaded.entry.suggestedWorldCoordinate as unknown as Parameters<Niivue['mm2frac']>[0]) as unknown as typeof nv.scene.crosshairPos;
                  nv.updateGLVolume();
                }}>Go</button></section>
            )}
            <section>
              <h3>Annotation volumes</h3>
              <table className="compact"><tbody>
                {([1, 2, 3] as const).map((l) => <tr key={l}><th><i className="dot" style={{ background: LABEL_COLORS[l].hex }} />{LABEL_COLORS[l].name}</th><td className="mono">{vox(loaded.labelCounts[l])}</td></tr>)}
                <tr><th>Whole tumour (non-zero)</th><td className="mono">{vox(loaded.labelCounts[1] + loaded.labelCounts[2] + loaded.labelCounts[3])}</td></tr>
              </tbody></table>
              <p className="small muted">Physical volume = voxel count × |det(affine 3×3)| ({physicalVolumeMm3(1, loaded.affine).toFixed(2)} mm³/voxel), assuming millimetre units.</p>
            </section>
            {model?.metrics && (
              <section>
                <h3>Metrics: {model.entry.name}</h3>
                <table className="compact"><tbody>
                  <tr><th>Target</th><td>{model.entry.target} · {model.entry.metricDefinition}</td></tr>
                  <tr><th>Dice</th><td className="mono">{model.metrics.dice.toFixed(4)}</td></tr>
                  <tr><th>IoU</th><td className="mono">{model.metrics.iou.toFixed(4)}</td></tr>
                  <tr><th>TP / FP / FN</th><td className="mono">{int(model.metrics.tp)} / {int(model.metrics.fp)} / {int(model.metrics.fn)}</td></tr>
                  <tr><th>Regions ≥5% overlap</th><td className="mono">{model.coverage!.nCovered}/{model.coverage!.nRegions}</td></tr>
                  <tr><th>Small (&lt;100 vox) ≥5%</th><td className="mono">{model.coverage!.nSmallCovered}/{model.coverage!.nSmall}</td></tr>
                  <tr><th>Score grid</th><td>{model.entry.scoreGrid}</td></tr>
                  {model.entry.savedMetric && <tr><th>Saved notebook Dice</th><td className="mono">{model.entry.savedMetric.dice.toFixed(4)} <span className="muted small">({model.entry.savedMetric.source})</span></td></tr>}
                </tbody></table>
                {model.entry.note && <p className="small flag-text">{model.entry.note}</p>}
                <p className="small muted">Computed live in your browser from the loaded masks. Region coverage: 26-connected reference regions, ≥5% of the region overlapped (official definition).</p>
              </section>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
