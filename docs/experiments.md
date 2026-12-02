# Experiment index

Numbers identify the original notebooks in the private archive. Dependencies name an input checkpoint, saved table, or earlier comparison. All cohort experiments use the immutable patient split. Dice is the mean of patient-level scores unless a row identifies another measure. Early 160-pixel validation scores and native-grid scores use different evaluation grids.

## Dataset, baseline development and model selection

| Notebook | Question and dependency | Recorded outcome |
|---|---|---|
| 01 | Inventory PRETREAT using `dataset_setup.py` and check image–mask pairing. | Established the 200-case manifest, 140/30/30 patient split and multiplanar viewer. |
| 02 | Smoke-test slice preprocessing, tiny U-Net and checkpoint handling using 01. | Completed a three-training-patient, one-validation-patient pipeline check at 128 pixels. |
| 03 | Fit a scratch FLAIR U-Net using the full 01 split. | Resized-grid validation Dice 0.4637. Epoch 25 supplies the official baseline. |
| 04 | Examine 03 validation errors and vary inference thresholds. | Best observed threshold 0.70 gave 0.4653, compared with 0.4637 at 0.50. |
| 05 | Compare a frozen ImageNet ResNet18 encoder and trainable decoder with 03. | Validation Dice 0.5108. Epoch 24 supplies the frozen baseline. |
| 06 | Fine-tune 05 and compare encoder stages, learning rates and losses. | Saved notebook stops during preprocessing. Separate A artifacts record 25 epochs and validation Dice 0.5211. Epoch 1 entered the official comparison. B–D have no corresponding full result series here. |
| 07 | Compare repeated single FLAIR slices and adjacent slices in a 160-pixel ResNet50. | 2D scored 0.5342 and 2.5D scored 0.5219. Zero-Dice cases fell from nine to seven. |
| 08 | Audit mask downsampling and lesion burden against 07 scores. | Five originally positive validation slices lost all foreground at 160 pixels. The saved optional 2.5D comparison predates its input CSV. |
| 09 | Test 240-pixel FLAIR against 07 after the 08 resolution audit. | Saved 2.5D setting fails the 2D-only assertion. Separate artifacts record the full 2D run, with native validation Dice 0.5371. |
| 09B | Compare a completed 240-pixel adjacent-slice model with the 09 single-slice model. | Best recorded 2.5D validation Dice 0.5387. The notebook exports a paired native-grid comparison. |
| 10 | Add T1c and T2w to the 09 FLAIR baseline. | Native validation Dice increased from 0.5371 to 0.5748. This checkpoint initializes 20 and defines configuration A for 12. |
| 11 | Replace either T1c or T2w with FLAIR while keeping the three-channel input. | Removing T1c gave Dice 0.5550 and nine zero-Dice cases. The no-T2w checkpoint feeds the later global ensemble. |
| 12 | Compare learning rate (B), positive weight (C) and loss (D) against 10-A. | A/B/C/D validation Dice was 0.5748/0.5681/0.5742/0.5693. All four had four zero-Dice patients. |
| 13 | Compare a three-modality patch-based MONAI 3D U-Net with 10. | All 13 code cells carry execution counts despite the historical filename. Best validation Dice 0.3181 at epoch 16. |
| 14 | Sweep thresholds of the 13 checkpoint. | At the validation-selected threshold 0.96, Dice was 0.4353. The last diagnostic print cell has no execution count. |
| 15 | Warm-start 13 with lesion-balanced sampling and augmentation. | At fixed threshold 0.96, epoch 9 reached 0.4780 versus 0.4353 for 13. |
| 16 | Average and calibrate the global 10 and 11 checkpoints on native volumes. | Selected global reference scored 0.58846 at threshold 0.45. |
| 17 | Train a nested ResNet18 decoder on lesion-aware zoom crops. | Local tiled predictions reached 0.55110 at fixed threshold 0.50, with zero exact misses. Selected threshold 0.70 reached 0.55807 with one exact miss. |
| 18 | Compare 16 global probabilities with 17 tiled predictions using checkpoints from 10, 11 and 17. | After reproducing both references, an equal blend reached 0.60093 at threshold 0.50. |
| 19 | Fine-tune 11’s FLAIR/T1c model with zoom augmentation and compare with 18. | Full-view Dice was 0.5836 at threshold 0.50. Tiled comparisons did not displace 18. |
| 20 | Warm-start from 10 and learn whole-tumor, core and edema targets. | Selected epoch 6 scored 0.606392 on native validation masks. Auxiliary blend 0.25 and threshold 0.50 were fixed for 24. |
| 21 | Propose enhancing-region centers from 20 core probabilities and T1c contrast. | Core proposals recovered 47.7% of annotated enhancing regions at budget 20. |
| 22 | Train an adjacent-slice center detector initialized from 06-A and compare with 21. | At budget 20, enhancing-region recall reached 49.7%, including 33.3% of small enhancing regions. |
| 23 | Test complementarity using 21 and 22 coordinate tables and validation labels. | Interleaving proposals at budget 20 gave 51.0% enhancing-region recall and 35.2% small-region recall. |

## Official independent evaluation and reporting

| Notebook | Question and dependency | Recorded outcome |
|---|---|---|
| 24 | Lock checkpoints from 03, 05, 06-A and 20 after validation parity, then compare on the same 30 held-out patients. | Native Dice was 0.4390, 0.5178, 0.5268 and 0.6367. The lock records completion. |
| 25 | Use the locked 24 tables for uncertainty, patient-size and region-coverage analyses. | Produced the report pack with 5,000 paired patient bootstrap samples. The proposed model covered 11/24 small regions at 5% overlap. |

## Exploratory studies after the held-out evaluation

These studies reuse the original validation cohort. Internal partitions are drawn exclusively from the 140 training patients. Rows marked **oracle** use annotations to select or trim actions and describe attainable ceilings.

| Notebook | Question and dependency | Recorded outcome |
|---|---|---|
| 26 | Sweep ensemble weights, scales, test-time augmentation and filters across 10/11/17/19/20 models. | Validation Dice rose from 0.60639 to 0.63594. |
| 27 | Fine-tune a 2.5D multitask model from 20 and blend with 26. | The selected blend scored about 0.6371, with four zero-Dice patients. |
| 28 | Initialize a high-zoom 2.5D specialist from 17 and compare with 26–27. | Best mean Dice equaled the 27 reference. The same four cases remained at zero. |
| 29 | Test six upstream checkpoints from 10/11/17/20/27/28 in 60 component-filter and rescue settings. | Removing components below 15 voxels raised validation Dice from 0.63709 to 0.64021. |
| 30 | Learn component quality on training cases and compare with 29 filtering. | The fixed 15-voxel filter retained the best mean validation Dice, about 0.64022 in this reconstruction. |
| 31 | Train a native 3D patch U-Net and compare with the 29 reference rows from 30. | Visible run stops during epoch 1. Separate completed results select threshold 0.60 and size 15, with Dice 0.49336. |
| 32 | Fuse the 31 model with a reconstructed 29 reference. | Best validation Dice 0.64075 versus 0.64021. Leave-one-out recipe selection had a negative mean difference. |
| 33 | Audit annotation size, MRI contrast, grid retention and 20 probabilities in 140 training and 30 validation cases. | Found 254 training components under 100 voxels. None of the audited validation components vanished on the 240-pixel grid round trip. |
| 34 | Use 33’s findings to train a native 2.5D center-supervised specialist. | At 20 proposals, recall was 25.5% for enhancing regions and 8.3% for small enhancing regions. Standalone Dice was 0.2764. |
| 35 | Evaluate T1c/T1n enhancement and ranking following 34, using 22 as a benchmark. | Learned recall at budget 20 was 0.0196. The best raw contrast method reached 0.0261. |
| 36 | Compare matched three- and four-modality training arms initialized from 20 after the 35 contrast study. | Locked validation Dice was 0.60267 without learned T1n and 0.60316 with it. |
| 37 | Fine-tune 27 in three anatomical planes and compare against 29. | Selected orthogonal fusion scored 0.64032. Leave-one-out recipe selection had a negative mean delta. |
| 38 | Mine residual errors from 29 in training patients, with 120/20 internal fitting and selection. | A correction increased small-region coverage from 13/76 to 42/76 at weight 0.50 but reduced mean Dice. The fixed reference won on Dice. |
| 39 | Rank 38 residual candidates and selectively add them to 29. | The unchanged 29 mask retained the best validation Dice. Training features include in-sample teacher predictions. |
| 40 | **Oracle.** Use 39 candidates to measure the upside of optimal ranking and trimming. | Annotation-assisted greedy selection reached 0.69225 and the voxel ceiling 0.72332. Learned top-10 ranking reached 0.62072. |
| 41 | Learn a 3D MRI patch ranker for 38–39 proposals using an internal 120/20 split. | Top-three patch-ranked additions gave 0.64404 on validation. Six patients improved and 21 worsened. |
| 42 | Refine voxels within candidates from 39 and 41. | Selected validation Dice was 0.64429. Regions outside proposal support remained unreachable. |
| 43 | Select a rescue policy on 20 internal training patients using frozen 29/41/42 models. | The locked policy scored 0.64021 on original validation patients, matching the 29 reference. |
| 44 | **Oracle and robustness audit.** Compare per-patient choices among actions saved by 43. | Best observed fixed action scored 0.64429 versus 0.64021 for the locked policy. Per-patient oracle choices use annotations. |
| 45 | Train a four-modality residual 3D model with deep supervision. Select on internal 120/20 and refit on all 140. | The primary all-training refit scored 0.54094 on validation. The secondary internal-training model scored 0.57362. |

## External-model pilots and saved inventory

| Notebook | Cohort and dependency | Recorded outcome |
|---|---|---|
| 46 | External Met-Seg HRNet3D, training-partition feasibility study with internal reference from 43. | The eight-case screen expanded to 20. At threshold 0.50, mean Dice was 0.57384 for core and 0.30961 for whole tumor. |
| 47 | External fusion pilot using 46 masks and reconstructed 29 probabilities. | None of the eight-case selective rescue rules passed the gate. |
| 48 | Reporting only. Read 24–25, selected exploratory summaries and the then-current notebook inventory. | Produced official and exploratory tables. Its 49-entry snapshot predates 49/50 and captured 48 before its counts were saved. |
| 49 | External HD-BM pilot using 46’s training-case order and matched 29 reference. | Slim/full Dice was 0.50369/0.51389 on eight cases, below the 0.66744 reference. Neither expanded. |
| 50 | External mmFormer/M2FTrans transfer using the same internal cases and reference. | Mean Dice was 0.38066/0.40991 on eight cases. Neither expanded. The failed pre-patch worker is preserved separately. |

The source records are the saved notebook streams, early per-model histories and validation tables, `data/final_eval_24/`, `data/final_report_25/`, and each later study’s `data/optimization_<number>/` directory. Small differences between reconstructions of the same reference were retained at their recorded precision.

## Export and final validation experiments

| Notebook | Purpose | Status |
|---|---|---|
| 51 | Export eight curated validation/training cases for the MRI viewer. | The source notebook is in `notebooks/`. The optimized exhibit and its allowlist are in `website/demo-data/`. |
| 52 | Compare component-aware supervision with its control. | The retained session reports greater small-lesion coverage and more false-positive components. The acceptable false-positive cost was undetermined. This exploratory comparison did not revise the locked results. |
| 53 | Assess nnU-Net ResEnc feasibility and reliable training on the university infrastructure. | Discontinued because persistent storage and checkpoint reliability could not support a trustworthy run. The original package, feasibility notebook and checkpoint-verification revision are preserved. There is no accepted NB53 result. |
