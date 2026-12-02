import { Link } from 'react-router-dom';
import { BarRows } from '../components/charts';
import { Callout, PageHeader, ProvBadge, Stat } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { fmt, MODEL_COLORS, modelInfo, officialRow, research } from '../lib/researchFull';

const CARDS = [
  { to: '/explorer', t: 'MRI explorer', d: 'Linked axial/coronal/sagittal views, four modalities, annotation / prediction / TP-FP-FN overlays with independent opacity.' },
  { to: '/compare', t: 'Compare models', d: 'Synchronised side-by-side panes with per-case scores and provenance.' },
  { to: '/annotations', t: 'Annotation gallery', d: 'Each label class, and how whole / core / enhancing / edema targets are formed.' },
  { to: '/small-lesions', t: 'Small-lesion analysis', d: 'Region coverage, tumour-burden strata, and why a good Dice can hide missed lesions.' },
  { to: '/failures', t: 'Failure gallery', d: 'Real patient-level failures and live synthetic failure modes, each explained.' },
  { to: '/results', t: 'Research results', d: 'Independent test, separate exploratory work, hyperparameters, verification and open discrepancies.' },
  { to: '/methods', t: 'Metrics & methods', d: 'Exact definitions, calculators, geometry rules, data partitions.' },
  { to: '/lessons', t: 'Lessons learned', d: 'What the experiments support — and what they do not.' },
  { to: '/data', t: 'Data & export', d: 'How real MRI volumes and masks will be added from JupyterHub, locally.' },
];

export function Overview() {
  const { realStatus } = useCases();
  const o = research.official;
  const p = officialRow('proposed');
  const flagged = research.checks.filter((c) => c.status === 'flag').length;
  return (
    <>
      <PageHeader title="Brain metastasis segmentation: an interactive research explorer"
        lead="A local, offline-capable companion to the experiments: view MRI with annotations and predictions, see exactly how each metric is computed, and read the results with their provenance attached." />

      <Callout kind={realStatus.state === 'present' ? 'ok' : 'warn'} title={realStatus.state === 'present' ? 'Real research export loaded' : 'Viewer is running on a synthetic phantom'}>
        {realStatus.state === 'present'
          ? 'Cases from your local export appear in the case selector. Statistics below come from the saved experiment artifacts.'
          : <>Actual MRI volumes and prediction masks are not part of this build; they will be exported separately from JupyterHub (<Link to="/data">how</Link>). Until then, every image you see is a clearly labelled synthetic phantom. All <b>statistics</b> on the site are real, taken read-only from the saved experiment files.</>}
      </Callout>

      <h2>Headline result <ProvBadge kind="official-test" /></h2>
      <div className="grid-3">
        <Stat value={fmt(p.meanDice, 3)} label="Proposed model mean patient Dice" sub={`vs ${fmt(o[0].meanDice, 3)} scratch U-Net · native grid, 30 held-out patients`} />
        <Stat value={`${p.regionsCovered}/${p.regions}`} label="annotated regions with ≥5% overlap" sub={`${p.smallCovered}/${p.smallRegions} of the small ones (<100 voxels)`} />
        <Stat value={`${p.zeroDice}/30`} label="zero-Dice patients" sub={`scratch U-Net: ${o[0].zeroDice}/30`} />
      </div>
      <div style={{ marginTop: '1rem' }}>
        <BarRows ariaLabel="Mean patient Dice on the independent test, four models" rows={o.map((r) => ({ label: modelInfo(r.model).short, value: r.meanDice, color: MODEL_COLORS[r.model], ci: r.dice95 }))} />
        <p className="small muted">Whiskers: saved 95% patient-level bootstrap interval. The intervals overlap each other individually; the paired comparison (Results page) is the stronger statement. Research use only.</p>
      </div>

      <h2>How to read the evidence</h2>
      <div className="grid-2">
        <div className="card"><h3><ProvBadge kind="official-test" /></h3><p className="small">One locked evaluation on 30 patients never used for training or selection. The only independent estimate here.</p></div>
        <div className="card"><h3><ProvBadge kind="exploratory" /></h3><p className="small">Later ensembles and refinements, selected on the reused 30-patient validation partition. Never presented as test results.</p></div>
        <div className="card"><h3><ProvBadge kind="validation" /></h3><p className="small">Historical validation scores; baselines use a resized grid and are not comparable with native-grid scores.</p></div>
        <div className="card"><h3><ProvBadge kind="synthetic" /></h3><p className="small">Procedural phantom and scripted predictions used to develop and test the viewer. No research score is attached.</p></div>
      </div>
      <p>Data verification: {research.checks.length} numeric checks against the handoff document and recomputation; <b className="flagc">{flagged} flagged</b> (a small unexplained spread between three quoted values of the NB29 reference Dice). {research.discrepancies.length} open notes are listed on the <Link to="/results">Results page</Link>.</p>

      <h2>Explore</h2>
      <div className="grid-3">
        {CARDS.map((c) => <Link key={c.to} to={c.to} className="card"><h3>{c.t}</h3><p className="small muted">{c.d}</p></Link>)}
        <Link to="/present" className="card"><h3>Presentation mode</h3><p className="small muted">Full-screen, keyboard-driven slides built from the same verified data. Works offline.</p></Link>
      </div>
    </>
  );
}
