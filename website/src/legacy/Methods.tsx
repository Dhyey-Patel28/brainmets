import { useState } from 'react';
import { Callout, PageHeader, ProvBadge } from '../components/ui';
import { diceIouFromCounts, meanPatientDice, pooledDice } from '../lib/metrics';
import { fmt, int, research } from '../lib/researchFull';

function Num({ label, value, set, max = 100000 }: { label: string; value: number; set: (n: number) => void; max?: number }) {
  return (
    <label className="slider"><span>{label}: <b className="mono">{int(value)}</b></span>
      <input type="range" min={0} max={max} step={max > 1000 ? 100 : 1} value={value} onChange={(e) => set(+e.target.value)} aria-label={label} />
      <input type="number" min={0} value={value} onChange={(e) => set(Math.max(0, Math.floor(+e.target.value || 0)))} aria-label={`${label} (number)`} style={{ width: '7.5em' }} />
    </label>
  );
}

function Calculator() {
  const [tp, setTp] = useState(600);
  const [fp, setFp] = useState(150);
  const [fn, setFn] = useState(250);
  const m = diceIouFromCounts({ tp, fp, fn, tn: 0 });
  return (
    <div className="card">
      <h3>Dice / IoU calculator</h3>
      <div className="grid-2">
        <div>
          <Num label="True-positive voxels (TP)" value={tp} set={setTp} />
          <Num label="False-positive voxels (FP)" value={fp} set={setFp} />
          <Num label="False-negative voxels (FN)" value={fn} set={setFn} />
        </div>
        <div>
          <table className="compact"><tbody>
            <tr><th>Predicted voxels (TP+FP)</th><td className="mono">{int(tp + fp)}</td></tr>
            <tr><th>Annotated voxels (TP+FN)</th><td className="mono">{int(tp + fn)}</td></tr>
            <tr><th>Dice = 2TP / (2TP+FP+FN)</th><td className="mono">{fmt(m.dice, 4)}{m.bothEmpty && '  (both empty → defined as 1)'}</td></tr>
            <tr><th>IoU = TP / (TP+FP+FN)</th><td className="mono">{fmt(m.iou, 4)}</td></tr>
            <tr><th>Check: IoU = Dice / (2 − Dice)</th><td className="mono">{fmt(m.dice / (2 - m.dice), 4)}</td></tr>
          </tbody></table>
          <p className="small muted">Set all three to 0 to see the both-empty convention used by <code>brainmets/evaluation.py</code>: Dice and IoU are defined as 1.</p>
        </div>
      </div>
    </div>
  );
}

function PoolingDemo() {
  const [bigTp, setBigTp] = useState(9000);
  const a = { tp: bigTp, fp: 500, fn: 500, tn: 0 };
  const b = { tp: 0, fp: 20, fn: 40, tn: 0 }; // a patient with only small lesions, all missed
  const mean = meanPatientDice([diceIouFromCounts(a).dice, diceIouFromCounts(b).dice]);
  const pooled = pooledDice([a, b]);
  return (
    <div className="card">
      <h3>Why the aggregation rule matters</h3>
      <p className="small">Two patients: one with a large tumour (Dice {fmt(diceIouFromCounts(a).dice, 3)}) and one whose only lesions are small and entirely missed (Dice 0). The project reports the <b>mean of patient Dice</b>; pooling all voxels first would let the large patient swamp the failure.</p>
      <Num label="Large patient TP voxels" value={bigTp} set={setBigTp} max={50000} />
      <table className="compact"><tbody>
        <tr><th>Mean patient Dice (project convention)</th><td className="mono">{fmt(mean, 4)}</td></tr>
        <tr><th>Pooled-voxel Dice (not used)</th><td className="mono">{fmt(pooled, 4)}</td></tr>
      </tbody></table>
    </div>
  );
}

export function Methods() {
  return (
    <>
      <PageHeader title="Metrics and methodology" lead="Exactly how every number on this site is defined, computed and labelled." />

      <h2>Metric contract</h2>
      <p>For boolean prediction P and reference G on the <em>same</em> spatial grid:</p>
      <div className="formula">TP = |P ∧ G| &nbsp; FP = |P ∧ ¬G| &nbsp; FN = |¬P ∧ G|<br />Dice = 2·TP / (2·TP + FP + FN) &nbsp;&nbsp; IoU = TP / (TP + FP + FN)</div>
      <ul className="tight">
        <li>Both are in [0, 1]. When both masks are empty the package returns 1; the site labels that convention wherever it can occur.</li>
        <li><b>Mean patient Dice</b> is the arithmetic mean of patient Dice — not Dice after pooling all voxels. The original aggregation is preserved.</li>
        <li><b>Voxel count is not physical volume.</b> For affine A, volume (mm³) = voxel count × |det(A[:3,:3])|, valid if the spatial units are millimetres. The explorer shows both; saved result tables contain voxel counts only, so no mm³ is shown for them.</li>
        <li><b>Ensembles use their actual combination rule.</b> A binary union is a logical OR; Dice values or labels are never added or averaged to emulate an ensemble.</li>
        <li>Metrics here are computed in your browser by the same TypeScript code that is unit-tested against known overlaps (identical, disjoint, partial and empty masks).</li>
      </ul>
      <div className="grid-2"><Calculator /><PoolingDemo /></div>

      <h2>Region coverage (small-lesion metric)</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Definition</th><th>Connectivity</th><th>Counts a region when…</th><th>“Small”</th><th>Where used</th></tr></thead>
        <tbody>
          <tr className="hl"><td><b>Official coverage</b></td><td>26</td><td>≥5% of the annotated region’s voxels overlap the prediction</td><td>strictly &lt; 100 voxels</td><td>Notebook 24/25, all numbers on this site</td></tr>
          <tr><td>Lenient any-overlap helper</td><td>26</td><td>≥1 predicted voxel overlaps</td><td>—</td><td><code>brainmets/evaluation.py:overlap_component_stats</code>; <b>not</b> equivalent to the official metric</td></tr>
          <tr><td>NB29 component filtering</td><td>18</td><td>component filtering of the prediction</td><td>diagnostic <code>small_under_150</code> = &lt; 150 voxels</td><td>Notebook 29 only; not merged with the official definition</td></tr>
        </tbody></table></div>
      <Callout kind="warn" title="What the region metric is not">Connected annotation regions are not clinically validated distinct tumours. The criterion is overlap, not centre-distance recall. Exactly 5% counts as covered; one voxel fewer does not (tested), and 99 voxels is small while 100 is not (tested).</Callout>

      <h2>Labels and geometry</h2>
      <ul className="tight">
        <li>Annotation labels: 0 background; 1 and 3 core; 2 edema; whole tumour = any non-zero. A binary prediction is not a multiclass annotation, so every model entry declares a <code>target</code> (whole / core / enhancing / edema). A whole-tumour output is never reinterpreted as edema.</li>
        <li>Volumes are expected canonical (RAS+) as produced by <code>nib.as_closest_canonical</code>, matching <code>brainmets/data.py:load_aligned</code>. All images and masks of a case must have identical 3-D shape and an affine equal within atol 1e-3 / rtol 1e-4.</li>
        <li><b>No implicit resampling and no alignment by shape alone.</b> A mismatching mask is rejected with the reason, not silently adjusted. A header that declares no orientation is rejected for research data rather than assumed to be identity.</li>
        <li>If resampling were ever authorised it would have to be documented and use nearest-neighbour for labels; the website performs none.</li>
      </ul>

      <h2>Data partitions and how they are labelled</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Partition</th><th className="num">Patients</th><th>Role</th><th>Badge on this site</th></tr></thead>
        <tbody>
          <tr><td>Training</td><td className="num">{research.split.train}</td><td>Model fitting. Some exploratory components (teacher predictions on training patients) are in-sample.</td><td><ProvBadge kind="training" /></td></tr>
          <tr><td>Validation</td><td className="num">{research.split.validation}</td><td>Checkpoint, threshold and recipe selection. Reused many times: <b>not independent</b>.</td><td><ProvBadge kind="validation" /> <ProvBadge kind="exploratory" /></td></tr>
          <tr><td>Test</td><td className="num">{research.split.test}</td><td>One locked evaluation of four models (Notebook 24). The only independent estimate.</td><td><ProvBadge kind="official-test" /></td></tr>
          <tr><td>Synthetic</td><td className="num">—</td><td>Procedural phantom used to develop and test the viewer.</td><td><ProvBadge kind="synthetic" /></td></tr>
        </tbody></table></div>
      <p className="small muted">The split is read from the research artifacts and never regenerated. Counts alone cannot prove identity with the historical split; the lock file records SHA-256 hashes of <code>manifest.csv</code> and <code>splits.csv</code> and they are listed on the Results page.</p>

      <h2>Statistical reporting</h2>
      <ul className="tight">
        <li>Intervals are patient-level bootstrap intervals saved by Notebook 25; paired differences are mean per-patient Dice differences with bootstrap intervals and better/tied/worse counts.</li>
        <li>These are effect estimates, not p-values. No p-value is reported or implied.</li>
        <li>With 30 test patients, intervals are wide (e.g. the proposed model’s mean Dice interval is [{fmt(research.official[3].dice95[0], 3)}, {fmt(research.official[3].dice95[1], 3)}]).</li>
      </ul>

      <h2>Models compared</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Model</th><th>Notebook</th><th>Training</th><th>Evaluated on</th></tr></thead>
        <tbody>{research.models.map((m) => <tr key={m.id}><td>{m.name}</td><td>{m.notebook}</td><td>{m.trained}</td><td>{m.grid}</td></tr>)}</tbody></table></div>
      <p className="small muted">Training details beyond the saved comparison tables (augmentation, schedules) live in the notebooks and are not restated here.</p>
    </>
  );
}
