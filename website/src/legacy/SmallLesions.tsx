import { useMemo, useState } from 'react';
import { BarRows, GroupedColumns } from '../components/charts';
import { CaseSelector } from '../components/CaseSelector';
import { SliceCanvas } from '../components/SliceCanvas';
import { Callout, PageHeader, ProvBadge, Stat, SyntheticBanner } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { anyOverlapStats, regionCoverage } from '../lib/components';
import { ERROR_COLORS, LABEL_COLORS } from '../lib/colors';
import { errorMap } from '../lib/metrics';
import { highDiceMissedSmall } from '../lib/failures';
import { fmt, int, MODEL_COLORS, modelInfo, officialRow, patientRows, pct, research, type ModelId } from '../lib/researchFull';
import type { Connectivity } from '../lib/types';

export function SmallLesions() {
  const p = officialRow('proposed');
  const rows = research.official;
  const [model, setModel] = useState<ModelId>('proposed');
  return (
    <>
      <PageHeader title="Small-lesion analysis" lead="Patient-level Dice is dominated by large tumours. This page counts how many annotated connected regions a model actually reaches, and how that depends on lesion size." />
      <div className="grid-3">
        <Stat value={`${p.smallCovered}/${p.smallRegions}`} label="small regions (<100 voxels) with ≥5% overlap" sub={`proposed model · ${pct(p.smallCovered / p.smallRegions)} · ${p.smallRegions - p.smallCovered} missed`} prov="official-test" />
        <Stat value={`${p.regionsCovered}/${p.regions}`} label="all annotated regions with ≥5% overlap" sub={`proposed model · ${pct(p.regionsCovered / p.regions)}`} prov="official-test" />
        <Stat value={`${rows[0].smallCovered}/${rows[0].smallRegions}`} label="small regions reached by the scratch U-Net" sub={`frozen and fine-tuned ResNet18: ${officialRow('frozen').smallCovered}/24 each`} prov="official-test" />
      </div>

      <h2>Region coverage by model <ProvBadge kind="official-test" /></h2>
      <div className="grid-2">
        <div>
          <h3>All annotated regions (of 108)</h3>
          <BarRows ariaLabel="Share of all annotated regions covered by at least 5% overlap, by model" rows={rows.map((r) => ({ label: modelInfo(r.model).short, value: r.regionsCovered / r.regions, color: MODEL_COLORS[r.model], tag: `${r.regionsCovered}/${r.regions} · ${pct(r.regionsCovered / r.regions, 0)}` }))} />
        </div>
        <div>
          <h3>Small regions only (of 24, &lt;100 voxels)</h3>
          <BarRows ariaLabel="Share of small annotated regions covered by at least 5% overlap, by model" rows={rows.map((r) => ({ label: modelInfo(r.model).short, value: r.smallCovered / r.smallRegions, color: MODEL_COLORS[r.model], tag: `${r.smallCovered}/${r.smallRegions} · ${pct(r.smallCovered / r.smallRegions, 0)}` }))} />
        </div>
      </div>
      <Callout kind="warn" title="Read the criterion before the number">
        A region is “covered” when ≥5% of that region’s voxels overlap the prediction (26-connected annotated regions; small = strictly under 100 voxels). Connected annotation regions are not clinically validated distinct tumours, and this is overlap, not centre-distance detection recall. The proposed model still misses {p.smallRegions - p.smallCovered} of {p.smallRegions} small regions.
      </Callout>

      <h2>Dice by patient tumour burden <ProvBadge kind="official-test" /></h2>
      <p>Patients are binned by <em>total</em> annotated voxels, not by individual lesion size. Low-burden patients are where every model struggles and where the proposed model’s advantage is largest in relative terms.</p>
      <GroupedColumns ariaLabel="Mean patient Dice by total annotated tumour voxels, for four models"
        groups={research.sizeGroups.map((g) => ({ label: g.label, sub: `${g.nPatients} patients`, values: g.meanDice }))}
        series={research.models.map((m) => ({ id: m.id, name: m.short, color: MODEL_COLORS[m.id] }))} />
      <div className="chart-legend">{research.models.map((m) => <span key={m.id} className="swatch"><i style={{ background: MODEL_COLORS[m.id] }} />{m.short}</span>)}</div>

      <h2>Why a good Dice can hide missed regions</h2>
      <p>Pooling a few very large lesions with several tiny ones lets the large lesions dominate every overlap-based score. These real patients (anonymised) have proposed-model Dice of at least 0.70 yet still miss some small regions:</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Patient</th><th className="num">Dice</th><th className="num">Annotated voxels</th><th className="num">Small regions</th><th className="num">Small ≥5%</th><th className="num">Missed</th></tr></thead>
        <tbody>
          {highDiceMissedSmall().map((c) => (
            <tr key={c.key}><td>{c.patient}</td><td className="num">{fmt(c.row.dice, 3)}</td><td className="num">{int(c.row.truthVoxels)}</td><td className="num">{c.row.smallRegions}</td><td className="num">{c.row.smallCovered}</td><td className="num flagc">{c.row.smallRegions - c.row.smallCovered}</td></tr>
          ))}
        </tbody></table></div>
      <ProvBadge kind="official-test" />

      <h2>Per-patient table</h2>
      <div className="seg" role="radiogroup" aria-label="Model for per-patient table">
        {research.models.map((m) => <button key={m.id} role="radio" aria-checked={model === m.id} className={model === m.id ? 'on' : ''} onClick={() => setModel(m.id)}>{m.short}</button>)}
      </div>
      <div className="table-wrap" style={{ marginTop: '0.6rem', maxHeight: 420, overflow: 'auto' }}><table>
        <thead><tr><th>Patient</th><th className="num">Dice</th><th className="num">Annotated voxels</th><th className="num">Regions ≥5%</th><th className="num">Small ≥5%</th></tr></thead>
        <tbody>
          {[...patientRows(model)].sort((a, b) => a.dice - b.dice).map((r) => (
            <tr key={r.patient}><td>{r.patient}</td><td className="num">{fmt(r.dice, 3)}</td><td className="num">{int(r.truthVoxels)}</td><td className="num">{r.regionsCovered}/{r.regions}</td><td className="num">{r.smallCovered}/{r.smallRegions}</td></tr>
          ))}
        </tbody></table></div>

      <h2>Definition explorer <span className="prov prov-synthetic">Synthetic</span></h2>
      <p>The same code path that powers the viewer’s live metrics, applied to the synthetic phantom. Change the criterion and watch the count move: this is why the criterion has to be reported with the number.</p>
      <DefinitionExplorer />
    </>
  );
}

function DefinitionExplorer() {
  const { loaded, loading } = useCases();
  const [modelId, setModelId] = useState('syn-b');
  const [minOverlap, setMinOverlap] = useState(5);
  const [small, setSmall] = useState(100);
  const [conn, setConn] = useState<Connectivity>(26);

  const model = loaded?.models.find((m) => m.entry.id === modelId && m.status === 'ok');
  const result = useMemo(() => {
    if (!loaded || !model?.mask) return null;
    const pm = { dims: loaded.dims, affine: loaded.affine, data: model.mask };
    const tm = { dims: loaded.dims, affine: loaded.affine, data: model.truth! };
    return { cov: regionCoverage(pm, tm, { minOverlapFraction: minOverlap / 100, smallBelowVoxels: small, connectivity: conn }), lenient: anyOverlapStats(pm, tm) };
  }, [loaded, model, minOverlap, small, conn]);
  const em = useMemo(() => (model?.mask && model.truth ? errorMap(model.mask, model.truth) : null), [model]);
  if (loading || !loaded) return <p className="muted">Loading phantom…</p>;
  const synthetic = loaded.entry.origin === 'synthetic';
  const biggest = result ? [...result.cov.regions].sort((a, b) => b.size - a.size)[0] : null;
  return (
    <div className="card">
      <CaseSelector />
      {synthetic && <SyntheticBanner />}
      <div className="toolbar">
        <label className="field inline"><span>Prediction</span>
          <select value={modelId} onChange={(e) => setModelId(e.target.value)}>
            {loaded.models.filter((m) => m.status === 'ok').map((m) => <option key={m.entry.id} value={m.entry.id}>{m.entry.name}</option>)}
          </select></label>
        <label className="slider inline-slider"><span>Min overlap of region: {minOverlap}%</span><input type="range" min={0} max={50} step={1} value={minOverlap} onChange={(e) => setMinOverlap(+e.target.value)} /></label>
        <label className="slider inline-slider"><span>Small = under {small} voxels</span><input type="range" min={10} max={300} step={5} value={small} onChange={(e) => setSmall(+e.target.value)} /></label>
        <div className="seg" role="radiogroup" aria-label="Connectivity">{([6, 18, 26] as Connectivity[]).map((c) => <button key={c} role="radio" aria-checked={conn === c} className={conn === c ? 'on' : ''} onClick={() => setConn(c)}>{c}-conn</button>)}</div>
      </div>
      {result && model && em && (
        <div className="grid-2">
          <div>
            <div className="gallery">
              {biggest && <SliceCanvas dims={loaded.dims} affine={loaded.affine} base={loaded.modalityData.t1c ?? Object.values(loaded.modalityData)[0]} plane="axial" index={Math.round(biggest.centroid[2])} width={250}
                layers={[{ data: em, colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, opacity: 0.7 }]} label="Largest region, TP / FP / FN" />}
              <SliceCanvas dims={loaded.dims} affine={loaded.affine} base={loaded.modalityData.t1c ?? Object.values(loaded.modalityData)[0]} plane="axial"
                index={Math.round(([...result.cov.regions].filter((r) => r.small).sort((a, b) => a.size - b.size).slice(-1)[0] ?? biggest!).centroid[2])} width={250}
                layers={[{ data: em, colors: { 1: ERROR_COLORS[1].hex, 2: ERROR_COLORS[2].hex, 3: ERROR_COLORS[3].hex }, opacity: 0.7 }]} label="A small region, TP / FP / FN" />
            </div>
            <table className="compact" style={{ marginTop: '0.8rem' }}><tbody>
              <tr><th>Dice (whole tumour)</th><td className="mono">{fmt(model.metrics!.dice, 3)}</td></tr>
              <tr><th>Regions covered (current criterion)</th><td className="mono">{result.cov.nCovered}/{result.cov.nRegions}</td></tr>
              <tr><th>Small regions covered (current criterion)</th><td className="mono">{result.cov.nSmallCovered}/{result.cov.nSmall}</td></tr>
              <tr><th>Lenient “any overlap” helper (<code>overlap_component_stats</code>)</th><td className="mono">{result.lenient.detected}/{result.lenient.nRegions} detected, {result.lenient.falsePositiveComponents} FP components</td></tr>
            </tbody></table>
          </div>
          <div className="table-wrap" style={{ maxHeight: 340, overflow: 'auto' }}><table>
            <thead><tr><th>Region</th><th className="num">Voxels</th><th className="num">Overlap</th><th className="num">Fraction</th><th>Small</th><th>Covered</th></tr></thead>
            <tbody>
              {[...result.cov.regions].sort((a, b) => a.size - b.size).map((r) => (
                <tr key={r.label} className={!r.covered ? 'row-flag' : ''}>
                  <td>#{r.label}</td><td className="num">{int(r.size)}</td><td className="num">{int(r.overlap)}</td><td className="num">{pct(r.fraction, 1)}</td>
                  <td>{r.small ? 'yes' : ''}</td><td>{r.covered ? <span className="pass">yes</span> : <span className="flagc">no</span>}</td>
                </tr>
              ))}
            </tbody></table></div>
        </div>
      )}
      <p className="small muted"><i className="dot" style={{ background: LABEL_COLORS[3].hex }} />Official setting: 26-connected, ≥5%, small &lt; 100 voxels. Notebook 29’s component filter uses 18-connectivity and a different 150-voxel diagnostic; those definitions are deliberately not merged with the official coverage metric.</p>
    </div>
  );
}
