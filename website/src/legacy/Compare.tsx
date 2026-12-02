import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Niivue } from '@niivue/niivue';
import { CaseSelector } from '../components/CaseSelector';
import { NiiVueView, type ViewLayer, type ViewLayout } from '../components/NiiVueView';
import { Callout, Legend, PageHeader, SyntheticBanner } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { ERROR_COLORS, LABEL_COLORS, PREDICTION_COLOR } from '../lib/colors';
import { int, fmt } from '../lib/researchFull';

type Mode = 'error' | 'prediction';

function Pane({ id, title, layers, layout, onReady, onGone }: { id: string; title: string; layers: ViewLayer[]; layout: ViewLayout; onReady: (id: string, nv: Niivue) => void; onGone: (id: string) => void }) {
  useEffect(() => () => onGone(id), [id, onGone]);
  return <NiiVueView layers={layers} layout={layout} height={320} title={title} onReady={(nv) => onReady(id, nv)} orientationText />;
}

export function Compare() {
  const { loaded, loading, error } = useCases();
  const [modality, setModality] = useState('t1c');
  const [layout, setLayout] = useState<ViewLayout>('axial');
  const [mode, setMode] = useState<Mode>('error');
  const [picked, setPicked] = useState<string[] | null>(null);
  const instances = useRef(new Map<string, Niivue>());
  const [version, setVersion] = useState(0);

  const okModels = useMemo(() => loaded?.models.filter((m) => m.status === 'ok') ?? [], [loaded]);
  const chosen = picked ?? okModels.map((m) => m.entry.id);
  const shown = okModels.filter((m) => chosen.includes(m.entry.id));
  const mod = loaded?.modalities.find((m) => m.key === modality) ?? loaded?.modalities[0];

  const rebroadcast = useCallback(() => {
    const all = [...instances.current.values()];
    all.forEach((nv) => { nv.broadcastTo(all.filter((o) => o !== nv), { '2d': true, '3d': true }); });
  }, []);
  const onReady = useCallback((id: string, nv: Niivue) => { instances.current.set(id, nv); setVersion((v) => v + 1); }, []);
  const onGone = useCallback((id: string) => { instances.current.delete(id); }, []);
  useEffect(() => { rebroadcast(); }, [version, rebroadcast]);

  const base = (): ViewLayer => ({ key: 'mri', url: mod!.url, fileName: mod!.fileName, kind: 'modality', opacity: 1 });
  const annLayer = (opacity: number): ViewLayer => ({ key: 'annotation', url: loaded!.annotationUrl, fileName: 'annotation.nii', kind: 'labels', opacity, colors: { 1: LABEL_COLORS[1].hex, 2: LABEL_COLORS[2].hex, 3: LABEL_COLORS[3].hex }, names: ['', 'core', 'edema', 'enhancing'] });

  return (
    <>
      <PageHeader title="Compare models side by side" lead="Every pane shows the same case, modality and slice position; moving the crosshair or slice in any pane moves all of them." />
      <CaseSelector />
      {loaded?.entry.origin === 'synthetic' && <SyntheticBanner />}
      {loading && <p className="muted">Loading…</p>}
      {error && <Callout kind="flag" title="Case rejected">{error}</Callout>}
      {loaded && mod && (
        <>
          <div className="toolbar">
            <div className="seg" role="radiogroup" aria-label="Modality">
              {loaded.modalities.map((m) => <button key={m.key} role="radio" aria-checked={m.key === mod.key} className={m.key === mod.key ? 'on' : ''} onClick={() => setModality(m.key)}>{m.label}</button>)}
            </div>
            <div className="seg" role="radiogroup" aria-label="Plane">
              {(['axial', 'coronal', 'sagittal'] as ViewLayout[]).map((l) => <button key={l} role="radio" aria-checked={layout === l} className={layout === l ? 'on' : ''} onClick={() => setLayout(l)}>{l}</button>)}
            </div>
            <div className="seg" role="radiogroup" aria-label="Overlay">
              <button role="radio" aria-checked={mode === 'error'} className={mode === 'error' ? 'on' : ''} onClick={() => setMode('error')}>TP / FP / FN</button>
              <button role="radio" aria-checked={mode === 'prediction'} className={mode === 'prediction' ? 'on' : ''} onClick={() => setMode('prediction')}>Prediction</button>
            </div>
            <Legend mode={mode === 'error' ? 'error' : 'annotation'} />
          </div>
          <div className="chips" role="group" aria-label="Models shown" style={{ margin: '0.6rem 0' }}>
            {okModels.map((m) => {
              const on = chosen.includes(m.entry.id);
              return <button key={m.entry.id} className={`chip ${on ? 'chip-on' : ''}`} aria-pressed={on} onClick={() => setPicked(on ? chosen.filter((c) => c !== m.entry.id) : [...chosen, m.entry.id])}>{on ? '✓ ' : ''}{m.entry.name}</button>;
            })}
          </div>
          <div className="compare-grid">
            <Pane id="ref" title="Reference annotation" layers={[base(), annLayer(0.6)]} layout={layout} onReady={onReady} onGone={onGone} />
            {shown.map((m) => (
              <Pane key={m.entry.id} id={m.entry.id} title={`${m.entry.name} · Dice ${fmt(m.metrics!.dice, 3)}`} layout={layout} onReady={onReady} onGone={onGone}
                layers={mode === 'error'
                  ? [base(), { key: 'error', url: m.errorUrl!, fileName: 'error.nii', kind: 'error', opacity: 0.7, colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, names: ['', 'TP', 'FP', 'FN'] }]
                  : [base(), annLayer(0.3), { key: 'prediction', url: m.predUrl!, fileName: 'prediction.nii', kind: 'binary', opacity: 0.55, colors: { 1: PREDICTION_COLOR }, names: ['', 'prediction'] }]} />
            ))}
          </div>
          {loaded.models.filter((m) => m.status !== 'ok').map((m) => <Callout key={m.entry.id} kind="warn" title={`${m.entry.name}: ${m.status}`}>{m.reason}</Callout>)}
          <h2>Scores for this case</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>Model</th><th>Notebook</th><th>Target</th><th>Score grid</th><th className="num">Dice</th><th className="num">IoU</th><th className="num">TP</th><th className="num">FP</th><th className="num">FN</th><th className="num">Regions ≥5%</th><th className="num">Small ≥5%</th></tr></thead>
            <tbody>
              {okModels.map((m) => (
                <tr key={m.entry.id}>
                  <td>{m.entry.name}{m.entry.note && <div className="small muted">{m.entry.note}</div>}</td>
                  <td>{m.entry.notebook}</td><td>{m.entry.target}</td><td>{m.entry.scoreGrid}{m.entry.threshold !== undefined ? ` · thr ${m.entry.threshold}` : ''}</td>
                  <td className="num">{fmt(m.metrics!.dice)}</td><td className="num">{fmt(m.metrics!.iou)}</td>
                  <td className="num">{int(m.metrics!.tp)}</td><td className="num">{int(m.metrics!.fp)}</td><td className="num">{int(m.metrics!.fn)}</td>
                  <td className="num">{m.coverage!.nCovered}/{m.coverage!.nRegions}</td><td className="num">{m.coverage!.nSmallCovered}/{m.coverage!.nSmall}</td>
                </tr>
              ))}
            </tbody></table></div>
          <p className="small muted">Computed in this browser from the loaded masks, on the grid shown. A binary whole-tumour prediction is never reinterpreted as edema or core: each model carries an explicit target. Missing predictions are “unavailable”, never zero.
            {loaded.entry.origin === 'synthetic' && ' These synthetic scores demonstrate the machinery only; the official four-model results are on the Results page.'}</p>
        </>
      )}
    </>
  );
}
