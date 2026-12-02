import { useMemo, useState } from 'react';
import { CaseSelector } from '../components/CaseSelector';
import { SliceCanvas, planeAxisSize, type OverlayLayer, type Plane } from '../components/SliceCanvas';
import { Callout, PageHeader, SyntheticBanner } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { regionCoverage } from '../lib/components';
import { LABEL_COLORS } from '../lib/colors';
import { physicalVolumeMm3 } from '../lib/metrics';
import { int } from '../lib/researchFull';
import type { LoadedCase } from '../lib/caseLoader';

function largestRegionCentre(c: LoadedCase): [number, number, number] {
  const mask = { dims: c.dims, affine: c.affine, data: c.targets.whole };
  const cov = regionCoverage(mask, mask);
  const big = [...cov.regions].sort((a, b) => b.size - a.size)[0];
  return big ? (big.centroid.map(Math.round) as [number, number, number]) : [Math.floor(c.dims[0] / 2), Math.floor(c.dims[1] / 2), Math.floor(c.dims[2] / 2)];
}

const sliceFor = (plane: Plane, v: [number, number, number]) => (plane === 'axial' ? v[2] : plane === 'coronal' ? v[1] : v[0]);

export function Annotations() {
  const { loaded, loading, error } = useCases();
  const [modality, setModality] = useState('t1c');
  const [plane, setPlane] = useState<Plane>('axial');
  const [custom, setCustom] = useState<number | null>(null);
  const centre = useMemo(() => (loaded ? largestRegionCentre(loaded) : null), [loaded]);

  const rows = useMemo(() => {
    if (!loaded) return [];
    const L = loaded.labels;
    const only = (v: number): OverlayLayer => ({ data: L, colors: { [v]: LABEL_COLORS[v as 1 | 2 | 3].hex }, opacity: 0.75 });
    const all: OverlayLayer = { data: L, colors: { 1: LABEL_COLORS[1].hex, 2: LABEL_COLORS[2].hex, 3: LABEL_COLORS[3].hex }, opacity: 0.65 };
    const target = (arr: Uint8Array, hex: string): OverlayLayer => ({ data: arr, colors: { 1: hex }, opacity: 0.7 });
    return {
      classes: [
        { key: 'mri', title: 'MRI only', layers: [] as OverlayLayer[], caption: 'The image the annotators saw (here: the selected modality).' },
        { key: 'l1', title: 'Label 1 · necrotic / non-enhancing core', layers: [only(1)], caption: `${int(loaded.labelCounts[1])} voxels` },
        { key: 'l2', title: 'Label 2 · peritumoral edema', layers: [only(2)], caption: `${int(loaded.labelCounts[2])} voxels` },
        { key: 'l3', title: 'Label 3 · enhancing tumour', layers: [only(3)], caption: `${int(loaded.labelCounts[3])} voxels` },
        { key: 'all', title: 'All labels together', layers: [all], caption: 'Raw multiclass annotation.' },
      ],
      targets: [
        { key: 'whole', title: 'Whole tumour = labels 1+2+3', arr: loaded.targets.whole, hex: '#ffffff', note: 'Target of all patient-level Dice/IoU in the official comparison.' },
        { key: 'core', title: 'Tumour core = labels 1+3', arr: loaded.targets.core, hex: LABEL_COLORS[1].hex, note: 'Label 2 (edema) excluded.' },
        { key: 'enh', title: 'Enhancing = label 3', arr: loaded.targets.enhancing, hex: LABEL_COLORS[3].hex, note: 'Visible on T1 post-contrast.' },
        { key: 'ed', title: 'Edema = label 2', arr: loaded.targets.edema, hex: LABEL_COLORS[2].hex, note: 'Best seen on T2-FLAIR.' },
      ].map((t) => ({ ...t, layers: [target(t.arr, t.hex)] as OverlayLayer[], count: t.arr.reduce((s, v) => s + v, 0) })),
    };
  }, [loaded]);

  if (loading) return <p className="muted">Loading…</p>;
  if (error) return <Callout kind="flag" title="Case rejected">{error}</Callout>;
  if (!loaded || !centre || Array.isArray(rows)) return null;
  const base = loaded.modalityData[modality] ?? Object.values(loaded.modalityData)[0];
  const idx = custom ?? sliceFor(plane, centre);
  const n = planeAxisSize(plane, loaded.dims);

  return (
    <>
      <PageHeader title="Annotation gallery" lead="What the labels mean, one class at a time, and how the combined whole / core / enhancing / edema targets are built from them." />
      <CaseSelector />
      {loaded.entry.origin === 'synthetic' && <SyntheticBanner />}
      <Callout kind="info" title="Annotation classes, not diagnoses">
        These are the label classes in the dataset annotation scheme (background 0; core labels 1 and 3; edema label 2). The website does not infer pathology; it only displays and measures the supplied annotation.
      </Callout>
      <div className="toolbar">
        <div className="seg" role="radiogroup" aria-label="Modality">
          {loaded.modalities.map((m) => <button key={m.key} role="radio" aria-checked={m.key === modality} className={m.key === modality ? 'on' : ''} onClick={() => setModality(m.key)}>{m.label}</button>)}
        </div>
        <div className="seg" role="radiogroup" aria-label="Plane">
          {(['axial', 'coronal', 'sagittal'] as Plane[]).map((p) => <button key={p} role="radio" aria-checked={plane === p} className={plane === p ? 'on' : ''} onClick={() => { setPlane(p); setCustom(null); }}>{p}</button>)}
        </div>
        <label className="slider inline-slider"><span>Slice {Math.round(idx) + 1} / {n}</span>
          <input type="range" min={0} max={n - 1} value={Math.round(idx)} onChange={(e) => setCustom(+e.target.value)} aria-label="Slice" /></label>
        <button className="btn" onClick={() => setCustom(null)}>Centre on largest region</button>
      </div>
      <h2>Individual classes</h2>
      <div className="gallery">
        {rows.classes.map((r) => (
          <SliceCanvas key={r.key} dims={loaded.dims} affine={loaded.affine} base={base} layers={r.layers} plane={plane} index={idx} width={230} label={`${r.title}${r.caption ? ` — ${r.caption}` : ''}`} marker={centre} />
        ))}
      </div>
      <h2>Combined targets</h2>
      <p>Models in this project are scored against a <em>binary</em> target. Which classes are merged decides what a Dice score means, so every model entry in the data schema carries an explicit target.</p>
      <div className="gallery">
        {rows.targets.map((t) => (
          <SliceCanvas key={t.key} dims={loaded.dims} affine={loaded.affine} base={base} layers={t.layers} plane={plane} index={idx} width={230} label={`${t.title} — ${int(t.count)} voxels · ${int(Math.round(physicalVolumeMm3(t.count, loaded.affine)))} mm³. ${t.note}`} />
        ))}
      </div>
      <details>
        <summary>Label scheme and conversion rules</summary>
        <ul className="tight">
          <li><b>0</b> background · <b>1</b> necrotic / non-enhancing core · <b>2</b> peritumoral edema · <b>3</b> enhancing tumour.</li>
          <li>Whole tumour: any non-zero voxel. Core: labels 1 and 3. Enhancing: label 3. Edema: label 2.</li>
          <li>The Met-Seg style binary output is a whole-tumour mask and must never be interpreted as edema.</li>
          <li>Annotation volumes outside {'{0,1,2,3}'} or with non-integer labels are rejected at load, matching <code>brainmets/data.py</code>.</li>
          <li>Slices are drawn assuming canonical RAS+ axis order (the export applies <code>as_closest_canonical</code>); the explorer page uses the affine directly.</li>
        </ul>
      </details>
    </>
  );
}
