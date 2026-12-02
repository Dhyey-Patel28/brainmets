import { useState } from 'react';
import { Callout, PageHeader } from '../components/ui';
import { useCases } from '../lib/CaseContext';
import { validateManifest } from '../lib/manifest';
import { buildSyntheticBundle } from '../synthetic/syntheticCase';

const EXAMPLE = `{
  "schemaVersion": 1,
  "generatedUtc": "2026-12-01T12:00:00Z",
  "cases": [{
    "id": "DEMO-01",
    "partition": "test",
    "origin": "research",
    "description": "Anonymous demo case chosen to show a missed small lesion",
    "modalities": [
      { "key": "t1c", "label": "T1 post-contrast", "path": "cases/DEMO-01/t1c.nii.gz" },
      { "key": "t2f", "label": "T2-FLAIR",        "path": "cases/DEMO-01/t2f.nii.gz" }
    ],
    "annotation": { "path": "cases/DEMO-01/annotation.nii.gz",
                    "labelMap": { "1": "necrotic core", "2": "edema", "3": "enhancing tumour" },
                    "wholeTumor": "nonzero" },
    "models": [{
      "id": "proposed", "name": "Proposed ResNet50", "notebook": "24", "target": "whole",
      "path": "cases/DEMO-01/pred_proposed.nii.gz", "scoreGrid": "native",
      "metricDefinition": "binary whole-tumour Dice/IoU, mean over patients", "threshold": 0.5,
      "recipe": "epoch 6, aux blend 0.25",
      "savedMetric": { "dice": 0.50, "iou": 0.33, "source": "placeholder-example: cite the CSV row you copied this from" }
    }],
    "shape": [240, 240, 155],
    "affine": [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
  }]
}`;

export function DataExport() {
  const { realStatus } = useCases();
  const [text, setText] = useState('');
  const [result, setResult] = useState<{ ok: boolean; errors: string[] } | null>(null);
  const syn = buildSyntheticBundle().manifest;

  const run = () => {
    try { setResult(validateManifest(JSON.parse(text))); } catch (e) { setResult({ ok: false, errors: [`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`] }); }
  };

  return (
    <>
      <PageHeader title="Data status and export" lead="How real patient volumes and prediction masks will reach this viewer — locally, and only after export from JupyterHub." />

      <h2>Current status</h2>
      <div className="grid-2">
        <div className="card"><h3>Synthetic phantom</h3><p className="small">Always available: {syn.cases[0].modalities.length} modalities, annotation labels 0–3, {syn.cases[0].models.length} scripted prediction failure modes. Generated in the browser; deterministic.</p></div>
        <div className="card"><h3>Real research export</h3>
          {realStatus.state === 'checking' && <p className="small">Checking…</p>}
          {realStatus.state === 'absent' && <p className="small"><b>Not present.</b> Expected at <code>website/public/data/real/manifest.json</code>. No patient data is bundled with this site.</p>}
          {realStatus.state === 'present' && <p className="small pass"><b>Loaded</b> {realStatus.manifest.cases.length} case(s) from <code>public/data/real/</code>. They appear in the Case selector on every viewer page.</p>}
          {realStatus.state === 'invalid' && <><p className="small flagc"><b>Manifest rejected</b> — nothing was loaded:</p><ul className="tight small">{realStatus.errors.slice(0, 12).map((e) => <li key={e}>{e}</li>)}</ul></>}
        </div></div>

      <Callout kind="ok" title="Privacy model">
        Everything runs in your browser tab. Volumes are read from this origin (<code>/data/real/…</code>) or from synthetic generation, decoded locally and displayed with WebGL; they are never uploaded. The production build ships a Content-Security-Policy that blocks any request to another origin. <code>public/data/real/</code>, <code>public/private/</code> and <code>private/</code> are git-ignored. Do not deploy a build that contains real data to a public host.
      </Callout>

      <h2>What to export from JupyterHub</h2>
      <ol className="tight">
        <li>Choose an <b>authorised</b> set of cases and give each an anonymous demo ID (e.g. <code>DEMO-01</code>, never the original patient ID).</li>
        <li>For each case, load the original NIfTIs with <code>brainmets.data.load_aligned</code> (canonical RAS+, geometry checked), write the four modalities, the multiclass annotation (labels 0–3) and one <b>binary 0/1</b> mask per model, all on the <b>same grid and affine</b>.</li>
        <li>Write <code>manifest.json</code> (schema below). Copy the folder to <code>website/public/data/real/</code>. Reload — the cases appear.</li>
        <li>Optionally put the notebook’s saved per-patient metric in <code>savedMetric</code>; the viewer recomputes Dice from the masks and shows both so a mismatch is visible.</li>
      </ol>
      <p>The exact, step-by-step notebook specification and a ready-to-run export cell are in <code>website/docs/EXPORT_SPEC.md</code> and <code>website/export/export_for_website.py</code>; the field-by-field schema is in <code>website/docs/DATA_SCHEMA.md</code> with a machine-readable <code>website/schema/case-manifest.schema.json</code>.</p>

      <h3>Layout</h3>
      <pre className="formula">{`website/public/data/real/
  manifest.json
  cases/DEMO-01/
    t1n.nii.gz  t1c.nii.gz  t2w.nii.gz  t2f.nii.gz   (any subset; same grid)
    annotation.nii.gz                                  (uint8 labels 0,1,2,3)
    pred_<model-id>.nii.gz                             (uint8 0/1, one per model; omit => "unavailable")`}</pre>

      <h3>Rules the loader enforces</h3>
      <ul className="tight">
        <li>All paths relative, forward-slash, no <code>..</code>, no URL scheme, extension <code>.nii</code> or <code>.nii.gz</code>.</li>
        <li>Identical 3-D shape and affine across every file of a case (atol 1e-3, rtol 1e-4); the header must declare an sform or qform. Mismatch ⇒ the case or that model is <b>rejected</b> with the reason. No resampling.</li>
        <li>Annotation values must be integers in {'{0,1,2,3}'}. Predictions must be exactly 0/1 (threshold before export; probability maps are rejected).</li>
        <li>A model with no <code>path</code> is shown as <b>unavailable</b>, never scored as zero.</li>
        <li><code>origin: "research"</code> and <code>partition: "synthetic"</code> cannot be mixed; case IDs that look like original BraTS identifiers are rejected.</li>
        <li>Each model states its <code>target</code> (whole/core/enhancing/edema), score grid, metric definition and optional threshold/recipe.</li>
      </ul>

      <h2>Validate a manifest</h2>
      <p className="small muted">Checks structure and rules only (it cannot see your files). Runs entirely in this page.</p>
      <div className="chips"><button className="chip" onClick={() => { setText(EXAMPLE); setResult(null); }}>Insert example</button><button className="chip" onClick={() => { setText(JSON.stringify(syn, null, 2)); setResult(null); }}>Insert synthetic manifest</button></div>
      <textarea className="json" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Manifest JSON" rows={14} placeholder="Paste manifest.json here" />
      <p><button className="btn primary" onClick={run} disabled={!text.trim()}>Validate</button></p>
      {result && (result.ok
        ? <Callout kind="ok" title="Manifest is valid">Structure and rules pass. File geometry is checked when the case is loaded.</Callout>
        : <Callout kind="flag" title={`${result.errors.length} problem(s)`}><ul className="tight">{result.errors.slice(0, 40).map((e, i) => <li key={i}>{e}</li>)}</ul></Callout>)}
      <details><summary>Example manifest</summary><pre className="formula">{EXAMPLE}</pre></details>
    </>
  );
}
