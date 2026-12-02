import { useMemo, useState } from 'react';
import { BarRows, PatientStrip } from '../components/charts';
import { Callout, PageHeader, ProvBadge, Stat } from '../components/ui';
import { fmt, int, MODEL_COLORS, modelInfo, patientRows, pct, research } from '../lib/researchFull';

const FIG = `${import.meta.env.BASE_URL}figures/research/`;

export function Results() {
  const [showAll, setShowAll] = useState(false);
  const [metric, setMetric] = useState<'dice' | 'iou'>('dice');
  const o = research.official;
  const proposed = o.find((x) => x.model === 'proposed')!;
  const ex = Object.fromEntries(research.exploratory.map((e) => [e.id, e]));
  const flagged = research.checks.filter((c) => c.status === 'flag');
  const checks = showAll ? research.checks : flagged;
  const sources = useMemo(() => Object.entries(research.readOnlySourceFiles), []);

  return (
    <>
      <PageHeader title="Research results" lead="The official independent test, the later exploratory validation work, and the evidence behind each number. These are kept apart on purpose." />

      <div className="grid-3">
        <Stat value={fmt(proposed.meanDice, 3)} label="Proposed ResNet50 mean patient Dice" sub={`95% bootstrap [${fmt(proposed.dice95[0], 3)}, ${fmt(proposed.dice95[1], 3)}] · native grid`} prov="official-test" />
        <Stat value={`${proposed.zeroDice}/30`} label="zero-Dice patients (proposed)" sub={`scratch ${o[0].zeroDice}/30 · frozen ${o[1].zeroDice}/30 · fine-tuned ${o[2].zeroDice}/30`} prov="official-test" />
        <Stat value={fmt(research.lock.validationDiceBeforeTest, 3)} label="pre-test validation Dice (proposed)" sub="used to pick epoch 6, blend 0.25, threshold 0.50" prov="validation" />
      </div>

      <h2>1 · Official held-out test <ProvBadge kind="official-test" /></h2>
      <p>30 patients never used for training, validation or tuning (original 140/30/30 patient split). One evaluation; the saved lock file reads “{research.lock.status}” and records “test data tuning performed: {String(research.lock.testDataTuningPerformed)}”. All four models scored on the native canonical segmentation grid. Metric: patient mean whole-tumour Dice/IoU.</p>
      <div className="seg" role="radiogroup" aria-label="Metric">
        <button role="radio" aria-checked={metric === 'dice'} className={metric === 'dice' ? 'on' : ''} onClick={() => setMetric('dice')}>Dice</button>
        <button role="radio" aria-checked={metric === 'iou'} className={metric === 'iou' ? 'on' : ''} onClick={() => setMetric('iou')}>IoU</button>
      </div>
      <BarRows ariaLabel={`Mean patient ${metric === 'dice' ? 'Dice' : 'IoU'} on the independent test, four models`}
        rows={o.map((r) => ({ label: modelInfo(r.model).short, sub: modelInfo(r.model).notebook ? `NB ${modelInfo(r.model).notebook}` : undefined, value: metric === 'dice' ? r.meanDice : r.meanIou, color: MODEL_COLORS[r.model], ci: metric === 'dice' ? r.dice95 : undefined }))} />
      {metric === 'dice' && <p className="small muted">Whiskers: saved 95% patient-level bootstrap interval of the mean Dice. IoU has no saved interval.</p>}
      <div className="table-wrap"><table>
        <thead><tr><th>Model</th><th className="num">Mean Dice</th><th className="num">Median Dice</th><th className="num">Mean IoU</th><th className="num">Zero-Dice</th><th className="num">Near-zero</th><th className="num">Regions ≥5%</th><th className="num">Small ≥5%</th><th className="num">FP voxels</th><th className="num">FN voxels</th></tr></thead>
        <tbody>{o.map((r) => (
          <tr key={r.model} className={r.model === 'proposed' ? 'hl' : ''}>
            <td><i className="dot" style={{ background: MODEL_COLORS[r.model] }} />{r.name}</td>
            <td className="num">{fmt(r.meanDice, 4)}</td><td className="num">{fmt(r.medianDice, 4)}</td><td className="num">{fmt(r.meanIou, 4)}</td>
            <td className="num">{r.zeroDice}/30</td><td className="num">{r.nearZeroDice}/30</td>
            <td className="num">{r.regionsCovered}/{r.regions}</td><td className="num">{r.smallCovered}/{r.smallRegions}</td>
            <td className="num">{int(r.totalFp)}</td><td className="num">{int(r.totalFn)}</td>
          </tr>))}</tbody></table></div>
      <p className="small muted">The proposed checkpoint: epoch {research.lock.epoch}, auxiliary blend {research.lock.auxBlend}, threshold {research.lock.threshold}. A zero Dice does not necessarily mean an empty predicted mask. Region coverage: 26-connected annotated regions, ≥5% overlap; small = under 100 voxels.</p>

      <h3>Every patient</h3>
      <PatientStrip ariaLabel="Per-patient Dice for each model; one dot per test patient"
        rows={research.models.map((m) => ({ model: m.id, label: m.short, values: patientRows(m.id).map((p) => p.dice) }))} />

      <h3>Paired differences (proposed minus baseline)</h3>
      <div className="table-wrap"><table>
        <thead><tr><th>Baseline</th><th className="num">Mean paired Dice difference</th><th className="num">Saved 95% interval</th><th className="num">Better / tied / worse</th></tr></thead>
        <tbody>{research.paired.map((p) => (
          <tr key={p.baseline}><td>{modelInfo(p.baseline).name}</td><td className="num">{fmt(p.meanGain, 5)}</td><td className="num">[{fmt(p.ci[0], 5)}, {fmt(p.ci[1], 5)}]</td><td className="num">{p.better} / {p.tied} / {p.worse}</td></tr>))}</tbody></table></div>
      <Callout kind="info" title="Effect estimates, not p-values">These are paired effect sizes with bootstrap intervals over 30 patients. No p-value is stated or implied; do not infer one from a score, learning rate, threshold or interval endpoint. The means and win/tie/loss counts were recomputed from the patient-level rows (see verification below); the interval endpoints are quoted because the bootstrap seed is not saved.</Callout>

      <h3>Saved report figures</h3>
      <div className="grid-2">
        {['test_four_model_dice_iou.png', 'test_connected_region_coverage.png', 'test_dice_by_truth_volume.png', 'paired_patient_dice_differences.png'].map((f) => (
          <figure key={f} className="card"><img className="figure" src={`${FIG}${f}`} alt={`Saved figure ${f.replace(/_/g, ' ').replace('.png', '')}`} loading="lazy" /><figcaption className="small muted">data/final_report_25/figures/{f}</figcaption></figure>))}
      </div>

      <h2>2 · Validation and test are not the same cohort or grid <ProvBadge kind="validation" /></h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Model</th><th className="num">Validation Dice</th><th className="num">Validation IoU</th><th>Validation grid</th><th className="num">Test Dice (native)</th><th className="num">Test IoU (native)</th></tr></thead>
        <tbody>{research.historical.map((h) => (
          <tr key={h.model}><td>{h.name}</td><td className="num">{fmt(h.validationDice, 4)}</td>
            <td className="num">{h.validationIou === null ? '—' : fmt(h.validationIou, 4)}{h.validationIouSource?.startsWith('final_eval') && <span className="muted small" title={h.validationIouSource}> *</span>}</td>
            <td>{h.validationGrid}</td><td className="num">{fmt(h.testDice, 4)}</td><td className="num">{fmt(h.testIou, 4)}</td></tr>))}</tbody></table></div>
      <Callout kind="warn" title="Do not compare down the columns">Baseline validation scores come from resized 160×160 ground truth and are not directly comparable to the proposed model’s native-grid validation score, nor to any native-grid test score. * Blank in the report-48 table; value taken from <code>final_summary.json</code> (pretest_validation_parity_iou).</Callout>

      <h2>3 · Exploratory validation work <ProvBadge kind="exploratory" /></h2>
      <Callout kind="flag" title="Not an independent test">All of these were selected or evaluated on the repeatedly reused 30-patient validation partition. NB29 alone compared 60 methods. No test patients were accessed and none of these numbers is a test claim. Bars are hatched to remind you.</Callout>
      <BarRows ariaLabel="Exploratory validation Dice for NB27 reference, NB29, NB41, NB42 and NB45" ticks={[0, 0.25, 0.5, 0.75, 1]}
        rows={research.exploratory.map((e) => ({ label: ({ nb27ref: 'NB27 reference', nb29: 'NB29 filtered_15', nb41: 'NB41 patch ranker', nb42: 'NB42 refinement', nb45: 'NB45 4-mod 3D' } as Record<string, string>)[e.id] ?? e.label, sub: e.id === 'nb27ref' ? 'reference' : 'validation only', value: e.dice, color: e.id === 'nb45' ? '#ff6b8b' : '#ffb454', hatched: true }))} />
      <div className="table-wrap"><table>
        <thead><tr><th>Entry</th><th className="num">Validation Dice</th><th className="num">Change</th><th className="num">Descriptive 95% interval</th><th className="num">Improved / worse</th><th>Reading</th></tr></thead>
        <tbody>
          <tr><td>{ex.nb27ref.label}</td><td className="num">{fmt(ex.nb27ref.dice, 7)}</td><td className="num">—</td><td className="num">—</td><td className="num">—</td><td className="small">reference</td></tr>
          <tr><td>{ex.nb29.label}</td><td className="num">{fmt(ex.nb29.dice, 7)}</td><td className="num">+{fmt(ex.nb29.dice - ex.nb27ref.dice, 5)}</td><td className="num">—</td><td className="num">22 / 3 (5 tied)</td><td className="small">best of 60 methods on reused data; {ex.nb29.zero} zero-Dice patients</td></tr>
          {(['nb41', 'nb42', 'nb45'] as const).map((k) => (
            <tr key={k}><td>{ex[k].label}</td><td className="num">{fmt(ex[k].dice, 7)}</td><td className="num">{ex[k].delta! >= 0 ? '+' : ''}{fmt(ex[k].delta!, 5)}</td>
              <td className="num">[{fmt(ex[k].ci![0], 4)}, {fmt(ex[k].ci![1], 4)}]</td><td className="num">{ex[k].improved} / {ex[k].worse}</td>
              <td className="small">{k === 'nb42' ? 'gain of 0.00025 over NB41; interval spans zero — not an established improvement' : k === 'nb41' ? 'interval spans zero; leave-one-out recipe selection gain only 0.0005' : 'worse than the NB29 reference (interval excludes zero)'}</td></tr>))}
        </tbody></table></div>
      <p className="small muted">Change is relative to the previous reference named in each notebook (NB29 vs NB27 reference; NB41 vs NB29; NB42 vs NB41; NB45 vs NB29). External pretrained-transfer pilots (NB46–47, NB49–50) are on training-partition patients with NB29 in-sample and are not included here.</p>

      <h2>4 · Hyperparameter experiments (Notebook 12) <ProvBadge kind="validation" /></h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Config</th><th className="num">Encoder LR</th><th className="num">Decoder LR</th><th className="num">Positive weight</th><th>Loss</th><th className="num">Val Dice</th><th className="num">Val IoU</th></tr></thead>
        <tbody>{research.hyperparameters.map((h) => (
          <tr key={h.config}><td>{h.config}</td><td className="num">{h.encoderLr.toExponential(0)}</td><td className="num">{h.decoderLr.toExponential(0)}</td><td className="num">{h.positiveWeight}</td><td>{h.loss}</td><td className="num">{fmt(h.validationDice, 4)}</td><td className="num">{fmt(h.validationIou, 4)}</td></tr>))}</tbody></table></div>
      <Callout kind="warn" title="Grid not recorded">The saved table does not state whether these validation scores are native or resized, so they are not compared with the proposed model’s 0.6064. Differences between configs are about 0.007 Dice on 30 validation patients and no interval is saved.</Callout>

      <h2>5 · Verification <span className="muted small">against the handoff document and recomputation</span></h2>
      <p>{research.checks.length} numeric checks were run when this site’s data was built from the saved artifacts: each document claim versus the saved file, and each saved summary versus a recomputation from patient-level rows where those exist. <b className="pass">{research.checks.length - flagged.length} pass</b>, <b className="flagc">{flagged.length} flagged</b>.</p>
      <div className="seg"><button className={!showAll ? 'on' : ''} onClick={() => setShowAll(false)}>Flagged only</button><button className={showAll ? 'on' : ''} onClick={() => setShowAll(true)}>All {research.checks.length}</button></div>
      <div className="table-wrap" style={{ maxHeight: 420, overflow: 'auto', marginTop: '0.6rem' }}><table>
        <thead><tr><th>Check</th><th className="num">Document</th><th className="num">Saved file</th><th className="num">Recomputed</th><th>Status</th></tr></thead>
        <tbody>{checks.map((c) => (
          <tr key={c.id} className={c.status === 'flag' ? 'row-flag' : ''}>
            <td>{c.label}<div className="small muted">{c.source}{c.note ? ` — ${c.note}` : ''}</div></td>
            <td className="num">{c.claim ?? '—'}</td><td className="num">{c.artifact}</td><td className="num">{c.recomputed ?? '—'}</td>
            <td className={c.status === 'pass' ? 'pass' : 'flagc'}>{c.status}</td></tr>))}</tbody></table></div>

      <h2>6 · Flagged discrepancies and open questions</h2>
      <div className="grid-2">
        {research.discrepancies.map((d) => (
          <Callout key={d.id} kind={d.severity === 'numeric' || d.severity === 'unresolved' ? 'flag' : 'warn'} title={d.title}>
            <p>{d.detail}</p>
            {d.values && <ul className="tight mono">{d.values.map((v) => <li key={v.source}>{v.value.toFixed(10)} — {v.source}</li>)}</ul>}
            <span className="small muted">{d.severity}</span>
          </Callout>))}
      </div>

      <h2>7 · Unavailable data</h2>
      <ul className="tight">{research.unavailable.map((u) => <li key={u.item}><b>{u.item}.</b> {u.reason}</li>)}</ul>

      <h2>8 · Source artifacts</h2>
      <p className="small muted">Read-only inputs used to build this page (SHA-256 of the exact bytes read). Re-run <code>npm run prepare:data</code> after the research directory changes.</p>
      <details><summary>{sources.length} files</summary>
        <div className="table-wrap"><table><tbody>{sources.map(([p, h]) => <tr key={p}><td className="mono">{p}</td><td className="mono small">{h.slice(0, 16)}…</td></tr>)}</tbody></table></div></details>
      <p className="small muted">Research use only. No claim of clinical utility is made.</p>
      <p className="small muted">{pct(proposed.regionsCovered / proposed.regions, 1)} of annotated regions and {pct(proposed.smallCovered / proposed.smallRegions, 1)} of small regions reached by the proposed model.</p>
    </>
  );
}
