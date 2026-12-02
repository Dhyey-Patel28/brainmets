"""Regenerate the output-cleared JupyterHub training notebook."""
from pathlib import Path
import nbformat as nbf

root = Path(__file__).resolve().parent
m, c = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
nb = nbf.v4.new_notebook()
nb.metadata.kernelspec = {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}
nb.cells = [
    m('''# 53 — nnU-Net v2 ResEnc M: verified checkpoints

The default is **readiness only**. Mandatory storage and GPU stop/resume tests must pass before extended training. This is a new exploratory run, not a held-out test evaluation. Reuse the existing environment; do not install packages in this notebook.'''),
    c('''import os, sys
from pathlib import Path
CODE = Path(os.environ.get('NB53_CODE_DIR', Path.cwd())).resolve()
assert (CODE / 'pipeline.py').is_file(), 'Set NB53_CODE_DIR to the extracted package directory'
sys.path.insert(0, str(CODE))
PROJECT = Path(os.environ.get('BRAINMETS_PROJECT_DIR', '/home/jovyan/Project'))
DATASET = Path(os.environ.get('BRAIN_METS_DATA_ROOT', '/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks'))
PREPARED = Path(os.environ.get('NB53_PREPARED_DIR', PROJECT / 'data/nnunet_v2/raw/Dataset501_PretreatMetsBinary4Modal'))
SCRATCH = Path(os.environ.get('NB53_SCRATCH', '/tmp/brainmets_nb53_resenc_v2'))
PERSISTENT = Path(os.environ.get('NB53_PERSISTENT', '/home/jovyan/nb53_resenc_run_v2'))
NB52_RUN_DIR = os.environ.get('NB53_NB52_RUN_DIR')  # Optional private folder for paired comparisons.
ENABLE_TRAINING = False  # Set True only after checking readiness and resources.
RUN_REQUIRED_TESTS = False  # Set True for mandatory 800 MiB NFS and GPU resume tests.
STOP_AFTER = 15  # One of 5, 10, 15, 25, 100, 250, 500, 750, 1000.
DEADLINE = os.environ.get('NB53_DEADLINE', '2026-11-30T14:30:00-05:00')  # 2:30 PM Eastern today; update for future sessions.
os.environ['NB53_DEADLINE'] = DEADLINE  # Empty string disables the deadline.
from pipeline import inspect_environment, initialize, run_required_checks, execute
print('Training enabled:', ENABLE_TRAINING)'''),
    m('''## Readiness

Checks pinned nnU-Net, CUDA and GPU memory, cgroup RAM/CPU allocation, filesystem free space, original split/manifest and paths. Close the Notebook 52 GPU kernel first if necessary. Quota and session lifetime may be unknown. This stage does not access MRI volumes or train a model.'''),
    c('''report = inspect_environment(PROJECT, DATASET, PREPARED, SCRATCH, PERSISTENT)
print('Readiness passed. Review the resource report before enabling training.')'''),
    m('''## Explicit training launch

When `RUN_REQUIRED_TESTS` is True, the pipeline verifies inputs and the existing frozen plan, rebuilds or safely reuses scratch preprocessing, then runs fault tests, an approximately 800 MiB checkpoint round trip on actual persistent storage, and a real GPU signal-stop-and-resume smoke run. Tests use isolated temporary outputs. Only after they pass may `ENABLE_TRAINING` launch the 1,000-epoch experiment. The default stops at epoch 15 after native-grid evaluations at 5, 10 and 15. The deadline requests a stop after the current epoch; allow time for checkpointing before the 3 PM server shutdown. No held-out test images are read.'''),
    c('''if RUN_REQUIRED_TESTS or ENABLE_TRAINING:
    ctx = initialize(PROJECT, DATASET, PREPARED, SCRATCH, PERSISTENT)
if RUN_REQUIRED_TESTS:
    run_required_checks(ctx)
if ENABLE_TRAINING:
    execute(ctx, stop_after=STOP_AFTER, nb52_run_dir=NB52_RUN_DIR)
if not RUN_REQUIRED_TESTS and not ENABLE_TRAINING:
    print('Tests, training and dataset preprocessing are disabled.')'''),
    m('''## Results

Inspect persistent epoch-specific `brainmets_metrics.json`, model checkpoints, training logs and curves. The nnU-Net patch-validation pseudo Dice is not a native-volume metric. All results are exploratory; there is no automatic best-milestone selection. The earlier 0.6443 validation refinement is an approximate historical comparison, not an independent test result.''')]
nbf.validate(nb)
nbf.write(nb, root / '53_nnunet_resenc_training.ipynb')
