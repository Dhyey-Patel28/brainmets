import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BurdenChart, CountBars, IntervalChart } from '../components/ResultCharts';
import { Info } from '../components/Info';
import { RegionHelp } from '../components/ExploreHelp';
import { Segmented } from '../components/Segmented';
import { ScrollRegion } from '../components/ScrollRegion';
import { exploreLink, renderExample, type ExampleResult, type ExampleSpec } from '../lib/examples';
import type { CaseEntry } from '../lib/manifest';
import { displayOf } from '../lib/models';
import { NB52, NB53 } from '../content/notebooks';
import { research, type ModelId } from '../lib/research';
import { useManifest } from '../lib/useManifest';
import { ANNOTATION_COLOR, ERROR_COLORS, PREDICTION_COLOR } from '../lib/colors';

const f3 = (x: number) => x.toFixed(3);
const f4 = (x: number) => x.toFixed(4);
const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`;

/* ---- real example, rendered on demand from the local scans ----------------------------------------------------- */
interface ExampleDef {
  caseId: string;
  title: string;
  /** what to notice; numbers are filled in from the data */
  text: (r: ExampleResult) => ReactNode;
  spec: ExampleSpec;
  /** model opened in Explore */
  open: string;
  extra?: Record<string, string>;
}

function ExampleCard({ def, entry, index }: { def: ExampleDef; entry: CaseEntry; index: number }) {
  const [res, setRes] = useState<ExampleResult | null>(null);
  const [err, setErr] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); setErr(false); renderExample(entry, def.spec).then((r) => { if (!cancelled) setRes(r); }).catch(() => { if (!cancelled) setErr(true); }); }
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); };
  }, [entry, def, attempt]);
  const to = res ? exploreLink(res, def.open, def.extra) : `/?case=${entry.id}&model=${def.open}`;
  const slots = def.spec.errorMap && def.spec.models.length === 1 ? 2 : def.spec.models.length;
  return (
    <article className="example" ref={ref}>
      <div className="example-imgs">
        {Array.from({ length: slots }, (_, i) => {
          const im = res?.images[i];
          const kind = im?.kind ?? (def.spec.errorMap && i === 1 ? 'error' : 'outline');
          const m = im?.modelId ?? def.spec.models[Math.min(i, def.spec.models.length - 1)];
          return (
            <figure key={i}>
              <div className="example-img">
                {im ? <img src={im.image} alt={kind === 'error'
                  ? `${def.title}: patient ${index}, ${displayOf(m).name} error map. Correct overlap, extra prediction and missed annotation are coloured differently.`
                  : `${def.title}: patient ${index}, ${displayOf(m).name}. Expert outline in amber, model outline in teal.`} />
                  : <div className="example-ph">{err ? <button className="pill on" onClick={() => setAttempt((n) => n + 1)}>Could not load · try again</button> : <i />}</div>}
              </div>
              <figcaption>
                {kind === 'error'
                  ? <><b>Where they differ</b> <span className="chipset"><span><i style={{ background: ERROR_COLORS[1].hex }} />correct</span><span><i style={{ background: ERROR_COLORS[2].hex }} />extra</span><span><i style={{ background: ERROR_COLORS[3].hex }} />missed</span></span></>
                  : <><b>{displayOf(m).short}</b>{im ? <> · Dice {f3(im.dice)} · {im.regions.covered} of {im.regions.total} regions{im.small.total ? ` (${im.small.covered}/${im.small.total} small)` : ''}</> : ' '}</>}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <div className="example-meta">
        <span className="ex-kicker">Patient {index} · validation example</span>
        <h3>{def.title}</h3>
        <p>{res ? def.text(res) : ' '}</p>
        <Link to={to} className="open-link">Open in Explore <span aria-hidden="true">→</span><span className="sr"> patient {index}: {def.title}</span></Link>
      </div>
    </article>
  );
}

function ExampleGrid({ defs, first = false }: { defs: ExampleDef[]; first?: boolean }) {
  const m = useManifest();
  if (m.state !== 'ready') {
    return <p className="muted note-plain">The real example scans are restricted data and are only shown by the authorized local viewer; this build contains the numbers only.</p>;
  }
  const all = m.manifest.cases;
  const cards = defs.map((d) => ({ d, e: all.find((c) => c.id === d.caseId) })).filter((x): x is { d: ExampleDef; e: CaseEntry } => !!x.e);
  return (
    <>
      {first
        ? <p className="note"><b>Illustrative validation patients, not test results.</b> These patients belong to the validation cohort, which was used to choose settings, and were picked to show typical behaviour. The test results are the charts, not these scans.</p>
        : null}
      <div className="examples">{cards.map(({ d, e }) => <ExampleCard key={d.caseId + d.title} def={d} entry={e} index={all.indexOf(e) + 1} />)}</div>
      {first && <p className="legend-line"><span><i style={{ background: ANNOTATION_COLOR }} />Expert annotation outline</span><span><i style={{ background: PREDICTION_COLOR }} />Model prediction outline</span><span>One axial slice, same scan and window for every image</span></p>}
    </>
  );
}

const EXAMPLES: Record<'one' | 'two' | 'three', ExampleDef[]> = {
  one: [
    { caseId: 'DEMO-01', title: 'A strong segmentation', open: 'proposed', spec: { models: ['proposed'], focus: 'largest', errorMap: true },
      text: (r) => <>One large region that every model finds. The multitask model overlaps it with a Dice of {f3(r.images[0].dice)}; large targets are the easy case.</> },
    { caseId: 'DEMO-02', title: 'Improvement over a baseline', open: 'proposed', spec: { models: ['scratch', 'proposed'], focus: 'largest' },
      text: (r) => <>The same slice and the same scan. The scratch U-Net barely overlaps the annotation ({f3(r.images[0].dice)}); the multitask model reaches {f3(r.images[1].dice)}.</> },
  ],
  two: [
    { caseId: 'DEMO-03', title: 'A small region that is missed', open: 'proposed', spec: { models: ['proposed'], focus: 'missedSmall', crop: 56, errorMap: true },
      text: (r) => <>Seven tiny regions, five of them small. The multitask model reaches {r.images[0].small.covered} of the {r.images[0].small.total} small ones; this is one it misses. The three baselines reach none.</> },
    { caseId: 'DEMO-06', title: 'A prediction in the wrong place', open: 'proposed', extra: { err: '1' }, spec: { models: ['proposed'], focus: 'missedSmall', errorMap: true },
      text: () => <>Four tiny annotated regions, 114 voxels in all. No model overlaps any of them, so every score is zero, and each model predicts volume elsewhere. Open the error map to see it.</> },
  ],
  three: [
    { caseId: 'DEMO-04', title: 'A small tumor burden', open: 'proposed', spec: { models: ['scratch', 'proposed'], focus: 'largest' },
      text: (r) => <>About 500 annotated voxels in total. The scratch U-Net scores {f3(r.images[0].dice)} and predicts a large region elsewhere; the multitask model finds the lesion (Dice {f3(r.images[1].dice)}).</> },
    { caseId: 'DEMO-05', title: 'An incomplete outline', open: 'proposed', extra: { err: '1' }, spec: { models: ['proposed'], focus: 'missed', errorMap: true },
      text: (r) => <>A medium-sized tumor where the multitask model covers only part of the annotation (Dice {f3(r.images[0].dice)}); here a ResNet18 baseline scores higher. Not every patient improves.</> },
  ],
};

/* ---- page ------------------------------------------------------------------------------------------------------ */
function ExternalTransfer() {
  const m = useManifest();
  if (m.state !== 'ready') return <p className="muted">The external-model pilot uses restricted scans and is only listed by the authorized local viewer.</p>;
  const cases = m.manifest.cases.filter((c) => c.partition === 'train');
  if (!cases.length) return null;
  const ids = [...new Set(cases.flatMap((c) => c.models.map((x) => x.id)))];
  const whole = ids.filter((id) => !cases.some((c) => c.models.find((x) => x.id === id)?.target === 'core'));
  const core = ids.filter((id) => !whole.includes(id));
  const table = (list: string[], head: string) => (
    <ScrollRegion className="table-plain" label={head}>
      <table>
        <caption>{head}</caption>
        <thead><tr><th scope="col">Model</th>{cases.map((c) => <th key={c.id} scope="col" className="num"><Link to={`/?case=${c.id}&model=${list.find((i) => c.models.find((x) => x.id === i)?.path) ?? ''}`}>Patient {m.manifest.cases.indexOf(c) + 1}</Link></th>)}</tr></thead>
        <tbody>
          {list.map((id) => (
            <tr key={id}>
              <th scope="row">{displayOf(id).name}</th>
              {cases.map((c) => {
                const e = c.models.find((x) => x.id === id);
                return <td key={c.id} className="num">{!e ? '—' : !e.path ? <span className="muted">not available</span> : e.savedMetric ? f3(e.savedMetric.dice) : '—'}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
  return <>{table(whole, 'Scored against the whole tumor')}{core.length > 0 && table(core, 'Scored against the tumor core only: a different target, not comparable with the table above')}</>;
}

export function Results() {
  const rows = research.official;
  const o = Object.fromEntries(rows.map((r) => [r.model, r]));
  const p = o.proposed, s = o.scratch;
  const rel = Math.round((p.meanDice / s.meanDice - 1) * 100);
  const g = research.sizeGroups;
  const ex = Object.fromEntries(research.exploratory.map((e) => [e.id, e]));
  const paired = Object.fromEntries(research.paired.map((x) => [x.baseline, x]));
  const boot = research.provenance.bootstrap;
  const [picked, setPicked] = useState<ModelId>('proposed');
  const pr = o[picked];
  const pts = pr.meanDice - s.meanDice;
  const pair = picked === 'proposed' ? null : paired[picked];

  return (
    <article className="paper wide">
      <header className="hero">
        <h1>A multitask ResNet50 reaches a mean Dice of {f3(p.meanDice)}, <em>{rel}% higher</em> than a U-Net trained from scratch.</h1>
        <p className="lede">Results on the 30 test patients, who were held out from every modelling decision but come from the same public collection as the training patients.</p>
        <dl className="stats">
          <div><dt>Mean Dice, multitask model</dt><dd>{f3(p.meanDice)}</dd></div>
          <div><dt>Annotated regions detected</dt><dd>{p.regionsCovered}<small> of {p.regions}</small></dd></div>
          <div><dt>Small regions detected</dt><dd>{p.smallCovered}<small> of {p.smallRegions}</small></dd></div>
        </dl>
      </header>

      {/* ---------------------------------------------------------------- finding 1 */}
      <section id="performance" className="finding">
        <div className="spread">
          <div className="margin">
            <p className="eyebrow">Finding 1</p>
            <h2>Performance increased across the four models.</h2>
            <p>Mean patient Dice and IoU, whole tumor, on the held-out test patients. Select a model to read its numbers.</p>
            <p className="caption">The four models differ in several ways at once (encoder, pretraining, input sequences, extra outputs, training crops), so this shows that the full system improved, not which single change was responsible.</p>
          </div>
          <div className="figure">
            <Segmented label="Inspect a model" value={picked} onChange={setPicked} className="inspect"
              options={rows.map((r) => ({ id: r.model, label: displayOf(r.model).short }))} />
            <IntervalChart rows={rows} selected={picked} onSelect={setPicked} />
            <div className="readout" aria-live="polite">
              <p className="readout-head"><b>{displayOf(picked).name}</b></p>
              <dl>
                <div><dt>Dice</dt><dd>{f3(pr.meanDice)} <span>95% interval {f3(pr.dice95[0])} to {f3(pr.dice95[1])}</span></dd></div>
                <div><dt>IoU</dt><dd>{f3(pr.meanIou)} <span>median Dice {f3(pr.medianDice)}, {pr.zeroDice} of {pr.nPatients} patients at 0</span></dd></div>
                <div><dt>Versus scratch U-Net</dt><dd>{picked === 'scratch' ? 'the baseline' : <>{signed(pts)} Dice, or +{(pts * 100).toFixed(1)} points <span>+{Math.round((pr.meanDice / s.meanDice - 1) * 100)}% relative</span></>}</dd></div>
                <div><dt>Patient by patient</dt><dd>{pair ? <>multitask model higher for {pair.better} of 30 <span>paired gain {signed(pair.meanGain)}, interval {f3(pair.ci[0])} to {f3(pair.ci[1])}</span></> : <>higher than the scratch U-Net for {paired.scratch.better} of 30, the frozen ResNet18 for {paired.frozen.better}, the fine-tuned one for {paired.finetuned.better}</>}</dd></div>
              </dl>
            </div>
            <p className="caption">Points are the plain difference in Dice ({f3(p.meanDice)} − {f3(s.meanDice)} = {f3(p.meanDice - s.meanDice)}, or {((p.meanDice - s.meanDice) * 100).toFixed(1)} points). Relative improvement divides that by the baseline ({rel}%). Intervals come from {boot.resamples.toLocaleString('en-US')} patient-level bootstrap resamples (seed {boot.seed}); with 30 patients neighbouring models overlap.</p>
          </div>
        </div>
        <details className="full-table">
          <summary>All official test metrics</summary>
          <ScrollRegion className="table-plain wide-table" label="Official held-out test metrics for the four models">
            <table>
              <caption className="sr">Official held-out test metrics for the four models</caption>
              <thead><tr><th scope="col">Model</th><th scope="col" className="num">Mean Dice</th><th scope="col" className="num">95% interval</th><th scope="col" className="num">Mean IoU</th><th scope="col" className="num">Median Dice</th><th scope="col" className="num">Patients at Dice 0</th><th scope="col" className="num">Regions detected</th><th scope="col" className="num">Small regions detected</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.model}><th scope="row">{displayOf(r.model).name}</th><td className="num">{f4(r.meanDice)}</td><td className="num">{f3(r.dice95[0])}–{f3(r.dice95[1])}</td><td className="num">{f4(r.meanIou)}</td><td className="num">{f3(r.medianDice)}</td><td className="num">{r.zeroDice} of {r.nPatients}</td><td className="num">{r.regionsCovered} of {r.regions}</td><td className="num">{r.smallCovered} of {r.smallRegions}</td></tr>))}</tbody>
            </table>
          </ScrollRegion>
          <p className="caption">Dice and IoU are averaged per patient, not pooled over voxels. A region is detected when the prediction covers at least 5% of it.</p>
        </details>
        <ExampleGrid defs={EXAMPLES.one} first />
      </section>

      {/* ---------------------------------------------------------------- finding 2 */}
      <section id="small" className="finding">
        <div className="spread">
          <div className="margin">
            <p className="eyebrow">Finding 2</p>
            <h2>Small annotated regions remain difficult.</h2>
            <p>The multitask model detects {p.smallCovered} of {p.smallRegions} small regions, against {s.smallCovered} to {o.frozen.smallCovered} for the baselines. {p.smallRegions - p.smallCovered} stay undetected, although it reaches {p.regionsCovered} of all {p.regions}.</p>
            <p className="caption">A good Dice can coexist with missed small regions, because large tumors dominate the overlap.</p>
          </div>
          <div className="figure">
            <div className="count-pair">
              <CountBars title="All annotated regions" note={`${p.regions} regions in the test set`} rows={rows} total={p.regions} valueOf={(r) => r.regionsCovered} />
              <CountBars title="Small regions only" note={`${p.smallRegions} regions under 100 voxels`} rows={rows} total={p.smallRegions} valueOf={(r) => r.smallCovered} />
            </div>
            <p className="caption">A region is a 26-connected set of annotated voxels; small means fewer than 100 voxels; detected means the prediction covers at least 5% of it. <Info label="region detection"><RegionHelp /></Info> The bars are counts for each model separately. The saved results do not identify individual regions across models, so the regions found by one model are not necessarily a subset of those found by another.</p>
          </div>
        </div>
        <ExampleGrid defs={EXAMPLES.two} />
      </section>

      {/* ---------------------------------------------------------------- finding 3 */}
      <section id="burden" className="finding">
        <div className="spread">
          <div className="margin">
            <p className="eyebrow">Finding 3</p>
            <h2>Performance varies substantially with total tumor burden.</h2>
            <p>For the {g[0].nPatients} patients with the smallest total volume the baselines score {g[0].meanDice.scratch.toFixed(2)} to {g[0].meanDice.finetuned.toFixed(2)} and the multitask model {g[0].meanDice.proposed.toFixed(2)}. With the largest burden every model does well, from {g[2].meanDice.scratch.toFixed(2)} to {g[2].meanDice.proposed.toFixed(2)}.</p>
          </div>
          <div className="figure">
            <BurdenChart groups={g} />
            <p className="caption">Mean Dice per group of test patients, grouped by each patient’s total annotated volume (whole tumor, edema included). The groups hold {g.map((x) => x.nPatients).join(', ')} patients, so each bar is a small-sample mean and individual patients vary widely.</p>
          </div>
        </div>
        <ExampleGrid defs={EXAMPLES.three} />
      </section>

      {/* ---------------------------------------------------------------- secondary */}
      <section className="more spread">
        <div className="margin">
          <h2>More experiments</h2>
          <p>Validation-cohort and pilot results that support the story but are not part of the independent test, and one discontinued direction.</p>
        </div>
        <div className="figure">
        <details>
          <summary>Ensembles and refinements <span>validation cohort only</span></summary>
          <div className="body">
            <ul className="plain">
              <li><span>Reference ensemble</span><b>{f4(ex.nb27ref.dice)}</b></li>
              <li><span>Remove predicted components under 15 voxels</span><b>{f4(ex.nb29.dice)}</b></li>
              <li><span>Patch ranker for candidate regions</span><b>{f4(ex.nb41.dice)}</b></li>
              <li><span>Candidate voxel refinement</span><b>{f4(ex.nb42.dice)}</b></li>
              <li><span>Four-modality 3D network, refit on 140 patients</span><b>{f4(ex.nb45.dice)}</b></li>
            </ul>
            <p className="caption">Mean Dice on the 30 validation patients, which were reused to select every one of these settings. Each step gained {signed(ex.nb29.dice - ex.nb27ref.dice)}, {signed(ex.nb41.dice - ex.nb29.dice)} and {signed(ex.nb42.dice - ex.nb41.dice)} over the one before; the bootstrap intervals of the last two include zero. None is a held-out result and none is claimed as an improvement.</p>
          </div>
        </details>
        <details>
          <summary>Training configuration comparison <span>validation cohort only</span></summary>
          <div className="body">
            <ScrollRegion className="table-plain" label="Training configuration comparison"><table>
              <thead><tr><th scope="col">Setting</th><th scope="col">Change</th><th scope="col" className="num">Validation Dice</th></tr></thead>
              <tbody>{research.hyperparameters.map((h) => (
                <tr key={h.config}><th scope="row">{h.config}</th><td>{h.config === 'A' ? 'Baseline: decoder LR 1e-4, positive weight 3, BCE + Dice' : h.config === 'B' ? 'Decoder LR 3e-4' : h.config === 'C' ? 'Positive weight 5' : 'BCE + focal Tversky loss'}</td><td className="num">{f4(h.validationDice)}</td></tr>))}</tbody>
            </table></ScrollRegion>
            <p className="caption">Encoder learning rate 1e-5 in all four. The spread is about 0.007 Dice on 30 patients; no interval was saved, and the saved table does not record the evaluation grid, so these are not compared with the figures above.</p>
          </div>
        </details>
        <details>
          <summary>Component-aware fine-tuning <span>validation cohort only</span></summary>
          <div className="body">
            <ScrollRegion className="table-plain" label="Component-aware fine-tuning comparison"><table>
              <thead><tr><th scope="col">Model</th><th scope="col" className="num">Validation Dice</th><th scope="col" className="num">Small-region recall</th></tr></thead>
              <tbody>{NB52.arms.map((a) => (
                <tr key={a.id}><th scope="row">{a.label}</th><td className="num">{a.dice.toFixed(6)}</td><td className="num">{(100 * a.smallRecall).toFixed(2)}%</td></tr>))}</tbody>
            </table></ScrollRegion>
            <p className="caption">Each arm was trained for {NB52.extraEpochs} additional epochs from the parent multitask model and scored on the 30 validation patients, which were reused to select every setting. Neither arm improved overall Dice over the parent. Component-aware training raised small-region recall, from 18.67% for the parent and 16.00% for the matched control to 20.00%, at a lower overall Dice, a trade-off between sensitivity to small regions and overall segmentation quality. The proposed final model is unchanged, and none of these figures is a held-out result.</p>
          </div>
        </details>
        <details>
          <summary>{NB53.title} <span>discontinued, training-only feasibility</span></summary>
          <div className="body">
            <ul className="plain nb-points">{NB53.points.map((t) => <li key={t}><span>{t}</span></li>)}</ul>
            <p className="caption">{NB53.outcome} Its internal pseudo Dice is therefore left out of every comparison and chart on this site.</p>
          </div>
        </details>
        <details>
          <summary>External pretrained models <span>two training-partition patients</span></summary>
          <div className="body">
            <ExternalTransfer />
            <p className="caption">Pilot comparison on two patients from the training partition, using published weights and adapted inputs. The ensemble row is this project’s own in-sample reference, not an external model. Met-Seg predicts the tumor core, so its score is against the core and is shown separately: tumor-core and whole-tumor scores measure different targets and are not ranked against each other. Predictions that could not be verified are marked not available, never scored as zero. These pilots are not held-out evidence.</p>
          </div>
        </details>
        </div>
      </section>
    </article>
  );
}
