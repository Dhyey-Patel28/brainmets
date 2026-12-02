# Brain metastasis segmentation on pretreatment MRI

**Live interactive website: [brainmets.vercel.app](https://brainmets.vercel.app/)** · Source: [github.com/Dhyey-Patel28/brainmets](https://github.com/Dhyey-Patel28/brainmets)

Can multimodal MRI and separate supervision for tumor core and edema improve whole-tumor segmentation over a scratch U-Net and pretrained ResNet18 baselines? On the locked 30-patient test set, the multitask ResNet50 reached mean patient Dice **0.6367**. Small lesions remained difficult: only **11 of 24** annotated regions under 100 voxels reached 5% overlap.

## Data and method

The TCIA PRETREAT-METSTOBRAIN-MASKS collection contains 200 patients with four MRI sequences: precontrast T1 (T1n), postcontrast T1 (T1c), T2-weighted MRI (T2w), and FLAIR (T2f). The original assignment is patient-level: **140 training, 30 validation and 30 test**. All slices from a patient stay in the same partition. [TCIA collection](https://www.cancerimagingarchive.net/collection/pretreat-metstobrain-masks/)

The three baselines use FLAIR: a scratch U-Net, a U-Net with a frozen ImageNet ResNet18 encoder, and a ResNet18 U-Net with selected encoder stages fine-tuned. The proposed model starts from a 240-pixel multimodal ResNet50 U-Net. It takes FLAIR, T1c and T2w in that order. Its targets are whole tumor (all nonzero labels), core (necrosis and enhancing tumor, labels 1 and 3), and edema (label 2). Training samples both full slices and lesion-focused crops. At inference the model combines the whole-tumor probability with the probabilistic union of its core and edema heads.

Notebook 12 compared the multimodal training configurations on the same validation patients. Configuration A scored 0.5748 Dice. Increasing decoder learning rate from 0.0001 to 0.0003 gave 0.5681, increasing BCE positive weight from 3 to 5 gave 0.5742, and using BCE with focal Tversky gave 0.5693. Notebook 20 subsequently selected multitask epoch 6 at validation Dice 0.606392, with auxiliary blend 0.25 and threshold 0.50.

## Official held-out results

Notebook 24 evaluated four frozen checkpoints on the same 30 native-grid reference masks. Dice and intersection over union (IoU) are averaged across patients. Notebook 25 used the saved patient table for descriptive uncertainty estimates.

| Model | Mean Dice | Mean IoU | Patients with zero Dice |
|---|---:|---:|---:|
| Scratch U-Net | 0.4390 | 0.3493 | 10 |
| Frozen ResNet18 U-Net | 0.5178 | 0.4276 | 7 |
| Fine-tuned ResNet18 U-Net | 0.5268 | 0.4355 | 6 |
| Multitask ResNet50 | **0.6367** | **0.5237** | **0** |

The proposed model covered at least 5% of the voxels in 84 of 108 connected annotation regions. Nonzero Dice for every patient can coexist with missed small regions. Connected annotations are image-derived proxies for individual lesions. The private source tables are `data/final_eval_24/test_model_summary.csv` and `data/final_eval_24/test_patient_metrics.csv`.

## Exploratory validation and transfer pilots

Notebook 29 improved mean validation Dice from 0.63709 to 0.64021 by removing predicted components under 15 voxels. Notebook 42 reached 0.64429 with candidate voxel refinement. Both studies reused the original validation cohort for selection. Their scores carry no new held-out performance claim.

Met-Seg HRNet3D passed an eight-case feasibility screen and expanded to 20 training-partition cases. Its fusion pilot stopped at eight. HD-BM slim/full and mmFormer/M2FTrans also stopped after eight cases each. These experiments used external weights, an in-sample local reference and adapted inputs. Differences in target labels, modalities and source cohorts limit comparisons. An independent cohort and a prospectively fixed small-lesion endpoint would address the largest remaining uncertainties. [Experiment index](docs/experiments.md)

## Working with the repository

| Location | Contents |
|---|---|
| `brainmets/` | Shared preprocessing, models, loss functions, training steps, geometry, tiling and evaluation |
| `dataset_setup.py`, `starter.py` | Historical dataset discovery and metadata creation |
| `tests/`, `tools/` | CPU checks and private archive verification |
| `docs/` | Experiment index, reproduction notes, references, verification and release boundaries |
| Root notebooks and `data/` | Private executed records and result files retained locally |
| `website/` | Static MRI viewer, aggregate results and eight hash-verified demonstration cases. See the [deployment guide](website/docs/DEPLOYMENT.md). |
| `notebooks/` | Source-only early study notebooks and NB51 demonstration export. |
| `experiments/` | NB52 component-aware experiment and both NB53 nnU-Net packages. NB53 was discontinued because persistent storage and checkpoints were unreliable. It contributes no official result. |

For the synthetic tests, install NumPy and SciPy in a project environment and run `python -B -m unittest discover -s tests -v`. PyTorch enables additional CPU checks. On JupyterHub, use the existing GPU kernel, the original patient CSVs and the shared MRI mount. The university JupyterHub holds the MRI and experiment checkpoints. The local review archive omits both. The reproduction notes give kernel details, artifact dependencies, and the historical execution order for the external pilots. [Reproducibility](docs/reproducibility.md) · [Verification](docs/verification.md) · [Release inventory](docs/release.md)

AI assistance was used for website implementation, performance optimization, code readability edits, documentation and release verification. The reported results come from the archived experiments. Architecture, dataset and third-party model attributions are listed in the [research references](docs/references.md).
