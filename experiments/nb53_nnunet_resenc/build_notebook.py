"""Regenerate the output-cleared JupyterHub training notebook."""
from pathlib import Path
import nbformat as nbf

root = Path(__file__).resolve().parent
m, c = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
nb = nbf.v4.new_notebook()
nb.metadata.kernelspec = {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}
nb.cells = [
    m('''# 53 — nnU-Net v2 ResEnc M: controlled training

The default is **readiness only**. Training starts only when `ENABLE_TRAINING = True`. This is a new exploratory experiment, not a held-out test evaluation. Read `README.md` before running. Install the pinned environment separately; do not install packages in this notebook.'''),
    c('''import os, sys
from pathlib import Path
CODE = Path(os.environ.get('NB53_CODE_DIR', Path.cwd())).resolve()
assert (CODE / 'pipeline.py').is_file(), 'Set NB53_CODE_DIR to the extracted package directory'
sys.path.insert(0, str(CODE))
PROJECT = Path(os.environ.get('BRAINMETS_PROJECT_DIR', '/home/jovyan/Project'))
DATASET = Path(os.environ.get('BRAIN_METS_DATA_ROOT', '/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks'))
PREPARED = Path(os.environ.get('NB53_PREPARED_DIR', PROJECT / 'data/nnunet_v2/raw/Dataset501_PretreatMetsBinary4Modal'))
SCRATCH = Path(os.environ.get('NB53_SCRATCH', '/tmp/brainmets_nb53_resenc'))
PERSISTENT = Path(os.environ.get('NB53_PERSISTENT', '/home/jovyan/nb53_resenc_run'))
NB52_RUN_DIR = os.environ.get('NB53_NB52_RUN_DIR')  # Optional private folder for paired comparisons.
ENABLE_TRAINING = False  # Set True only after checking readiness and resources.
STOP_AFTER = 1000  # One of 25, 100, 250, 500, 750, 1000.
from pipeline import inspect_environment, initialize, execute
print('Training enabled:', ENABLE_TRAINING)'''),
    m('''## Readiness

Checks pinned nnU-Net, CUDA and GPU memory, cgroup RAM/CPU allocation, filesystem free space, original split/manifest and paths. Close the Notebook 52 GPU kernel first if necessary. Quota and session lifetime may be unknown. This stage does not access MRI volumes or train a model.'''),
    c('''report = inspect_environment(PROJECT, DATASET, PREPARED, SCRATCH, PERSISTENT)
print('Readiness passed. Review the resource report before enabling training.')'''),
    m('''## Explicit training launch

When enabled, the pipeline first runs the pinned-version synthetic leakage and reconstruction integration test. It then verifies all 170 allowed cases, creates a train-only fingerprint and ResEnc M plan, measures a scratch sample, preprocesses with frozen plans, performs a short actual GPU optimizer benchmark in a disposable model, and runs/resumes the full 1,000-epoch schedule. Each milestone is validated on the original 30 validation patients before continuing. Results and checkpoints are private and persistent. No test images are read. Abrupt server termination can lose work since the last saved epoch.'''),
    c('''if ENABLE_TRAINING:
    ctx = initialize(PROJECT, DATASET, PREPARED, SCRATCH, PERSISTENT)
    execute(ctx, stop_after=STOP_AFTER, nb52_run_dir=NB52_RUN_DIR)
else:
    print('Training and dataset preprocessing are disabled.')'''),
    m('''## Results

Inspect persistent epoch-specific `brainmets_metrics.json`, model checkpoints, training logs and curves. The nnU-Net patch-validation pseudo Dice is not a native-volume metric. All results are exploratory; there is no automatic best-milestone selection. The earlier 0.6443 validation refinement is an approximate historical comparison, not an independent test result.''')]
nbf.validate(nb)
nbf.write(nb, root / '53_nnunet_resenc_training.ipynb')
