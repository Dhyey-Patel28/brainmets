# Exact export specification (JupyterHub → website)

Goal: produce `manifest.json` plus NIfTI files that the website loads without any conversion, so that the **viewer's recomputed Dice equals the notebook's saved Dice**. A ready-to-run implementation is in [`../export/export_for_website.py`](../export/export_for_website.py) (paste into a notebook cell or `%run` it). The first run should be on one case, with the acceptance checks below. The MRI is written as float32; afterwards run `npm run optimize:data` (lossless int16 storage) and, to publish, `npm run demo:build`.

## 0. Ground rules

1. **Authorisation.** Export only cases you are authorised to display. Everything stays on your machine; copy the output folder to `website/public/data/real/`. Never deploy a build containing it to a public host.
2. **Read-only research code.** The exporter only reads the dataset and saved predictions and writes to its own output folder. It must not change `data/`, notebooks, `splits.csv`, checkpoints or the evaluation lock.
3. **Never re-run an evaluation to obtain masks.** `data/final_eval_24/evaluation_lock.json` says `COMPLETE - do not rerun`. Export a test case *only* if its binary prediction was saved by the notebook. If it was not saved, the test case is not exportable; use validation-partition cases (label them `val`) or regenerate nothing.
4. **Anonymise.** Use `DEMO-01`, `DEMO-02`, … Keep the mapping to original IDs in a private file **outside** the output folder.
5. **Same grid.** Every file of a case comes from the *native canonical grid* of that patient: same shape and affine.

## 1. Per case

For case `DEMO-xx` with original patient row `row` (columns `patient_id, flair_path, mask_path` in `data/manifest.csv`):

| Step | Action | Exact requirement |
|---|---|---|
| 1 | Load images | `imgs = brainmets.data.load_aligned([t1n, t1c, t2w, t2f, mask])` — canonical orientation, shape + affine verified. Paths for the non-FLAIR modalities follow the dataset naming (`…-t2f.nii.gz` → `…-t1n/-t1c/-t2w.nii.gz`); confirm with the notebook's own path logic. Omit a modality if absent; never substitute another |
| 2 | Write modalities | `float32`, `nib.Nifti1Image(np.asarray(img.dataobj, np.float32), img.affine)`, `set_sform(affine, 1)` and `set_qform(affine, 1)`; gzip-compressed `.nii.gz`. **No intensity normalisation, cropping or resampling** |
| 3 | Write annotation | integer labels via `np.rint` → `uint8`; assert `set(np.unique(a)) ⊆ {0,1,2,3}`; same affine |
| 4 | Write each prediction | **binary `uint8` 0/1, native canonical grid, same shape/affine as the annotation.** Apply the *same* threshold (`0.5` for the proposed model) and the *same* mapping from the model grid to the native grid that the notebook used for its saved native-grid score. Do not export probabilities. Do not combine models by adding labels (ensembles: logical OR only) |
| 5 | Acceptance check (per prediction) | Recompute whole-tumour Dice `2TP/(2TP+FP+FN)` from the exported arrays and compare with the notebook's saved row (`test_patient_metrics.csv` or equivalent). Require `abs(diff) ≤ 1e-9`. If it fails, **do not export that model for that case** — omit `path` so it shows as *unavailable*, and investigate |
| 6 | Manifest entry | Fields as in `DATA_SCHEMA.md`. Include `shape`, `affine` (16 numbers, row-major), `savedMetric` (`{dice, iou, source}` with the CSV path), `scoreGrid` of the saved metric, `threshold`, `recipe`, `target: "whole"` for whole-tumour models |

## 2. Which cases to choose

Not only favourable ones. Suggested minimum set (≈ 8–12 cases), chosen from the saved patient-level metrics (`data/final_eval_24/test_patient_metrics.csv`, or the validation CSVs if test masks were not saved):

* 2 clear successes (high Dice, small regions found);
* 2 *high Dice but small regions missed* (`dice ≥ 0.7`, `small_regions_ge_5pct_overlap < regions_under_100vox`);
* 2 lowest-Dice patients for the proposed model;
* 2 false-positive-heavy patients;
* 1–2 patients where a baseline beat the proposed model;
* every case where all four models' native-grid masks are available, so the Compare page can show four panes. If only the proposed model's mask exists, export only that one — absent models are shown as unavailable.

For each, write a one-line `description` stating why it was chosen (this is displayed).

## 3. `manifest.json`

```json
{
  "schemaVersion": 1,
  "generatedUtc": "<UTC now, ISO-8601>",
  "cases": [ { "...": "one entry per case, see DATA_SCHEMA.md" } ]
}
```

Model entries to use for the four compared models (notebook numbers as recorded in the project; confirm the proposed model's notebook before citing it — the artifacts only imply it):

| id | name | target | threshold | scoreGrid of saved metric |
|---|---|---|---|---|
| `scratch` | Scratch U-Net | whole | 0.5 | `native` (test) |
| `frozen` | Frozen ResNet18 U-Net | whole | 0.5 | `native` (test) |
| `finetuned` | Fine-tuned ResNet18 U-Net | whole | 0.5 | `native` (test) |
| `proposed` | Proposed ResNet50 | whole | 0.5 (aux blend 0.25, epoch 6) | `native` |

Use `scoreGrid: "resized-160"` / `"resized-240"` only if the saved metric you cite was computed on a resized grid (the baselines' *validation* scores were, on 160×160). The exported mask is native regardless.

## 4. Output verification (before copying to the website)

Run in the notebook after export (the script does this when `VERIFY=True`):

1. Reload every file with `brainmets.data.load_aligned` per case: no exception.
2. All prediction arrays: `np.unique ⊆ {0,1}`, dtype `uint8`.
3. Manifest: `validate_manifest_dict(manifest)` returns no errors (same rules as the website: safe relative paths, anonymous IDs, no research/synthetic mixing, models carry target/grid/metric definition).
4. For each model with `savedMetric`: recomputed Dice within `1e-9` of `savedMetric.dice`.
5. No original patient ID occurs anywhere in `manifest.json` or in any file *name*. (NIfTI headers' `descrip` / `db_name` can carry identifiers: the script clears them.)

## 5. In the website

1. Copy the folder to `website/public/data/real/`.
2. Open **Data & export**: status must read *Loaded N case(s)*. Invalid manifests are rejected with the exact errors.
3. In the viewer, the model's **Dice** (recomputed) and **Saved notebook Dice** should agree to 4 decimals. Any difference means the exported mask is not the one scored.
4. Cases whose files fail geometry checks are rejected with the reason — fix the export, do not resample in the browser.

## 6. Open questions to resolve with the research team

* Which saved prediction masks exist for the 30 test patients? The saved artifacts contain patient-level metrics only for the three baselines.
* The proposed model's producing notebook is inferred (checkpoint `resnet50_t2f_t1c_t2w_multitask_core_edema_v1_best.pt`; notebook 20's title mentions T1c + FLAIR).
* The definition (threshold) of "near-zero Dice" is not recorded in the saved summaries.
