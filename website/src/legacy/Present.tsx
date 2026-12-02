import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BarRows, GroupedColumns } from '../components/charts';
import { SliceCanvas } from '../components/SliceCanvas';
import { Callout, Legend, ProvBadge, Stat } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { ERROR_COLORS, LABEL_COLORS } from '../lib/colors';
import { errorMap } from '../lib/metrics';
import { fmt, MODEL_COLORS, modelInfo, officialRow, research } from '../lib/researchFull';

function useSlides(): { title: string; node: ReactNode }[] {
  const { loaded } = useCases();
  const o = research.official;
  const p = officialRow('proposed');
  const ex = Object.fromEntries(research.exploratory.map((e) => [e.id, e]));
  return useMemo(() => {
    const viewer = loaded && (() => {
      const c = loaded.models.find((m) => m.entry.id === 'syn-b' && m.status === 'ok') ?? loaded.models.find((m) => m.status === 'ok');
      const zc = Math.round(loaded.dims[2] / 2);
      return (
        <div className="gallery" style={{ justifyContent: 'center' }}>
          <SliceCanvas dims={loaded.dims} affine={loaded.affine} base={loaded.modalityData.t2f ?? Object.values(loaded.modalityData)[0]} plane="axial" index={zc - 2} width={320}
            layers={[{ data: loaded.labels, colors: { 1: LABEL_COLORS[1].hex, 2: LABEL_COLORS[2].hex, 3: LABEL_COLORS[3].hex }, opacity: 0.6 }]} label="Annotation classes (synthetic phantom, T2-FLAIR)" />
          {c?.mask && c.truth && <SliceCanvas dims={loaded.dims} affine={loaded.affine} base={loaded.modalityData.t1c ?? Object.values(loaded.modalityData)[0]} plane="axial" index={zc - 2} width={320}
            layers={[{ data: errorMap(c.mask, c.truth), colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, opacity: 0.7 }]} label="TP / FP / FN of a scripted prediction (synthetic)" />}
        </div>
      );
    })();
    return [
      { title: 'Title', node: (<><h1>Segmenting brain metastases on MRI</h1><p className="lead">Transfer learning, multimodal input — and where small lesions still fail.</p><p className="muted">Independent test: 30 held-out patients · research use only · all processing local</p></>) },
      { title: 'Evidence levels', node: (<><h2>Three kinds of evidence, kept apart</h2>
        <div className="grid-3">
          <div className="card"><ProvBadge kind="official-test" /><p>One locked evaluation on {research.split.test} patients never used for training or selection.</p></div>
          <div className="card"><ProvBadge kind="validation" /><p>{research.split.validation}-patient validation partition: used for selection, so not independent.</p></div>
          <div className="card"><ProvBadge kind="exploratory" /><p>Later ensembles selected on reused validation data. Never presented as test results.</p></div>
        </div></>) },
      { title: 'Official result', node: (<><h2>Independent test: mean patient Dice</h2>
        <BarRows ariaLabel="Mean patient Dice on the independent test, four models" rows={o.map((r) => ({ label: modelInfo(r.model).short, value: r.meanDice, color: MODEL_COLORS[r.model], ci: r.dice95 }))} />
        <p className="small muted">Native grid · whiskers: saved 95% patient bootstrap interval</p></>) },
      { title: 'Paired gains', node: (<><h2>Paired gain of the proposed model</h2>
        <div className="grid-3">{research.paired.map((x) => <Stat key={x.baseline} value={`+${fmt(x.meanGain, 3)}`} label={`vs ${modelInfo(x.baseline).short}`} sub={`95% [${fmt(x.ci[0], 3)}, ${fmt(x.ci[1], 3)}] · better/tied/worse ${x.better}/${x.tied}/${x.worse}`} />)}</div>
        <p className="small muted">Effect estimates with bootstrap intervals — not p-values. Better for most patients, not all.</p></>) },
      { title: 'Small lesions', node: (<><h2>Small lesions are the hard part</h2>
        <div className="grid-3">
          <Stat value={`${p.regionsCovered}/${p.regions}`} label="regions with ≥5% overlap" prov="official-test" />
          <Stat value={`${p.smallCovered}/${p.smallRegions}`} label="small regions (&lt;100 voxels)" sub={`${p.smallRegions - p.smallCovered} still missed`} prov="official-test" />
          <Stat value={fmt(research.sizeGroups[0].meanDice.proposed, 2)} label="Dice, patients with 100–999 voxels" sub={`vs ${fmt(research.sizeGroups[2].meanDice.proposed, 2)} for 10,000+`} prov="official-test" />
        </div>
        <GroupedColumns ariaLabel="Mean Dice by tumour burden" groups={research.sizeGroups.map((g) => ({ label: g.label, sub: `${g.nPatients} patients`, values: g.meanDice }))} series={research.models.map((m) => ({ id: m.id, name: m.short, color: MODEL_COLORS[m.id] }))} /></>) },
      { title: 'Viewer', node: (<><h2>What the model sees and misses</h2>{viewer}<Legend mode="all" /><Callout kind="warn" title="Synthetic phantom">Images in this slide are procedurally generated, not patients. Real cases will be exported separately.</Callout></>) },
      { title: 'Exploratory', node: (<><h2>Later refinements: within noise</h2>
        <BarRows ariaLabel="Exploratory validation Dice" rows={research.exploratory.map((e) => ({ label: e.id.toUpperCase().replace('NB27REF', 'NB27 ref'), value: e.dice, color: e.id === 'nb45' ? '#ff6b8b' : '#ffb454', hatched: true }))} />
        <p>NB42 over NB41: +{fmt(ex.nb42.delta!, 5)}, interval spans zero. Validation only — no independent test.</p></>) },
      { title: 'Lessons', node: (<><h2>Lessons</h2><ul>
        <li>Pretrained encoders and multimodal input improved the main pipeline.</li>
        <li>Small lesions remain hard; report region coverage, not Dice alone.</li>
        <li>Extra proposals raised recall but not Dice.</li>
        <li>Selection on reused validation data is optimistic.</li>
        <li>Carry the grid and metric definition with every number.</li></ul></>) },
      { title: 'Limits', node: (<><h2>What this does not show</h2><ul>
        <li>No clinical validity or utility claim.</li><li>One dataset; 30 test patients.</li>
        <li>Connected regions are not validated distinct tumours.</li><li>{research.discrepancies.length} open data notes — see Results.</li></ul>
        <p><Link to="/results">Open the full results →</Link></p></>) },
    ];
  }, [loaded, o, p, ex]);
}

export function Present() {
  const slides = useSlides();
  const [i, setI] = useState(0);
  const nav = useNavigate();
  const go = useCallback((n: number) => setI(Math.max(0, Math.min(slides.length - 1, n))), [slides.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); setI((c) => Math.min(slides.length - 1, c + 1)); }
      else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); setI((c) => Math.max(0, c - 1)); }
      else if (e.key === 'Home') setI(0);
      else if (e.key === 'End') setI(slides.length - 1);
      else if (e.key === 'Escape') nav('/');
      else if (e.key.toLowerCase() === 'f') { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [slides.length, nav]);
  return (
    <div className="deck" role="region" aria-label="Presentation" aria-roledescription="carousel">
      <section className="deck-slide" aria-label={`Slide ${i + 1} of ${slides.length}: ${slides[i].title}`} aria-live="polite">{slides[i].node}</section>
      <div className="deck-progress" style={{ width: `${((i + 1) / slides.length) * 100}%` }} />
      <div className="deck-bar">
        <button className="btn" onClick={() => go(i - 1)} disabled={i === 0}>← Prev</button>
        <button className="btn" onClick={() => go(i + 1)} disabled={i === slides.length - 1}>Next →</button>
        <span>{i + 1} / {slides.length} · {slides[i].title}</span>
        <span className="grow" />
        <span className="small">← → navigate · F fullscreen · Esc exit</span>
        <Link to="/" className="btn" style={{ textDecoration: 'none' }}>Exit</Link>
      </div>
    </div>
  );
}
