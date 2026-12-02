"""Build output-cleared experiment notebooks from the checked-in cell sources."""
from pathlib import Path
import nbformat as nbf

HERE = Path(__file__).resolve().parent


def notebook(cells, filename):
    nb = nbf.v4.new_notebook()
    nb.cells = cells
    nb.metadata.kernelspec = {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}
    nb.metadata.language_info = {'name': 'python'}
    nbf.validate(nb)
    nbf.write(nb, HERE / filename)


m, c = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
notebook([
    m('''# 52 — Matched component-aware fine-tuning

**Unexecuted. Run All defaults to preflight only; enable training explicitly below.** Two matched six-epoch continuations start from the locked Notebook 20 checkpoint. The original test partition and test images are never used. Validation results are exploratory. Read `README.md` in the uploaded package before starting. Never run two kernels against one output directory.'''),
    m('''## 1. Configure JupyterHub paths

Upload and unzip the **complete** package into a new folder. Set the paths below to the real locations. The output must be private, persistent, new and outside both the original project and dataset. The manifest paths are relative to `BRAIN_METS_DATA_ROOT`.'''),
    c('''import os
from pathlib import Path

PROJECT_DIR = Path(os.environ.get('BRAINMETS_PROJECT_DIR', '/home/jovyan/Project')).expanduser()
DATASET_ROOT = Path(os.environ.get('BRAIN_METS_DATA_ROOT', '/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks')).expanduser()
RUN_DIR = Path(os.environ.get('NB52_RUN_DIR', '/home/jovyan/nb52_runs/seed_52042')).expanduser()
CODE_DIR = Path(os.environ.get('NB52_CODE_DIR', Path.cwd())).expanduser().resolve()
assert (CODE_DIR / 'experiment.py').is_file(), 'Set NB52_CODE_DIR to the uploaded experiment folder.'
import sys
sys.path.insert(0, str(CODE_DIR))
from experiment import CONFIG, readiness, run
ENABLE_TRAINING = os.environ.get('NB52_ENABLE_TRAINING', '0') == '1'  # Explicitly set True to train.
CONFIG['checkpoint_interval_patients'] = int(os.environ.get('NB52_CHECKPOINT_INTERVAL', '5'))
print('Code folder:', CODE_DIR)'''),
    m('''## 2. Environment, provenance and patient split checks

Reports GPU/free memory, package versions, free space and quota; verifies actual Notebook 20 definitions including normalization, metadata, exact checkpoint and strict model-state loading; and evaluates the parent model on original validation patients. It opens validation images, never test images. It measures synthetic GPU throughput and temporary-file storage speed without training. Any mismatch stops execution.'''),
    c('''prepared = readiness(PROJECT_DIR, DATASET_ROOT, RUN_DIR)
print('Readiness passed; parent checkpoint reproduced on validation. Training enabled:', ENABLE_TRAINING)'''),
    m('''## 3. Train only when explicitly enabled

When `ENABLE_TRAINING` is True, Run All uses readiness results and runs both arms for six epochs, validating at 0, 2, 4 and 6. A resumable checkpoint is saved every configured number of patients and at each completed epoch. Reports contain patient IDs and must remain private. Interruption can repeat work after the most recent saved checkpoint.'''),
    c('''if ENABLE_TRAINING:
    run(PROJECT_DIR, DATASET_ROOT, RUN_DIR, prepared=prepared)
else:
    print('Preflight only; no training started. Set ENABLE_TRAINING = True to launch.')'''),
    m('''## 4. Interpret results

Review `benchmark.json`, each arm's `history.json`, validation reports and `comparison.json`. The native whole-mask small-region definition and false-positive conventions are fixed in the README. Weighting by inverse native slice support reduces repeated-slice influence but does **not** guarantee equal weight per 3D component when the sampler revisits regions. Inspect the logged exposure by slice-support group. No result is a held-out test result.''')
], '52_component_aware.ipynb')

notebook([
    m('''# 53 — nnU-Net v2 ResEnc M: read-only readiness

This notebook checks JupyterHub availability of the previous train/validation preparation. It does not plan, preprocess, train, install packages, open image volumes, or examine held-out test images. Read `NOTEBOOK_53_PLAN.md` before implementing any experiment. Existing files are not changed.'''),
    c('''import os, sys, csv, json, hashlib, shutil, platform
from pathlib import Path
from collections import Counter
from importlib import metadata

PROJECT = Path(os.environ.get('BRAINMETS_PROJECT_DIR', '/home/jovyan/Project')).expanduser()
PREPARED = Path(os.environ.get('NB53_PREPARED_DIR', PROJECT / 'data/nnunet_v2/raw/Dataset501_PretreatMetsBinary4Modal')).expanduser()
OUTPUT_PARENT = Path(os.environ.get('NB53_OUTPUT_PARENT', '/home/jovyan')).expanduser()
print('Python:', platform.python_version())
for package in ('torch', 'torchvision', 'nnunetv2', 'numpy', 'nibabel', 'scipy'):
    try: print(package, metadata.version(package))
    except metadata.PackageNotFoundError: print(package, 'not installed')
try:
    import torch
    print('CUDA available:', torch.cuda.is_available())
    if torch.cuda.is_available():
        free, total = torch.cuda.mem_get_info()
        print('GPU:', torch.cuda.get_device_name(0), 'free/total GiB:', round(free/2**30, 2), round(total/2**30, 2))
except ImportError: print('PyTorch unavailable')
print('Filesystem free GiB:', round(shutil.disk_usage(OUTPUT_PARENT).free/2**30, 2))
print('quota command:', shutil.which('quota') or 'unavailable; inspect quota separately')'''),
    m('''## Verify the original split and old preparation

Only names and link existence are checked; images and masks are not opened. The presence of filenames is not proof of correct geometry, labels or training-only fingerprinting. The cell stops if preparation is missing or has unexpected/test IDs. It does not print patient IDs.'''),
    c('''def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''): h.update(block)
    return h.hexdigest()

split_path = PROJECT / 'data/splits.csv'
assert sha(split_path) == '8b1fe8c2da5d0eee7537d5f158c7e8cc86a696a2df1d2348914f6f859d953b08', 'Original split missing or changed'
with split_path.open(newline='', encoding='utf-8') as f:
    rows = list(csv.DictReader(f))
roles = {role: {r['patient_id'] for r in rows if r['split'] == role} for role in ('train', 'val', 'test')}
assert [len(roles[x]) for x in ('train', 'val', 'test')] == [140, 30, 30]
assert len({r['patient_id'] for r in rows}) == 200 and len(rows) == 200
assert not (roles['train'] & roles['val'] or roles['train'] & roles['test'] or roles['val'] & roles['test'])
allowed = roles['train'] | roles['val']
assert PREPARED.is_dir(), 'Old preparation not available; do not recreate or overwrite it in this notebook'
dataset = json.loads((PREPARED / 'dataset.json').read_text(encoding='utf-8'))
assert dataset['channel_names'] == {'0': 'FLAIR', '1': 'T1c', '2': 'T2w', '3': 'T1n'}
assert dataset['labels'] == {'background': 0, 'whole_tumor': 1} and dataset['numTraining'] == 170
assert dataset['file_ending'] == '.nii.gz'
images = list((PREPARED / 'imagesTr').glob('*.nii.gz'))
labels = list((PREPARED / 'labelsTr').glob('*.nii.gz'))
image_keys = [p.name[:-7].rsplit('_', 1) for p in images]
assert all(len(pair) == 2 and pair[1] in ('0000', '0001', '0002', '0003') for pair in image_keys)
image_ids = {pair[0] for pair in image_keys}
label_ids = {p.name[:-7] for p in labels}
assert image_ids == allowed and label_ids == allowed, 'Preparation does not match train+validation exactly'
assert len(images) == 680 and len(labels) == 170
assert all(v == 4 for v in Counter(pair[0] for pair in image_keys).values())
assert all(p.exists() for p in images + labels), 'Missing or broken train/validation link'
print('Split: 140 train, 30 validation, 30 isolated test IDs.')
print('Old preparation present: 680 channels and 170 labels, names and link targets exist.')
print('No MRI data opened. Geometry, masks and fingerprint provenance still require verification.')'''),
    m('''## Next steps

Do not run planning on the combined 170 cases: the fingerprint must be fitted to training patients only. Follow the staged implementation and resource checks in `NOTEBOOK_53_PLAN.md`. This readiness check does not authorize or implement a training run.''')
], '53_nnunet_feasibility.ipynb')
