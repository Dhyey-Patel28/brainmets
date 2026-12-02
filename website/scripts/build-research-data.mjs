#!/usr/bin/env node
/**
 * Build src/data/research.generated.json from the saved experiment artifacts.
 *
 * READ-ONLY with respect to the research repository: this script only reads
 * ../data/** and only writes inside website/. It never runs a notebook, a model
 * or an evaluation. It recomputes every headline number from the patient-level
 * artifacts and records each comparison against the handoff document as a
 * "check" so that the website can show verified / flagged status.
 *
 * Patient identifiers are replaced with anonymous labels (T01.., V01..). The
 * mapping is written to website/private/id_map.local.json (git-ignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(here, '..');
const dataRoot = path.resolve(siteRoot, '..', 'data');
const outFile = path.join(siteRoot, 'src', 'data', 'research.generated.json'); // full, local only (git-ignored)
const publicFile = path.join(siteRoot, 'src', 'data', 'research.public.json'); // aggregate-only, safe to distribute

// Clean-install behaviour: the research repository is not required to build or test the site. Without ../data the
// committed aggregate snapshot is used as is; the patient-level checks then skip (see src/lib/researchFull.ts).
// The research repository also tracks an empty data/.gitkeep in a clean clone.
if (!fs.existsSync(dataRoot) || fs.readdirSync(dataRoot).every((name) => name === '.gitkeep')) {
  if (fs.existsSync(publicFile)) {
    console.warn(`[research-data] No research artifacts present; using ${path.relative(siteRoot, publicFile)}`);
    process.exit(0);
  }
  console.error(`[research-data] Experiment artifacts not found at ${dataRoot} and no aggregate snapshot (${path.relative(siteRoot, publicFile)}) exists.`);
  process.exit(1);
}

// ---------------------------------------------------------------- helpers
const sources = {}; // project-relative path -> sha256
function read(rel) {
  const abs = path.join(dataRoot, rel);
  const buf = fs.readFileSync(abs);
  sources[`data/${rel}`] = crypto.createHash('sha256').update(buf).digest('hex');
  return buf.toString('utf8').replace(/^﻿/, '');
}
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.length > 1 || r[0] !== '').map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
const csv = (rel) => parseCsv(read(rel));
const json = (rel) => JSON.parse(read(rel));
const num = (v) => (v === '' || v === undefined ? null : Number(v));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const MODELS = [
  { id: 'scratch', name: 'Scratch U-Net', short: 'Scratch', notebook: '03', grid: 'resized 160×160 (validation); native canonical grid (test)', trained: 'from scratch' },
  { id: 'frozen', name: 'Frozen ResNet18 U-Net', short: 'Frozen R18', notebook: '05', grid: 'resized 160×160 (validation); native canonical grid (test)', trained: 'frozen ImageNet encoder' },
  { id: 'finetuned', name: 'Fine-tuned ResNet18 U-Net', short: 'Fine-tuned R18', notebook: '06', grid: 'resized 160×160 (validation); native canonical grid (test)', trained: 'fine-tuned ImageNet encoder' },
  { id: 'proposed', name: 'Proposed ResNet50', short: 'Proposed R50', notebook: '20', grid: 'native canonical grid (NB24 parity validation and test)', trained: 'multimodal T2-FLAIR + T1c + T2w, multitask core/edema' },
];
const modelId = Object.fromEntries(MODELS.map((m) => [m.name, m.id]));

const checks = [];
let checkSeq = 0;
/** claim: value stated in the handoff document; artifact: value in the saved file; recomputed: independent recomputation (optional). */
function check({ label, claim, artifact, recomputed, claimTol = 6e-8, recompTol = 1e-9, note = '', source }) {
  const claimOk = claim === undefined || claim === null || Math.abs(claim - artifact) <= claimTol;
  const recOk = recomputed === undefined || Math.abs(recomputed - artifact) <= recompTol;
  checks.push({
    id: `c${String(++checkSeq).padStart(3, '0')}`,
    label, source,
    claim: claim ?? null, artifact, recomputed: recomputed ?? null,
    status: claimOk && recOk ? 'pass' : 'flag',
    note,
  });
}

// ---------------------------------------------------------------- sources
const splits = csv('splits.csv');
const lock = json('final_eval_24/evaluation_lock.json');
const finalSummary = json('final_eval_24/final_summary.json');
const testSummary = csv('final_eval_24/test_model_summary.csv');
const testPatients = csv('final_eval_24/test_patient_metrics.csv');
const coverage = csv('final_report_25/connected_region_coverage.csv');
const sizeGroupsRaw = csv('final_report_25/patient_size_groups.csv');
const bootstrap = csv('final_report_25/bootstrap_dice_intervals.csv');
const paired = csv('final_report_25/paired_bootstrap.csv');
const official48 = csv('final_report_48/official_model_comparison.csv');
const hyper = csv('final_report_48/hyperparameter_comparison.csv');
const exploratory48 = csv('final_report_48/exploratory_validation.csv');
const nb29 = json('optimization_29/validation_selected_setting.json');
const nb29Settings = csv('optimization_29/all_setting_summary.csv');
const nb29Patients = csv('optimization_29/all_settings_by_validation_patient.csv');
const nb29Components = csv('optimization_29/component_error_diagnostics.csv');
const nb41 = json('optimization_41/validation_selected_setting.json');
const nb42 = json('optimization_42/validation_selected_setting.json');
const nb45 = json('optimization_45/validation_selected_setting.json');
const inventory = csv('final_report_48/notebook_inventory.csv');
const reportManifest = json('final_report_25/report_manifest.json');

// ---------------------------------------------------------------- anonymisation
const testIds = splits.filter((r) => r.split === 'test').map((r) => r.patient_id).sort();
const valIds = splits.filter((r) => r.split === 'val').map((r) => r.patient_id).sort();
const anon = {};
testIds.forEach((id, i) => { anon[id] = `T${String(i + 1).padStart(2, '0')}`; });
valIds.forEach((id, i) => { anon[id] = `V${String(i + 1).padStart(2, '0')}`; });
const counts = { train: 0, val: 0, test: 0 };
splits.forEach((r) => { counts[r.split]++; });
check({ label: 'Original split: training patients', claim: 140, artifact: counts.train, claimTol: 0, source: 'data/splits.csv' });
check({ label: 'Original split: validation patients', claim: 30, artifact: counts.val, claimTol: 0, source: 'data/splits.csv' });
check({ label: 'Original split: test patients', claim: 30, artifact: counts.test, claimTol: 0, source: 'data/splits.csv' });
for (const id of Object.keys(anon)) if (!anon[id]) throw new Error('anonymisation failed');

fs.mkdirSync(path.join(siteRoot, 'private'), { recursive: true });
fs.writeFileSync(path.join(siteRoot, 'private', 'id_map.local.json'), JSON.stringify(anon, null, 2));

// ---------------------------------------------------------------- official test
const patients = testPatients.map((r) => ({
  patient: anon[r.patient_id],
  model: modelId[r.model],
  dice: num(r.dice), iou: num(r.iou),
  predVoxels: num(r.pred_voxels), truthVoxels: num(r.truth_voxels),
  tp: num(r.tp), fp: num(r.fp), fn: num(r.fn),
  regions: num(r.annotated_regions), regionsAnyOverlap: num(r.regions_any_overlap),
  regionsCovered: num(r.regions_ge_5pct_overlap),
  smallRegions: num(r.regions_under_100vox), smallCovered: num(r.small_regions_ge_5pct_overlap),
})).sort((a, b) => a.patient.localeCompare(b.patient) || a.model.localeCompare(b.model));
if (patients.some((p) => !p.patient || !p.model)) throw new Error('Unmapped patient or model in test_patient_metrics.csv');

const byModel = (id) => patients.filter((p) => p.model === id);
// row-level internal consistency
let badRows = 0;
for (const p of patients) {
  const d = 2 * p.tp + p.fp + p.fn === 0 ? 1 : (2 * p.tp) / (2 * p.tp + p.fp + p.fn);
  const j = p.tp + p.fp + p.fn === 0 ? 1 : p.tp / (p.tp + p.fp + p.fn);
  if (Math.abs(d - p.dice) > 1e-9 || Math.abs(j - p.iou) > 1e-9 || p.tp + p.fp !== p.predVoxels || p.tp + p.fn !== p.truthVoxels) badRows++;
}
check({ label: 'Patient rows where Dice/IoU/voxel counts disagree with TP/FP/FN (should be 0)', claim: 0, artifact: badRows, claimTol: 0, source: 'data/final_eval_24/test_patient_metrics.csv', note: 'Dice = 2TP/(2TP+FP+FN), IoU = TP/(TP+FP+FN), pred = TP+FP, truth = TP+FN recomputed for all 120 rows.' });

const DOC = {
  scratch: { dice: 0.4389533, iou: 0.3493443, zero: 10, cov: 37, small: 0 },
  frozen: { dice: 0.5177699, iou: 0.4276131, zero: 7, cov: 48, small: 1 },
  finetuned: { dice: 0.5268112, iou: 0.4354506, zero: 6, cov: 51, small: 1 },
  proposed: { dice: 0.6366639, iou: 0.5236600, zero: 0, cov: 84, small: 11 },
};
const official = MODELS.map((m) => {
  const s = testSummary.find((r) => r.model === m.name);
  const rows = byModel(m.id);
  const d = DOC[m.id];
  const row = {
    model: m.id, name: m.name,
    meanDice: num(s.mean_patient_dice), meanIou: num(s.mean_patient_iou), medianDice: num(s.median_patient_dice),
    zeroDice: num(s.zero_dice_patients), nearZeroDice: num(s.near_zero_dice_patients),
    totalFp: num(s.total_false_positive_voxels), totalFn: num(s.total_false_negative_voxels),
    regions: num(s.annotated_connected_regions), regionsCovered: num(s.connected_regions_ge_5pct_overlap),
    smallRegions: num(s.small_annotated_regions_under_100vox), smallCovered: num(s.small_regions_ge_5pct_overlap),
    nPatients: num(s.n_patients),
  };
  const src = 'data/final_eval_24/test_model_summary.csv';
  check({ label: `${m.name}: mean patient Dice`, claim: d.dice, artifact: row.meanDice, recomputed: mean(rows.map((p) => p.dice)), source: src, note: 'Recomputed as the arithmetic mean of 30 patient Dice values (not pooled-voxel Dice).' });
  check({ label: `${m.name}: mean patient IoU`, claim: d.iou, artifact: row.meanIou, recomputed: mean(rows.map((p) => p.iou)), source: src });
  check({ label: `${m.name}: median patient Dice`, artifact: row.medianDice, recomputed: median(rows.map((p) => p.dice)), source: src });
  check({ label: `${m.name}: zero-Dice patients`, claim: d.zero, artifact: row.zeroDice, recomputed: rows.filter((p) => p.dice === 0).length, claimTol: 0, recompTol: 0, source: src });
  check({ label: `${m.name}: regions with ≥5% overlap (of 108)`, claim: d.cov, artifact: row.regionsCovered, recomputed: rows.reduce((s, p) => s + p.regionsCovered, 0), claimTol: 0, recompTol: 0, source: src });
  check({ label: `${m.name}: annotated regions`, claim: 108, artifact: row.regions, recomputed: rows.reduce((s, p) => s + p.regions, 0), claimTol: 0, recompTol: 0, source: src });
  check({ label: `${m.name}: small regions (<100 voxels) ≥5% overlap (of 24)`, claim: d.small, artifact: row.smallCovered, recomputed: rows.reduce((s, p) => s + p.smallCovered, 0), claimTol: 0, recompTol: 0, source: src });
  check({ label: `${m.name}: small annotated regions`, claim: 24, artifact: row.smallRegions, recomputed: rows.reduce((s, p) => s + p.smallRegions, 0), claimTol: 0, recompTol: 0, source: src });
  check({ label: `${m.name}: total false-positive voxels`, artifact: row.totalFp, recomputed: rows.reduce((s, p) => s + p.fp, 0), recompTol: 0, source: src });
  check({ label: `${m.name}: total false-negative voxels`, artifact: row.totalFn, recomputed: rows.reduce((s, p) => s + p.fn, 0), recompTol: 0, source: src });
  const cov = coverage.find((r) => r.model === m.name);
  check({ label: `${m.name}: coverage CSV agrees with summary (regions covered)`, artifact: num(cov.covered_components), recomputed: row.regionsCovered, recompTol: 0, source: 'data/final_report_25/connected_region_coverage.csv' });
  check({ label: `${m.name}: coverage CSV agrees with summary (small covered)`, artifact: num(cov.covered_small), recomputed: row.smallCovered, recompTol: 0, source: 'data/final_report_25/connected_region_coverage.csv' });
  const b = bootstrap.find((r) => r.model === m.name);
  check({ label: `${m.name}: bootstrap point Dice equals mean Dice`, artifact: num(b.point_dice), recomputed: row.meanDice, source: 'data/final_report_25/bootstrap_dice_intervals.csv' });
  Object.assign(row, { dice95: [num(b.ci_low), num(b.ci_high)] });
  return row;
});

// size groups (labels rebuilt locally; source column text may be mis-encoded)
const GROUPS = [
  { id: 'g1', label: '100–999 voxels', lo: 100, hi: 999, n: 5 },
  { id: 'g2', label: '1,000–9,999 voxels', lo: 1000, hi: 9999, n: 9 },
  { id: 'g3', label: '10,000+ voxels', lo: 10000, hi: Infinity, n: 16 },
];
const DOC_GROUP = {
  g1: [0.0000, 0.0181, 0.0393, 0.3377], g2: [0.1596, 0.2806, 0.2900, 0.4353], g3: [0.7332, 0.8073, 0.8124, 0.8433],
};
const sizeGroups = GROUPS.map((g, gi) => {
  const raw = sizeGroupsRaw[gi];
  const out = { id: g.id, label: g.label, nPatients: num(raw.n_patients), meanDice: {} };
  MODELS.forEach((m, mi) => {
    const vals = byModel(m.id).filter((p) => p.truthVoxels >= g.lo && p.truthVoxels <= g.hi).map((p) => p.dice);
    const art = num(raw[m.name]);
    out.meanDice[m.id] = art;
    check({ label: `Dice by patient tumour burden, ${g.label}, ${m.short}`, claim: DOC_GROUP[g.id][mi], artifact: art, recomputed: mean(vals), claimTol: 5e-5, source: 'data/final_report_25/patient_size_groups.csv', note: `n = ${vals.length} patients, binned by total annotated voxels (patient burden, not lesion size).` });
  });
  check({ label: `Patients in burden group ${g.label}`, claim: g.n, artifact: out.nPatients, recomputed: byModel('proposed').filter((p) => p.truthVoxels >= g.lo && p.truthVoxels <= g.hi).length, claimTol: 0, recompTol: 0, source: 'data/final_report_25/patient_size_groups.csv' });
  return out;
});
const mojibake = sizeGroupsRaw.some((r) => /â€|Ã/.test(r.category));

// paired bootstrap
const DOC_PAIRED = {
  scratch: [0.19771, 0.12405, 0.27804, 29, 0, 1],
  frozen: [0.11889, 0.05328, 0.19280, 25, 0, 5],
  finetuned: [0.10985, 0.04753, 0.17868, 24, 0, 6],
};
const pairedOut = paired.map((r) => {
  const base = MODELS.find((m) => r.comparison.endsWith(m.name));
  const diffs = testIds.map((id) => {
    const a = patients.find((p) => p.patient === anon[id] && p.model === 'proposed').dice;
    const b = patients.find((p) => p.patient === anon[id] && p.model === base.id).dice;
    return a - b;
  });
  const dd = DOC_PAIRED[base.id];
  const src = 'data/final_report_25/paired_bootstrap.csv';
  check({ label: `Paired Dice gain vs ${base.short}: mean`, claim: dd[0], artifact: num(r.mean_paired_dice_gain), recomputed: mean(diffs), claimTol: 5e-6, source: src });
  check({ label: `Paired gain vs ${base.short}: interval low`, claim: dd[1], artifact: num(r.ci_low), claimTol: 5e-6, source: src, note: `Interval endpoints are quoted from the saved report (Notebook 25: ${reportManifest.bootstrap_resamples} patient-level resamples, seed ${reportManifest.bootstrap_seed}); they are compared with the document, not regenerated here.` });
  check({ label: `Paired gain vs ${base.short}: interval high`, claim: dd[2], artifact: num(r.ci_high), claimTol: 5e-6, source: src });
  check({ label: `Paired gain vs ${base.short}: proposed better`, claim: dd[3], artifact: num(r.patients_proposed_better), recomputed: diffs.filter((x) => x > 0).length, claimTol: 0, recompTol: 0, source: src });
  check({ label: `Paired gain vs ${base.short}: tied`, claim: dd[4], artifact: num(r.patients_tied), recomputed: diffs.filter((x) => x === 0).length, claimTol: 0, recompTol: 0, source: src });
  check({ label: `Paired gain vs ${base.short}: proposed worse`, claim: dd[5], artifact: num(r.patients_proposed_worse), recomputed: diffs.filter((x) => x < 0).length, claimTol: 0, recompTol: 0, source: src });
  return {
    baseline: base.id, meanGain: num(r.mean_paired_dice_gain), ci: [num(r.ci_low), num(r.ci_high)],
    better: num(r.patients_proposed_better), tied: num(r.patients_tied), worse: num(r.patients_proposed_worse),
  };
});

// ---------------------------------------------------------------- locked proposal / historical comparison
check({ label: 'Locked checkpoint epoch (Proposed ResNet50)', claim: 6, artifact: lock.selected_checkpoint_epoch, claimTol: 0, source: 'data/final_eval_24/evaluation_lock.json' });
check({ label: 'Locked auxiliary blend', claim: 0.25, artifact: lock.locked_aux_blend, claimTol: 0, source: 'data/final_eval_24/evaluation_lock.json' });
check({ label: 'Locked threshold', claim: 0.5, artifact: lock.locked_primary_threshold, claimTol: 0, source: 'data/final_eval_24/evaluation_lock.json' });
check({ label: 'Proposed pre-test native-grid validation Dice', claim: 0.6063922, artifact: lock.validation_dice_before_test, source: 'data/final_eval_24/evaluation_lock.json' });
check({ label: 'Pre-test validation Dice: lock equals final_summary parity value', artifact: lock.validation_dice_before_test, recomputed: finalSummary.pretest_validation_parity_dice, source: 'data/final_eval_24/final_summary.json' });

const historical = official48.map((r) => {
  const id = modelId[r.model];
  const art = { model: id, name: r.model, testDice: num(r.test_dice_native), testIou: num(r.test_iou_native), validationDice: num(r.validation_dice), validationIou: num(r.validation_iou), validationGrid: r.validation_grid, validationIouSource: r.validation_iou === '' ? null : 'official_model_comparison.csv' };
  const o = official.find((x) => x.model === id);
  check({ label: `${r.model}: report-48 test Dice equals final_eval_24 test Dice`, artifact: art.testDice, recomputed: o.meanDice, source: 'data/final_report_48/official_model_comparison.csv' });
  if (art.validationIou === null && id === 'proposed') {
    art.validationIou = finalSummary.pretest_validation_parity_iou;
    art.validationIouSource = 'final_eval_24/final_summary.json (pretest_validation_parity_iou); blank in official_model_comparison.csv';
  }
  return art;
});

// hyperparameters
const hyperOut = hyper.map((r) => ({
  config: r.config, encoderLr: num(r.encoder_lr), decoderLr: num(r.decoder_lr), positiveWeight: num(r.positive_weight),
  loss: r.loss, validationDice: num(r.validation_dice), validationIou: num(r.validation_iou), source: r.source,
}));

// ---------------------------------------------------------------- exploratory (validation only)
const nb29Fixed = nb29Settings.find((r) => r.method === 'fixed');
const nb29Best = nb29Settings.find((r) => r.method === 'filtered_15');
check({ label: 'NB29 filtered_15 validation Dice', claim: 0.6402107, artifact: nb29.best_exploratory_setting.mean_dice, recomputed: num(nb29Best.mean_dice), source: 'data/optimization_29/validation_selected_setting.json' });
check({ label: 'NB29 filtered_15 validation IoU', claim: 0.5394399, artifact: nb29.best_exploratory_setting.mean_iou, source: 'data/optimization_29/validation_selected_setting.json' });
check({ label: 'NB29 filtered_15 zero-Dice patients', claim: 4, artifact: nb29.best_exploratory_setting.zero_patients, claimTol: 0, source: 'data/optimization_29/validation_selected_setting.json' });
check({ label: 'NB29 methods tested', claim: 60, artifact: nb29.methods, recomputed: nb29Settings.length, claimTol: 0, recompTol: 0, source: 'data/optimization_29/validation_selected_setting.json' });
check({ label: 'NB27 reference (fixed) validation Dice in NB29', claim: 0.6370916, artifact: nb29.fixed_nb27_mean_dice, recomputed: num(nb29Fixed.mean_dice), source: 'data/optimization_29/validation_selected_setting.json' });
// recompute per-patient NB29 means
const nb29ByMethod = (m) => nb29Patients.filter((r) => r.method === m).map((r) => num(r.dice));
check({ label: 'NB29 filtered_15: mean of 30 per-patient Dice', artifact: nb29.best_exploratory_setting.mean_dice, recomputed: mean(nb29ByMethod('filtered_15')), source: 'data/optimization_29/all_settings_by_validation_patient.csv' });
check({ label: 'NB29 fixed: mean of 30 per-patient Dice', artifact: nb29.fixed_nb27_mean_dice, recomputed: mean(nb29ByMethod('fixed')), source: 'data/optimization_29/all_settings_by_validation_patient.csv' });
check({ label: 'NB41 selected validation Dice', claim: 0.6440411, artifact: nb41.mean_validation_dice, source: 'data/optimization_41/validation_selected_setting.json' });
check({ label: 'NB42 selected validation Dice', claim: 0.6442931, artifact: nb42.mean_validation_dice, source: 'data/optimization_42/validation_selected_setting.json' });
check({ label: 'NB42 gain over NB41', claim: 0.0002520, artifact: nb42.delta_vs_nb41, recomputed: nb42.mean_validation_dice - nb41.mean_validation_dice, claimTol: 5e-8, recompTol: 1e-12, source: 'data/optimization_42/validation_selected_setting.json' });

const nb29Refs = [
  { source: 'NB29 (own all_setting_summary: filtered_15)', value: nb29.best_exploratory_setting.mean_dice },
  { source: 'NB41 / NB42 "reference_dice" (should equal NB29 selected)', value: nb41.reference_dice },
  { source: 'NB45 "nb29_reference"', value: nb45.nb29_reference },
];
const refSpread = Math.max(...nb29Refs.map((r) => r.value)) - Math.min(...nb29Refs.map((r) => r.value));
check({ label: 'NB29 selected Dice quoted by NB29, NB41/42 and NB45 (spread)', claim: 0, artifact: refSpread, claimTol: 1e-9, source: 'optimization_29/41/42/45 JSON', note: 'Three downstream notebooks quote slightly different NB29 reference values. Cause unresolved (likely different NB29 recomputation or float path). Not corrected.' });
check({ label: 'NB41 reference equals NB42 nb29_reference', artifact: nb41.reference_dice, recomputed: nb42.nb29_reference_dice, source: 'data/optimization_41/42' });

const exploratory = [
  { id: 'nb27ref', label: 'NB27 reference (fixed) in NB29', dice: nb29.fixed_nb27_mean_dice, iou: num(nb29Fixed.mean_iou), zero: num(nb29Fixed.zero_patients), role: 'reference' },
  { id: 'nb29', label: 'NB29 filtered_15', dice: nb29.best_exploratory_setting.mean_dice, iou: nb29.best_exploratory_setting.mean_iou, zero: nb29.best_exploratory_setting.zero_patients, role: 'selected among 60 methods on reused validation data' },
  { id: 'nb41', label: 'NB41 patch ranker', dice: nb41.mean_validation_dice, iou: null, zero: null, role: 'selected on reused validation data', delta: nb41.delta, ci: nb41.descriptive_bootstrap_95pct, improved: nb41.paired_improved, worse: nb41.paired_worse, looDelta: nb41.loo_recipe_selection_mean_delta },
  { id: 'nb42', label: 'NB42 candidate refinement', dice: nb42.mean_validation_dice, iou: null, zero: null, role: 'selected on reused validation data', delta: nb42.delta_vs_nb41, ci: nb42.descriptive_bootstrap_95pct, improved: nb42.paired_improved, worse: nb42.paired_worse, looDelta: nb42.loo_recipe_selection_mean_delta },
  { id: 'nb45', label: 'NB45 4-modality 3D (refit on 140)', dice: nb45.mean_validation_dice, iou: nb45.mean_validation_iou, zero: null, role: 'validation only; worse than NB29 reference', delta: nb45.paired_vs_nb29.mean_delta, ci: nb45.paired_vs_nb29.descriptive_bootstrap_95pct, improved: nb45.paired_vs_nb29.improved, worse: nb45.paired_vs_nb29.worse },
];
const exploratoryByNb = Object.fromEntries(exploratory48.map((r) => [r.notebook, num(r.mean_validation_dice)]));
check({ label: 'Report-48 exploratory table: NB29', artifact: exploratoryByNb['29'], recomputed: nb29.best_exploratory_setting.mean_dice, source: 'data/final_report_48/exploratory_validation.csv' });
check({ label: 'Report-48 exploratory table: NB41', artifact: exploratoryByNb['41'], recomputed: nb41.mean_validation_dice, source: 'data/final_report_48/exploratory_validation.csv' });
check({ label: 'Report-48 exploratory table: NB42', artifact: exploratoryByNb['42'], recomputed: nb42.mean_validation_dice, source: 'data/final_report_48/exploratory_validation.csv' });
check({ label: 'Report-48 exploratory table: NB45', artifact: exploratoryByNb['45'], recomputed: nb45.mean_validation_dice, source: 'data/final_report_48/exploratory_validation.csv' });

// NB29 hard cases + per-patient comparison
const nb29Hard = Object.entries(nb29.hard_cases).map(([id, v]) => {
  const comps = nb29Components.filter((c) => c.patient_id === id).map((c) => ({
    volume: num(c.volume), meanBaseP: num(c.mean_base_p), maxBaseP: num(c.max_base_p),
    meanZoomP: num(c.mean_zoom_p), maxZoomP: num(c.max_zoom_p), baseOverlapVoxels: num(c.base_overlap_voxels),
  })).sort((a, b) => b.volume - a.volume);
  const fixed = nb29Patients.find((r) => r.patient_id === id && r.method === 'fixed');
  return { patient: anon[id], fixedDice: v.fixed_dice, bestDice: v.best_dice, truthVoxels: num(fixed.truth_voxels), predVoxelsFixed: num(fixed.pred_voxels), components: comps };
}).sort((a, b) => a.patient.localeCompare(b.patient));
check({ label: 'NB29 hard cases with Dice 0 under both fixed and filtered_15', claim: 4, artifact: nb29Hard.filter((h) => h.fixedDice === 0 && h.bestDice === 0).length, claimTol: 0, source: 'data/optimization_29/validation_selected_setting.json' });

const nb29Delta = valIds.map((id) => {
  const a = nb29Patients.find((r) => r.patient_id === id && r.method === 'fixed');
  const b = nb29Patients.find((r) => r.patient_id === id && r.method === 'filtered_15');
  return { patient: anon[id], fixed: num(a.dice), filtered15: num(b.dice), truthVoxels: num(a.truth_voxels) };
});
check({ label: 'NB29 filtered_15 vs fixed: patients improved', claim: undefined, artifact: nb29.improved, recomputed: nb29Delta.filter((x) => x.filtered15 > x.fixed + 1e-12).length, claimTol: 0, recompTol: 0, source: 'data/optimization_29' });
check({ label: 'NB29 filtered_15 vs fixed: patients worse', artifact: nb29.worse, recomputed: nb29Delta.filter((x) => x.filtered15 < x.fixed - 1e-12).length, recompTol: 0, source: 'data/optimization_29' });

// ---------------------------------------------------------------- flags
const keyNotebooks = inventory.filter((r) => r.key_experiment === 'True').map((r) => ({ path: r.path, codeCells: num(r.code_cells), executedCells: num(r.executed_cells) }));
const discrepancies = [
  {
    id: 'nb29-reference-spread', severity: 'numeric',
    title: 'Three slightly different values for the same NB29 reference',
    detail: `NB29's own selected Dice is ${nb29.best_exploratory_setting.mean_dice.toFixed(10)}, NB41/NB42 quote ${nb41.reference_dice.toFixed(10)} and NB45 quotes ${nb45.nb29_reference.toFixed(10)} (spread ${refSpread.toExponential(2)}). The differences are far below any reportable precision but their cause is not documented, so the site shows each value with its source and does not choose one silently.`,
    values: nb29Refs,
  },
  {
    id: 'unresolved-fragments', severity: 'unresolved',
    title: 'Fragmentary numbers in the latest request',
    detail: 'The expressions 11/32, 2/79, 13/8 and .001024 have no verified meaning in the inspected artifacts. They are NOT displayed as project metrics. (For contrast, 11/24 small-region coverage and 84/108 region coverage are verified; 13 is the number of small regions the proposed model misses = 24 − 11.)',
  },
  {
    id: 'validation-grid-mix', severity: 'interpretation',
    title: 'Validation and test scores are on different grids for the three baselines',
    detail: 'Baseline validation scores come from resized 160×160 ground truth; the proposed model\'s validation score is on the native grid. The saved comparison therefore contains validation numbers that are not directly comparable across rows, and none of them are directly comparable with native-grid test scores.',
  },
  {
    id: 'validation-iou-blank', severity: 'provenance',
    title: 'Proposed-model validation IoU is blank in the report-48 table',
    detail: `official_model_comparison.csv leaves it empty. final_summary.json records pretest_validation_parity_iou = ${finalSummary.pretest_validation_parity_iou.toFixed(7)}; the site uses that value and labels its source.`,
  },
  {
    id: 'hyperparameter-grid', severity: 'interpretation',
    title: 'Notebook 12 A–D validation scores do not state their grid',
    detail: 'hyperparameter_comparison.csv does not record whether its validation Dice is native or resized. Do not compare 0.5748 (config A) against the proposed model\'s native 0.6064; the exact checkpoint relationships between config A and the proposed multitask model are not recorded in these tables.',
  },
  {
    id: 'proposed-notebook-title', severity: 'provenance',
    title: 'Notebook 20 file name says "t1c_flair", the model reads three sequences',
    detail: 'Verified against the notebook code: Notebook 20 sets MODALITIES = (t2f, t1c, t2w) and asserts that the warm-start checkpoint has the same modalities, and Notebook 24 asserts the same for the locked checkpoint (resnet50_t2f_t1c_t2w_multitask_core_edema_v1). The proposed model therefore reads FLAIR, T1c and T2w; only the file name is stale. The baselines read FLAIR alone.',
  },
  {
    id: 'near-zero-definition', severity: 'provenance',
    title: 'Definition of "near-zero Dice" is not stated in the saved summaries',
    detail: 'The counts (e.g. 2 for the proposed model) are displayed as saved but could not be independently recomputed because the threshold is not recorded in the inspected files.',
  },
  {
    id: 'bootstrap-provenance', severity: 'provenance',
    title: 'Bootstrap intervals are quoted from the report, not regenerated',
    detail: `The reported intervals come from Notebook 25 (read-only analysis of the saved Notebook 24 table): ${reportManifest.bootstrap_resamples} patient-level resamples with seed ${reportManifest.bootstrap_seed} (data/final_report_25/report_manifest.json). Point estimates and win/tie/loss counts are recomputed here from patient scores; interval endpoints are not, because the original resampling code path is not reproduced by this site. Notebook 24 also contains an optional bootstrap cell that describes 2,000 repeats; it is not the source of the reported intervals.`,
  },
  {
    id: 'snapshot-vs-local', severity: 'provenance',
    title: 'Handoff document is based on a saved zip snapshot',
    detail: 'The artifacts used here are the files currently present in data/ at build time. The research directory can change after the handoff; this site was built from those files read-only and checks them against the handoff document (see verification table).',
  },
  ...(mojibake ? [{
    id: 'size-group-encoding', severity: 'provenance',
    title: 'patient_size_groups.csv category labels are mis-encoded',
    detail: 'The en-dash in the category column is stored with a double-encoding artefact. Labels are rebuilt locally from the voxel bounds and validated by recomputation.',
  }] : []),
  {
    id: 'exploratory-not-in-handoff', severity: 'interpretation',
    title: 'NB45 appears in the saved exploratory table but not in the handoff document',
    detail: `NB45 (4-modality residual 3D, refit on 140 patients) scored ${nb45.mean_validation_dice.toFixed(4)} on validation, below the NB29 reference (paired Δ ${nb45.paired_vs_nb29.mean_delta.toFixed(4)}). It is shown in the exploratory chart as a negative result. Its internal 120-patient calibration score (${nb45.internal120_mean_validation_dice.toFixed(4)}) is a different cohort.`,
  },
];

const unavailable = [
  { item: 'Patient MRI volumes and prediction masks in the distributable build', reason: 'Restricted: they stay in the authorized local viewer (public/data/real, git-ignored) and are never copied into dist/.' },
  { item: 'Per-lesion volumes in mm³', reason: 'Requires NIfTI affines, which are not in the saved metric tables. Voxel counts are shown, never mm³.' },
  { item: 'Selected-mask region coverage for NB29/41/42', reason: 'Only reference-prediction component diagnostics exist; selected-mask recall is not available and is not estimated.' },
  { item: 'NB46, NB47, NB49 and NB50 external-transfer pilot numbers', reason: 'Training-partition pilot comparisons with external checkpoints; not in the handoff data tables and not ingested. They would not be comparable with the official four-model table.' },
  { item: 'Test-set predictions of the three baselines (voxel level)', reason: 'Only patient-level metrics were saved; NB24 must not be rerun.' },
  { item: 'Independent test results for any ensemble / refinement (NB26–NB45)', reason: 'None exist. All were selected or evaluated on reused validation data.' },
];

const out = {
  schemaVersion: 1,
  generatedBy: 'website/scripts/build-research-data.mjs',
  readOnlySourceFiles: sources,
  split: { train: counts.train, validation: counts.val, test: counts.test },
  models: MODELS,
  lock: {
    status: lock.status, createdUtc: lock.created_utc, epoch: lock.selected_checkpoint_epoch, auxBlend: lock.locked_aux_blend,
    threshold: lock.locked_primary_threshold, validationDiceBeforeTest: lock.validation_dice_before_test,
    comparisonMetric: finalSummary.comparison_metric, regionMetricNote: finalSummary.region_metric_note,
    originalBaselineValidationProtocol: finalSummary.original_baseline_validation_protocol,
    testDataTuningPerformed: finalSummary.test_data_tuning_performed,
    metadataSha256: lock.metadata_sha256,
  },
  official, patients, sizeGroups, paired: pairedOut, historical, hyperparameters: hyperOut,
  exploratory, nb29Hard, nb29Delta, nb29Settings: nb29Settings.slice(0, 12).map((r) => ({ method: r.method, dice: num(r.mean_dice), iou: num(r.mean_iou), zero: num(r.zero_patients), fp: num(r.total_fp), fn: num(r.total_fn) })),
  keyNotebooks, discrepancies, unavailable, checks,
  provenance: { bootstrap: { resamples: reportManifest.bootstrap_resamples, seed: reportManifest.bootstrap_seed, source: 'final_report_25/report_manifest.json' } },
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));

// Aggregate-only snapshot for the distributable build. No patient-level rows, no pseudonymous patient labels, no
// per-patient component tables, no file hashes: only cohort-level numbers that the Results page draws.
const publicOut = {
  schemaVersion: 1,
  kind: 'aggregate-only',
  split: out.split,
  models: MODELS.map(({ id, name, short, grid, trained }) => ({ id, name, short, grid, trained })),
  lock: { status: out.lock.status, epoch: out.lock.epoch, auxBlend: out.lock.auxBlend, threshold: out.lock.threshold, validationDiceBeforeTest: out.lock.validationDiceBeforeTest, comparisonMetric: out.lock.comparisonMetric, regionMetricNote: out.lock.regionMetricNote, testDataTuningPerformed: out.lock.testDataTuningPerformed },
  official: out.official,
  sizeGroups: out.sizeGroups,
  paired: out.paired,
  hyperparameters: out.hyperparameters.map(({ config, encoderLr, decoderLr, positiveWeight, loss, validationDice, validationIou }) => ({ config, encoderLr, decoderLr, positiveWeight, loss, validationDice, validationIou })),
  exploratory: out.exploratory.map(({ id, label, dice, iou, zero, role, delta, ci, improved, worse }) => ({ id, label, dice, iou, zero, role, delta, ci, improved, worse })),
  provenance: out.provenance,
};
fs.writeFileSync(publicFile, JSON.stringify(publicOut, null, 1) + '\n');

const flagged = checks.filter((c) => c.status === 'flag');
console.log(`[research-data] wrote ${path.relative(siteRoot, publicFile)} (aggregate-only) and ${path.relative(siteRoot, outFile)}: ${checks.length} checks, ${checks.length - flagged.length} pass, ${flagged.length} flagged`);
for (const f of flagged) console.log(`  FLAG ${f.id} ${f.label}: claim=${f.claim} artifact=${f.artifact} recomputed=${f.recomputed}`);
