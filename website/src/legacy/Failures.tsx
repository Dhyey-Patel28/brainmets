import { useEffect, useMemo, useState } from 'react';
import { SliceCanvas } from '../components/SliceCanvas';
import { CaseSelector } from '../components/CaseSelector';
import { Callout, Legend, PageHeader, ProvBadge, SyntheticBanner } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { allFailureCases, type FailureCase } from '../lib/failures';
import { ERROR_COLORS } from '../lib/colors';
import { errorMap } from '../lib/metrics';
import { fmt, int, MODEL_COLORS, patientRows, research, type ModelId } from '../lib/researchFull';

function MiniBars({ patient }: { patient: string }) {
  const rows = research.patients.filter((p) => p.patient === patient);
  return (
    <div className="minibars" role="img" aria-label={`Dice per model for patient ${patient}`}>
      {research.models.map((m) => {
        const r = rows.find((x) => x.model === m.id)!;
        return (
          <div key={m.id} className="minibar"><span>{m.short}</span>
            <div><i style={{ width: `${Math.max(0.5, r.dice * 100)}%`, background: MODEL_COLORS[m.id as ModelId] }} /></div><b className="mono">{fmt(r.dice, 3)}</b></div>
        );
      })}
    </div>
  );
}

function FailureCard({ c }: { c: FailureCase }) {
  const r = c.row;
  return (
    <article className="card failure-card">
      <h3>{c.patient} · {c.title}</h3>
      <p className="small">{c.why}</p>
      <MiniBars patient={c.patient} />
      <table className="compact"><tbody>
        <tr><th>Annotated / predicted voxels</th><td className="mono">{int(r.truthVoxels)} / {int(r.predVoxels)}</td></tr>
        <tr><th>TP / FP / FN</th><td className="mono">{int(r.tp)} / {int(r.fp)} / {int(r.fn)}</td></tr>
        <tr><th>Regions ≥5% · small ≥5%</th><td className="mono">{r.regionsCovered}/{r.regions} · {r.smallCovered}/{r.smallRegions}</td></tr>
      </tbody></table>
    </article>
  );
}

function PrivateFigures() {
  const [items, setItems] = useState<{ file: string; title: string }[] | null>(null);
  useEffect(() => {
    const base = `${import.meta.env.BASE_URL}private/figures/`;
    fetch(`${base}index.json`, { cache: 'no-store' }).then(async (r) => {
      if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return setItems([]);
      setItems((await r.json()) as { file: string; title: string }[]);
    }).catch(() => setItems([]));
  }, []);
  if (items === null) return null;
  if (!items.length) {
    return (
      <Callout kind="info" title="Saved qualitative figures with real MRI slices are not bundled">
        The real validation figures from Notebooks 24 and 29 contain patient images, so they are not copied into the site by default. To show them locally (never uploaded, git-ignored) run <code>npm run sync:patient-figures -- --yes</code> from <code>website/</code>. Until then, the live synthetic examples below and the patient-level statistics above illustrate each failure mode.
      </Callout>
    );
  }
  const base = `${import.meta.env.BASE_URL}private/figures/`;
  return (
    <>
      <Callout kind="warn" title="Real patient images (local only)">These figures were copied from the research artifacts into a git-ignored folder. Titles inside the images may show original case identifiers. Do not publish or share them without authorisation.</Callout>
      <div className="grid-2">{items.map((f) => <figure key={f.file} className="card"><img className="figure" src={`${base}${f.file}`} alt={f.title} /><figcaption className="small muted">{f.title}</figcaption></figure>)}</div>
    </>
  );
}

const SYNTH_NOTES: Record<string, { title: string; text: string }> = {
  'syn-a': { title: 'Over-segmentation', text: 'Every annotated voxel is found (FN = 0), but a dilated boundary and a stray blob add false positives. Dice drops although nothing is “missed”. Compare the real baselines: the fine-tuned ResNet18 has the most false-positive voxels in the official test (427,284).' },
  'syn-b': { title: 'Missed small lesions', text: 'Large lesions are segmented well, so Dice stays respectable, yet every region under 100 voxels is missed. This is the failure mode the region-coverage metric exists to expose.' },
  'syn-c': { title: 'Boundary / registration shift', text: 'The mask has the right shape but is offset. Overlap collapses on small structures first; a shift of a few voxels is larger than a whole small lesion.' },
  'syn-d': { title: 'Noisy boundary', text: 'High Dice with ragged edges: errors are on the rim only. A good score here says little about whether small objects were found.' },
};

export function Failures() {
  const f = useMemo(() => allFailureCases(), []);
  const { loaded } = useCases();
  const nb = research.exploratory;
  return (
    <>
      <PageHeader title="Failure gallery" lead="Successes were never the whole story. These are the cases and failure modes that limit the work, drawn from the saved results, with an explanation for each." />
      <Callout kind="info" title="Where these come from">
        Patient cards use the saved <b>independent test</b> patient-level metrics (30 patients, anonymised as T01–T30) — <ProvBadge kind="official-test" />. Voxel-level predictions for these patients are not available in the website yet; the live examples further down are <ProvBadge kind="synthetic" />.
      </Callout>

      <h2>1 · High Dice, small regions missed</h2>
      <div className="grid-3">{f.highDiceMissedSmall.slice(0, 6).map((c) => <FailureCard key={c.key} c={c} />)}</div>

      <h2>2 · Lowest-scoring patients (proposed model)</h2>
      <div className="grid-3">{f.lowDice.map((c) => <FailureCard key={c.key} c={c} />)}</div>
      <p className="small muted">The proposed model has no zero-Dice patient, but {research.official.find((o) => o.model === 'proposed')!.nearZeroDice} patients are near zero (the near-zero threshold is not recorded in the saved summary).</p>

      <h2>3 · Predictions dominated by false positives</h2>
      <div className="grid-3">{f.falsePositiveHeavy.map((c) => <FailureCard key={c.key} c={c} />)}</div>

      <h2>4 · A simpler model did better</h2>
      <p>The proposed model is better on average, not uniformly. Against the strongest baseline for each patient, it is worse in {f.baselineBeatsProposed.length} of 30 patients (paired counts against individual baselines: {research.paired.map((p) => `${p.worse} vs ${p.baseline}`).join(', ')}).</p>
      <div className="grid-3">{f.baselineBeatsProposed.slice(0, 6).map((c) => <FailureCard key={c.key} c={c} />)}</div>

      <h2>5 · Validation hard cases that no exploratory method rescued <ProvBadge kind="exploratory" /></h2>
      <p>In Notebook 29, four validation patients have Dice 0 under both the NB27 reference and the selected <code>filtered_15</code> setting. The table shows component-level diagnostics of the <em>reference</em> prediction (not a selected-mask recall table; the “small” threshold in that notebook is 150 voxels, a different definition from the official 100).</p>
      <div className="grid-2">
        {research.nb29Hard.map((h) => (
          <div className="card" key={h.patient}>
            <h3>{h.patient} <span className="muted small">· {int(h.truthVoxels)} annotated voxels, {int(h.predVoxelsFixed)} predicted by the reference</span></h3>
            <div className="table-wrap"><table>
              <thead><tr><th className="num">Component voxels</th><th className="num">Reference overlap</th><th className="num">Mean base p</th><th className="num">Mean zoom p</th></tr></thead>
              <tbody>{h.components.map((c, i) => <tr key={i}><td className="num">{int(c.volume)}</td><td className="num">{int(c.baseOverlapVoxels)}</td><td className="num">{fmt(c.meanBaseP, 2)}</td><td className="num">{fmt(c.meanZoomP, 2)}</td></tr>)}</tbody>
            </table></div>
          </div>
        ))}
      </div>
      <Callout kind="warn" title="Caveat">Probabilities here are model scores, not calibrated probabilities. Selection among 60 methods was done on reused validation data.</Callout>

      <h2>6 · More proposals raised recall but not Dice <ProvBadge kind="exploratory" /></h2>
      <p>Notebook 29 tried adding zoom-model proposals to the reference prediction. Some of those settings reduced the number of zero-Dice validation patients (to 2–3 from 4) but added false-positive voxels, and the best of the proposal-adding settings (0.6346) still scored below the unmodified reference (0.6371).</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Method (NB29, validation)</th><th className="num">Mean Dice</th><th className="num">Zero-Dice patients</th><th className="num">Total FP voxels</th><th className="num">Total FN voxels</th></tr></thead>
        <tbody>
          {research.nb29Settings.slice(0, 8).map((s) => <tr key={s.method} className={s.method === 'filtered_15' ? 'hl' : ''}><td><code>{s.method}</code>{s.method === 'filtered_15' && ' (selected)'}{s.method === 'fixed' && ' (NB27 reference)'}</td><td className="num">{fmt(s.dice)}</td><td className="num">{s.zero}</td><td className="num">{int(s.fp)}</td><td className="num">{int(s.fn)}</td></tr>)}
        </tbody></table></div>
      <p className="small muted">The later NB41 and NB42 refinements moved validation Dice by less than 0.004, with descriptive bootstrap intervals that span zero, and NB45 scored below the NB29 reference ({nb.length} exploratory entries on the Results page).</p>

      <h2>7 · Saved qualitative figures</h2>
      <PrivateFigures />

      <h2>8 · Failure modes you can inspect live <span className="prov prov-synthetic">Synthetic</span></h2>
      <CaseSelector />
      {loaded?.entry.origin === 'synthetic' && <SyntheticBanner />}
      <Legend mode="error" />
      {loaded && (
        <div className="grid-2" style={{ marginTop: '0.8rem' }}>
          {loaded.models.filter((m) => m.status === 'ok' && SYNTH_NOTES[m.entry.id]).map((m) => {
            const em = errorMap(m.mask!, m.truth!);
            const note = SYNTH_NOTES[m.entry.id];
            const fn = em.reduce((s, v) => s + (v === 3 ? 1 : 0), 0);
            // choose the axial slice with the most errors
            let best = 0, bestN = -1; const [nx, ny, nz] = loaded.dims;
            for (let z = 0; z < nz; z++) { let n = 0; for (let i = z * nx * ny; i < (z + 1) * nx * ny; i++) if (em[i] > 1) n++; if (n > bestN) { bestN = n; best = z; } }
            return (
              <div className="card" key={m.entry.id}>
                <h3>{note.title}</h3>
                <SliceCanvas dims={loaded.dims} affine={loaded.affine} base={loaded.modalityData.t1c ?? Object.values(loaded.modalityData)[0]} plane="axial" index={best} width={300}
                  layers={[{ data: em, colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, opacity: 0.7 }]} label={`${m.entry.name}: Dice ${fmt(m.metrics!.dice, 3)}, small regions ${m.coverage!.nSmallCovered}/${m.coverage!.nSmall}, FN ${int(fn)} voxels`} />
                <p className="small">{note.text}</p>
              </div>
            );
          })}
        </div>
      )}
      <p className="small muted">Patient-level rows are available for {patientRows('proposed').length} test patients × 4 models.</p>
    </>
  );
}
