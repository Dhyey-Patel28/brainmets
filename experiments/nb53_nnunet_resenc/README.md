# Notebook 53: nnU-Net v2 ResEnc M

**Discontinued.** Persistent storage and checkpoint reliability limitations prevented a trustworthy experiment. The following procedures describe the historical package. No NB53 score is part of the study results.

This is an **unexecuted implementation**. No training or held-out test inference has been run in this workspace. Validate the synthetic integration gate and actual GPU benchmark on JupyterHub before trusting a run. All new results use the 30 validation patients and are exploratory.

## Transfer and environment

Upload the accompanying ZIP to JupyterHub, then:

```bash
mkdir -p ~/nb53_nnunet_resenc
unzip nb53_nnunet_resenc.zip -d ~/nb53_nnunet_resenc
cd ~/nb53_nnunet_resenc
python setup_env.py ~/nb53-venv
# Review the dry-run resolver report. Only then run:
python setup_env.py ~/nb53-venv --install
~/nb53-venv/bin/python -m ipykernel install --user --name nb53-resenc --display-name 'Python (NB53 ResEnc)'
```

`setup_env.py` creates a separate venv inheriting the existing CUDA-enabled PyTorch and torchvision. It pins `nnunetv2==2.4.1`, checks pip's proposed changes, rejects any proposed PyTorch, torchvision, triton or NVIDIA package installation, installs the remaining resolved dependencies inside that venv with `--no-deps`, checks the inherited torch versions and writes a freeze. It does not alter the original CUDA environment. Inspect `~/nb53-venv/nb53_pip_dry_run.json`; resolve any dependency conflict before proceeding. The run stores its own `environment_freeze.txt` and complete package versions. The pinned upstream [release](https://github.com/MIC-DKFZ/nnUNet/tree/v2.4.1) specifies the [ResEnc M preset](https://github.com/MIC-DKFZ/nnUNet/blob/v2.4.1/documentation/resenc_presets.md).

**Compatibility adapter:** upstream 2.4.1's polynomial scheduler passes a positional `verbose` argument removed in PyTorch 2.7. This package overrides only the scheduler wrapper, retaining upstream SGD and its `0.01 * (1 - epoch / 1000) ** 0.9` formula over the original 1,000-epoch horizon. Its checkpoint loader reads only this experiment's trusted local checkpoint explicitly with `weights_only=False`, because the pinned upstream predates PyTorch's changed default. Never load untrusted checkpoint files. These adaptations and the complete stack have **not** yet been tested on the specified JupyterHub.

## Run

Open `53_nnunet_resenc_training.ipynb` from the extracted package, select **Python (NB53 ResEnc)**, and use Restart Kernel and Run All. `ENABLE_TRAINING` defaults to `False`; the first run only reports environment and resource readiness. Free GPU memory occupied by Notebook 52 before starting. Defaults are project `/home/jovyan/Project`, shared dataset `/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks`, prepared input `Project/data/nnunet_v2/raw/Dataset501_PretreatMetsBinary4Modal`, private scratch `/tmp/brainmets_nb53_resenc`, and persistent output `/home/jovyan/nb53_resenc_run`. Override via the notebook cell or the corresponding `NB53_*` environment variables. Set `NB53_NB52_RUN_DIR` to the private NB52 output directory for paired comparisons, or leave it unset for aggregate historical context only.

After reviewing readiness, set `ENABLE_TRAINING = True` and run all. It runs a separate synthetic integration gate, then verifies the 170 allowed cases' modality links, canonical geometry, and binary masks against original whole-tumor annotations. A train-only raw view is staged under `/tmp`; the official M planner sees only the original 140 training cases. Fingerprint and plans are hashed and persisted. The pinned preprocessor applies the frozen plans separately to both train and validation cases; hashes are checked again, and the custom trainer rejects any absent or different fold and any extra preprocessed case. There is no automatic split generation. MRI inputs are read only and held-out test MRI is never accessed.

Before full preprocessing, one training case is actually preprocessed and compressed/unpacked size is measured. The notebook checks a projected footprint with a 50% margin plus 10 GiB. One case cannot bound every patient's size; monitor `/tmp`, container memory, and quota throughout, especially because the ephemeral quota is unknown. One preprocessing worker is used. The full dataset is then cached under `/tmp`, not `/dev/shm`; persistent fingerprint, plans and split are used to rebuild a missing cache on restart. Do not run simultaneous kernels using the same output directories.

Once data are ready, six real GPU optimizer steps run in a disposable model/output directory to measure throughput, peak GPU memory and process-tree CPU utilization; these weights are not used to initialize the experiment. The reported compute-only estimate excludes full validation, preprocessing and checkpoint writes. The real run begins from fresh nnU-Net initialization, uses the standard full 1,000-epoch horizon, and stops for native-grid evaluation at **25, 100, 250, 500, 750 and 1000**. The original internal patch-validation pseudo Dice is distinct from these native-volume metrics.

`STOP_AFTER` can be set to one of the milestones. Restart Kernel and Run All with the same paths and `ENABLE_TRAINING = True` to resume; identical code and package versions are required. Latest full optimizer/scaler/logging checkpoints are atomically saved every 25 epochs and milestone copies are retained. An abrupt termination can repeat up to 25 epochs; a caught SIGTERM/SIGINT requests a save at the next completed epoch, but cannot survive a killed server. Training and validation workers run in subprocesses. The upstream checkpoint does not preserve all augmentation-worker RNG state, so restart is not guaranteed bitwise identical.

Each milestone's persistent folder contains the original-grid validation predictions and `brainmets_metrics.json`, with mean/median per-patient Dice, mean IoU, 26-connected region coverage (at least 5% overlap), small-region coverage (<100 voxels), zero-Dice cases, false-positive voxels and predicted components, plus native inference time. If NB52 files are provided, paired patient differences and 2,000 patient-bootstrap intervals are included. No threshold sweep or automatic best-milestone selection is performed. Outputs include patient identifiers and must remain private.

The earlier NB52 results supplied for context are parent Dice 0.606391 (14/75 small regions), control 0.598963 (12/75) and component 0.596915 (15/75). The historical 0.6443 refinement value is approximate and exploratory; compare it as such, not as independent test evidence. The locked Notebook 24 test is never rerun here.

## Verification and limits

Run `python -m pytest -q test_core.py test_nnunet_integration.py` for CPU tests. The integration test is skipped unless `NB53_RUN_INTEGRATION=1`; the training pipeline sets that variable and requires the pinned version, a passing synthetic train-only fingerprint/frozen-validation check and native-grid export test. Local development lacks nnU-Net, torchvision and a CUDA GPU, so version-specific preprocessing, checkpoint resume, scheduler compatibility, inference, JupyterHub resource use and full pipeline execution are not yet verified. Do not treat the package as experimentally validated until those gates pass on JupyterHub. The separate readiness notebook from the earlier package is also included unchanged.
