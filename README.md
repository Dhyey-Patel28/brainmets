# Brain metastasis MRI segmentation

Research notebooks and data utilities for the brain metastasis segmentation project. Reported experiment metrics are validation results; the held-out test set remains reserved. The 3D MONAI experiment has no saved completed run.

## Multimodal ResNet50 configurations

Configurations A–D have been completed. Their recorded mean Dice scores are **validation metrics**, not held-out test results:

| Configuration | Status | Mean validation Dice |
| --- | --- | ---: |
| A | Completed | 0.5748 |
| B | Completed | 0.5681 |
| C | Completed | 0.5742 |
| D | Completed on JupyterHub | 0.5693 |

Configuration A has the highest recorded mean validation Dice among these four. The D value was reported from the separate JupyterHub run; its completed notebook and result files are not present in this workspace for independent verification. These single-run validation figures are not a substitute for a standardized final evaluation.

## Setup

Isaac and Nadin need access to the private repository before cloning. On JupyterHub, open a terminal and run:

```bash
cd ~
git clone https://github.com/Dhyey-Patel28/BrainMetsSegmentation.git
cd BrainMetsSegmentation
export BRAIN_METS_DATA_ROOT="/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks"
python check_project.py
```

Use GitHub authentication accepted by the university environment. The final check will report missing inputs until the original manifest and split are provided as described below. Launch JupyterLab from the repository root, or open a cleaned notebook in `notebooks/` with the appropriate Hub kernel.

Use Python 3.10 or later. On Windows, from PowerShell in the repository root:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
$env:BRAIN_METS_DATA_ROOT = "C:\path\to\shared\dataset"
python -m pytest -q
```

On JupyterHub, open a terminal in the repository root and use a suitable existing GPU-enabled kernel/environment. Install compatible PyTorch and torchvision builds for its CUDA runtime; then install the remaining packages in `requirements.txt` without replacing the Hub's compatible GPU packages inadvertently. `monai` is an additional optional dependency for notebook 13. Exact historical package versions are not available, so these lower bounds are not a reproduction lockfile.

The default Hub dataset location is `/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks`. Override it on either system with `BRAIN_METS_DATA_ROOT`, or put `{"dataset_root": "<shared path>"}` in the ignored `config.local.json`. The raw MRI dataset stays on shared storage.

## Required original artifacts

Obtain the original `data/manifest.csv` and `data/splits.csv` through an approved channel, along with checkpoints when evaluation is needed. They are not supplied here and must remain local. Confirm the split's provenance: a 140/30/30 count alone does not establish that patient assignments match the original experiment. Run `python check_project.py` from the repository root to check counts, IDs, and paths. The setup stops if the original split is absent; split generation is disabled. Do not use the test patients for model selection.

## Notebooks and privacy

The root-level executed notebooks and `local_backup/original_notebooks/` are local-only records with saved outputs and are not included in a clone. `notebooks/` contains shareable copies with outputs cleared, source patient IDs and historical local paths removed, and an import bootstrap for Jupyter started in the repository root or `notebooks/`. Clearing outputs removes the recorded evidence from these copies; consult the local originals when available. In particular, `12_multimodal_hptune_D_NOT_EXECUTED.ipynb` is an output-cleared experimental notebook: its historical filename describes this local copy, not the current status of configuration D. The filename is retained because its source has not been verified against the completed JupyterHub run. The sanitized 3D notebook's hard-example ID list is intentionally empty. The 3D MONAI U-Net notebook is prepared but has not been executed; it does not establish a result. The exploration notebook's old split-writing cell now stops because split generation is disabled. Review training cells and local artifact paths before running them.

`.gitignore` excludes original notebooks, backups, raw data, local manifest and split, configuration, checkpoints, and derived arrays. Review the proposed Git file list and notebook sources for sensitive content before any commit; clearing outputs is not a guarantee of complete de-identification. Do not push until access and data policies are confirmed. The intended remote, if later approved, should initially be private.

The `brainmets` package contains data handling, the existing U-Net/ResNet architectures, notebook-specific loss variants, 2D training-step helpers, checkpoint loading, and resized/native-grid metrics. Cleaned experiment notebooks import those components; experiment settings, 3D training loop, preprocessing and sampling remain in their notebooks. The shared batch helper preserves the original paired flip and optimizer step. Model selection, checkpoints and validation protocol remain notebook-specific.

Run `python -m pytest -q` for synthetic tests. Architecture parity tests use a compatible `torchvision` installation and skip its ResNet checks if that dependency is unavailable. Tests compare packaged functions against small, de-identified reference definitions extracted from the original notebooks; they do not use MRI data or execute experiment training. Exact historical PyTorch, torchvision, CUDA and package versions and the original checkpoints are still needed to assess reproduction on JupyterHub.
