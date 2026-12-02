import { Link } from 'react-router-dom';
import { Callout, PageHeader, ProvBadge } from '../components/ui';
import { fmt, officialRow, research } from '../lib/researchFull';

export function Lessons() {
  const s = officialRow('scratch'), f = officialRow('frozen'), t = officialRow('finetuned'), p = officialRow('proposed');
  const nb = Object.fromEntries(research.exploratory.map((e) => [e.id, e]));
  return (
    <>
      <PageHeader title="Lessons learned" lead="What the experiments support, what they do not, and what each result should and should not be used to claim." />

      <div className="lesson">
        <h2>1 · Pretrained encoders and multimodal inputs helped the main pipeline <ProvBadge kind="official-test" /></h2>
        <p>On the independent test, mean patient Dice rose from {fmt(s.meanDice, 3)} (scratch U-Net) to {fmt(f.meanDice, 3)} (frozen ResNet18) and {fmt(t.meanDice, 3)} (fine-tuned ResNet18), and to {fmt(p.meanDice, 3)} for the proposed multimodal ResNet50 — the number of zero-Dice patients fell from {s.zeroDice}/30 to {p.zeroDice}/30. The paired gains over every baseline have intervals above zero ({research.paired.map((x) => `[${fmt(x.ci[0], 2)}, ${fmt(x.ci[1], 2)}]`).join(', ')}).</p>
        <p className="small muted">Caveats: 30 patients; the proposed model differs from the baselines in several ways at once (encoder, input modalities, resolution, auxiliary task), so these results do not isolate which change mattered. It is not better for every patient.</p>
      </div>

      <div className="lesson">
        <h2>2 · Small lesions remained the hard part <ProvBadge kind="official-test" /></h2>
        <p>Even the best model reaches only {p.smallCovered} of {p.smallRegions} small regions (&lt;100 voxels) at the ≥5% overlap criterion, versus {p.regionsCovered} of {p.regions} regions overall. Dice by patient tumour burden is {fmt(research.sizeGroups[0].meanDice.proposed, 2)} for patients with 100–999 annotated voxels versus {fmt(research.sizeGroups[2].meanDice.proposed, 2)} for 10,000+. The baselines are near zero for the smallest burdens.</p>
        <p>Takeaway: report region coverage and burden-stratified scores next to Dice, and state the criterion. See <Link to="/small-lesions">small-lesion analysis</Link>.</p>
      </div>

      <div className="lesson">
        <h2>3 · Extra proposals raised recall but not Dice <ProvBadge kind="exploratory" /></h2>
        <p>In Notebook 29, adding zoom-model proposals lowered the zero-Dice count in some settings but added false-positive voxels, and the best proposal-adding setting still scored below the unmodified reference. The selected setting was a size filter (<code>filtered_15</code>), worth +{fmt(nb.nb29.dice - nb.nb27ref.dice, 4)} Dice on reused validation data across 60 candidates.</p>
        <p>Takeaway: recall gains must be paid for in false positives, and a recall-oriented change needs a precision-aware metric to be judged.</p>
      </div>

      <div className="lesson">
        <h2>4 · Later refinements were within noise, and selection on reused data is optimistic <ProvBadge kind="exploratory" /></h2>
        <p>NB41 (+{fmt(nb.nb41.delta!, 4)}) and NB42 (+{fmt(nb.nb42.delta!, 5)} over NB41) have descriptive bootstrap intervals that span zero, and leave-one-out recipe selection gave {fmt(nb.nb41.looDelta!, 4)} and {fmt(nb.nb42.looDelta!, 4)} respectively. NB45, a 4-modality 3-D model refit on 140 patients, scored {fmt(nb.nb45.dice, 3)} on validation, below the NB29 reference.</p>
        <Callout kind="flag" title="Do not present these as independent results">None of NB26–NB45 has an independent test evaluation. The NB42 gain over NB41 is not a statistically established improvement, and the validation partition has been reused many times.</Callout>
      </div>

      <div className="lesson">
        <h2>5 · External pretrained transfer has limited evidence</h2>
        <p>Notebooks 46–47 and 49–50 piloted external pretrained models and fusion on training-partition patients, with NB29 in-sample in those comparisons, external checkpoint provenance and inference approximations. Domain shift further limits interpretation. They are kept separate from the official four-model comparison and their numbers are not ingested into this site.</p>
      </div>

      <div className="lesson">
        <h2>6 · Metrics and grids need to travel with the numbers</h2>
        <ul className="tight">
          <li>Baseline validation used resized 160×160 ground truth; test and the proposed model used the native grid. Scores from the two are not directly comparable.</li>
          <li>NB29 itself, NB41/NB42 and NB45 quote slightly different values for the same NB29 reference Dice (spread ≈7e-6); we show them rather than choose one.</li>
          <li>Three definitions of “small region / component” coexist (official 26-conn &lt;100 voxels, any-overlap helper, NB29 18-conn &lt;150). They are labelled, never merged.</li>
          <li>Zero Dice does not always mean an empty mask; always show the confusion counts.</li>
        </ul>
        <p>These checks are surfaced on <Link to="/results">Results</Link> and in the verification table.</p>
      </div>

      <div className="lesson">
        <h2>7 · What this work does not show</h2>
        <ul className="tight">
          <li>No clinical validity, utility or safety claim. Research use only.</li>
          <li>No external or multi-site test. One dataset and one 30-patient test set.</li>
          <li>No per-lesion truth: connected annotation regions are not validated as distinct tumours.</li>
          <li>The viewer currently shows a synthetic phantom; real patient volumes and predictions are pending export.</li>
        </ul>
      </div>
    </>
  );
}
