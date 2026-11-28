# Reproducing the project

## Environment

Use the existing university JupyterHub GPU kernel for historical model work. Start Jupyter from the project root so `dataset_setup.py` and `brainmets` are importable. Stored outputs record Python 3.12.12, PyTorch 2.10.0+cu129 and a Tesla T4. Notebook 17 also records torchvision 0.25.0+cu129 and Notebook 13 records MONAI 1.6.1. These observations describe those runs. A complete historical environment lock was unavailable.

| Purpose | Dependencies and setup |
|---|---|
| Viewer | `python -m pip install -r requirements-notebook.txt` installs NumPy, NiBabel, Matplotlib and ipywidgets. |
| Research | `requirements-research.txt` lists the common Python packages, including PyTorch/torchvision, SciPy, pandas and scikit-learn. For a separate environment, provision a compatible torch/torchvision pair for its hardware first, then install this list. On the historical Hub, inspect the active kernel before changing packages. |
| 3D experiments | 13–15 use MONAI networks and sliding-window inference. Several later custom 3D models use plain PyTorch. |
| External pilots | 46 uses the authors’ Met-Seg source and its dependencies, including einops. 49 isolates nnU-Net v1 and legacy dependencies. 50 uses author-supplied model code, a compatible gdown downloader and its own preprocessing worker. Keep pilot dependencies separate. |
| Verification | Standalone preservation verification uses the Python standard library. Lightweight unit tests use unittest, NumPy and SciPy. PyTorch adds loss and structure tests. No GPU is needed. |

## Dataset and fixed partitions

The raw MRI and trained checkpoints remain on the university JupyterHub and are absent from the local review archive. For an authorized copy of PRETREAT, follow TCIA’s collection access and citation instructions. Point `BRAIN_METS_DATA_ROOT` at the directory relative to which the paths in the original `data/manifest.csv` resolve. On the Hub this is normally the outer shared dataset package. Confirm that one manifest path resolves under the selected root. The manifest pairs FLAIR and mask files; multimodal notebooks derive the other sequence paths from the FLAIR filename and check shape and affine agreement. [TCIA collection](https://www.cancerimagingarchive.net/collection/pretreat-metstobrain-masks/)

Keep the original metadata files in their original byte encoding. The authoritative hashes are:

| File | SHA-256 |
|---|---|
| `data/manifest.csv` | `ec73213d0a3279d2b6b542b2895cfb2e223fc626db13d5f07010b8f9610040bd` |
| `data/splits.csv` | `8b1fe8c2da5d0eee7537d5f158c7e8cc86a696a2df1d2348914f6f859d953b08` |

Notebook 01 and the setup CLI can write these files. Use the archived copies when reproducing an experiment. The public code checkout needs the separately authorized private archive for the notebooks, metadata, result tables and locks.

## JupyterHub workflow

1. Work in a separate experiment directory. Keep the original archive, including the completed evaluation lock, intact. Copy the original manifest and split there and check the hashes above. Confirm the expected kernel and dataset mount.
2. Choose one experiment from the [index](experiments.md). Bring over its required Hub checkpoints under the original relative names. For the official models, the lock records filenames, epochs, hashes, thresholds and model resolutions. Different experiments have different prerequisites.
3. For baseline development follow 03, 05 and 06-A. Notebook 10 supplies the pretrained multimodal run for 12 and 20. Notebook 12 runs one of B–D at a time and reads 10 for A. Use the recorded configuration, modality order, seeds and training/validation IDs. Inspect resume flags and existing best/latest files before starting a separate training reproduction.
4. Compare training histories and validation tables using patient IDs on the same grid. Early baseline validation uses resized 160×160 masks. Notebook 20 uses native-grid validation. Seeded runs, automatic mixed precision and GPU kernel choices can still yield small numerical differences.
5. For official reporting, read `data/final_eval_24/` and `data/final_report_25/`. Notebook 24 has already completed the independent test evaluation. Its lock stays in place. Notebook 25’s statistical analysis can be checked from the saved table alone with the tests in this repository.

## How the two external workers actually ran

**49 — HD-BM.** The notebook prepended a private `legacy_lib` directory to the child process’s Python path, installed nnU-Net 1.7.1 and required legacy modules there, and checked that its import and CUDA worked. A child-only shim restores the NumPy aliases expected by that code. A disk check covered both temporary and project storage. The official Zenodo ZIP was streamed to temporary storage, checked against its declared size and MD5, and the selected fold files were extracted and recorded by digest. The worker used fold 0, no mirroring, and mixed precision. Its child environment set `TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD=1` for the official legacy checkpoint metadata and removed the conflicting force-weights-only variable. This historical exception was scoped to the worker.

The slim input was T1c/FLAIR. The full adapter used T1n/T1c/FLAIR and a T1c-minus-T1n image. The saved counts are 1, 2, 3, 5, 6, 7, 8, 9. The gap alone does not identify what ran as count 4. The saved worker matches the shim plus generator text. Both eight-case pilots finished; neither met the +0.005 mean paired Dice expansion gate.

**50 — mmFormer and M2FTrans.** The preparation cell resolved the author-linked sources, recorded repository revisions and weight hashes, and checked for a downloader supporting `skip_download`. Where necessary it installed gdown 5.2.0 in the isolated downloader directory. The worker-generator cell initially emitted a plain `torch.load(..., weights_only=True)`. That worker and its failed attempt records survive in `data/optimization_50/failed_attempt_20261128_025737/`.

The final compatibility cell ran at count **6**, before the successful pilot and decision cells at counts **7 and 8**. It first guarded against existing case/mask outputs and archived the unsuccessful attempt. Its patch kept CPU, weights-only loading and allowed the legacy NumPy scalar, dtype and concrete numeric/Boolean dtype classes via `torch.serialization.safe_globals`. The worker removed a leading `module.` from state keys and loaded strictly. In physical file order the counts are **1, 2, 3, 7, 8, 6**. On a separate historical reproduction the relevant sequence is prepare sources → generate worker → apply compatibility patch on an empty attempt → run pilots → evaluate gate. Applying the generator after the patch would restore the failing worker. The released verification code compares both texts without importing either worker.

The two transformer checkpoints originated in glioma-era BraTS work. Both ran on the eight matched training-partition patients with no expansion. The reference model had already seen these training patients. Missing modality adaptations, target differences and uncertain subject-level checkpoint provenance limit external comparisons.
