# Verification and scope of equivalence

## Repeating the checks

From the repository root, run `python -B -m unittest discover -s tests -v`. The public checkout supports synthetic checks. For the private checks, set `BRAINMETS_BASELINE` to the trusted external `baseline.json`, with `project-original.zip` beside it, and run the same command in the full project directory. The parity tests load selected named definitions from that verified project ZIP into synthetic fixtures. Use the project’s own trusted backup. No whole notebook, trained network or external worker is run.

The standalone check is `python -B tools/verify_archive.py "/path/to/baseline.json"`. It verifies all ZIP members against their original SHA-256 hashes. For each notebook, it compares the canonical JSON hash after excluding only cell source text. That protects top-level metadata, cell IDs, order, types, execution counts, outputs, attachments and display metadata. It checks the original file inventory and hashes of the immutable files, the complete data tree, the original split identities, the evaluation lock and the report-input hashes. The seven previously edited package modules and notebook sources are intentionally editable. Website files are outside the comparison.

## Verified private record

The original ZIP has 2,026 files. The 51 original root notebook names and all 1,194 cells remain. Among 631 code cells there are 612 recorded execution counts and 19 null counts. All 900 saved output objects, including both errors and 149 embedded PNG representations, are preserved. All 1,962 original files in `data/`, including 138 standalone PNGs, match their backup bytes. The patient split is 140/30/30 and all four models have a row for each of the same 30 test patients. No official evaluation was repeated.

The test suite uses synthetic MRI arrays, masks, probability maps and logits. It compares loss values and their derivatives without fitting a model. It inspects model structure without a forward pass. Report checks recompute patient means and bootstrap intervals using saved scalar rows. Worker checks compare generated source text without loading external models. In the release-preparation run with the private archive and the existing PyTorch environment, **19 tests passed, 0 failed and 0 were skipped**. A public-only checkout skips tests that require private records. PyTorch-dependent tests also skip when PyTorch is absent.

## Review of all 45 changed Python syntax trees

Cell numbers below are **one-based positions including Markdown**, independent of execution counts. They refer to the previous readability changes, compared with the original ZIP. The four later provenance notes changed Markdown source only. Formatting elsewhere retained the parsed Python structure. Nine code cells contain notebook magic and were outside the ordinary Python parser.

| Notebook and cell positions | Change reviewed | Evidence and boundary |
|---|---|---|
| 01 — 8, 14, 16 | The missing-pair diagnostic was reworded. Two viewers share the finite-pixel percentile window. | Same exception type, percentile bounds 1/99 and empty fallback in source. The new text is intentional. The viewer now expects its earlier helper cell to have run. Interactive rendering was not replayed. |
| 02 — 9, 13, 21 | Shared normalization, seeded smoke-test slice sampling and unweighted BCE–Dice. Checkpoint listing uses the resolved project directory. | Original-versus-package tests cover degenerate arrays, random seeds, values and loss gradients. The directory change is intentionally portable and resolves to the historical path on the Hub. |
| 03 — 9, 13, 15, 17 | Extracted preprocessing, slice sampling, scratch classes, weighted loss, patient metrics and batch update. | CPU arrays, loss gradients, tensor metrics and both class definitions were compared. The outer loop retains batch-size weighting and validation selection. |
| 05 — 9, 13, 15, 17 | Same data and batch extractions, using the frozen encoder model. | Compared the model and decoder definitions, including the frozen encoder and BatchNorm override. Loss and metric fixtures agree. |
| 06 — 9, 13, 15, 17 | Reused the fine-tunable model, configured loss, metrics and training helper. | Both configured loss branches were checked. Fine-tuning stage selection and optimizer parameter groups remain in the notebook. The saved interruption was preserved. |
| 10 — 8, 10, 14, 16, 17, 23 | Shared canonical load, normalization, sampler, ResNet50, loss, batch update and evaluation. | The load still calls NiBabel’s canonical conversion and the notebook retains geometry checks. Six model/decoder pairs across the study passed structural comparison. Native metrics handle empty masks and any-overlap components. |
| 12 — 8, 10, 14, 16, 17 | Same 2D data/model path with its own positive weight and focal-loss variant. | Both tuning branches were checked against archived loss values and gradients. 10/12 retain the float conversion of cached tensors in the batch helper. |
| 17 — 9, 15 and 18 — 15, 16 | Shared MRI normalization and tile starts. | Compared archived and packaged start positions for short, exact and nondivisible axes. Wrappers retain their default crop and stride. Learned weights, stitching and model outputs were not replayed. |
| 20 — 7, 10 | Resolved the project checkpoint path and shared MRI normalization. | Path is relative to the resolved project as in 02. Synthetic normalizer parity passed. The label mapping, head loss weights and 0.25 probability blend remain local. |
| 24 — 7, 9 | Reused scratch-model classes and MRI normalization in the held-out notebook. | Scratch class and decoder structure and numerical normalization were compared. Evaluation-lock, checkpoint identities and saved patient table remain intact. |
| 25 — 3, 5, 7, 11, 19 | Removed unused imports, grouped patient rows in a single pass, renamed bootstrap intermediates, iterated over grouped rows and removed a final handoff message. | The grouping assumes the four declared model names. The private input satisfies that contract. All five in-memory report tables matched during the earlier arithmetic comparison. Current tests independently reproduce means and four model plus three paired bootstrap intervals. The removed message intentionally changes future console text. |
| 29 — 11, 15, 19 | Shared normalization and replaced two tile-start definitions with explicit crop/stride calls. | Both original tile routines and the new helper agree on synthetic axes for both geometries. The historical volume predictors and filter selection remain in place. |

The batch helper in 03/05/06/10/12 was also reviewed statement by statement. Device transfer precedes the paired horizontal flip. One random draw controls both image and mask. The optimizer is zeroed before loss computation, the backward pass precedes the update, and the caller accumulates the scalar loss by batch size. This is source-level evidence for the training step. GPU kernels, checkpoint deserialization, interrupted-session state, and full optimization trajectories were outside this verification.

## Conventions that must remain distinct

- The 2D tensor metric counts Dice and IoU as 1 when both masks are empty. An empty prediction with nonempty ground truth scores 0.
- Early component analysis counts any overlap with a 26-connected region. Notebook 24 separately counts regions with at least 5% overlap. Notebook 29 filters predicted components using 18-connectivity. Tests distinguish corner-touching voxels and a one-voxel hit in a larger component.
- 06’s focal branch weights BCE by 0.5. The multimodal tuning loss in 12 retains the full BCE term. The loss tests check these as separate objectives.
- Three modalities in 20/24 are FLAIR, T1c and T2w. A two-sequence zoom/slab input can repeat FLAIR. The nine-channel slab in 29 is slice-offset-major, with the first and last slice clamped at volume boundaries.

## Notebook 29 probability helper

`brainmets.inference.nb29_base_probability` accepts the already aligned whole/auxiliary-union maps for both main scales, the two global maps, the zoom map and the slab map. It follows the actual blend tree, including each intermediate float32 conversion, before thresholding at 0.35. The tests isolate all eight source channels and compare random float32/float64 arrays bit-for-bit with the archived blend routine, substituting arrays for all model calls. The helper stops at the probability map. Reconstruction from trained checkpoints, test-time transforms, thresholding and component removal stay in the original notebook. Numerical parity on these fixtures does not establish end-to-end MRI or GPU parity.
