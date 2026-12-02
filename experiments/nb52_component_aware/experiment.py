"""Matched continuation experiment; reads the original project, writes only to a new run directory."""
import os
os.environ.setdefault('CUBLAS_WORKSPACE_CONFIG', ':4096:8')
import csv
import ast
import importlib.metadata
import hashlib
import inspect
import json
import random
import shutil
import subprocess
import platform
import time
import tempfile
from pathlib import Path

import numpy as np
from scipy import ndimage as ndi
import torch

import nb20_reference as ref
from component_loss import augment_with_ids, build_region_ids, component_positive_loss

EXPECTED_METADATA = {
    'manifest.csv': 'ec73213d0a3279d2b6b542b2895cfb2e223fc626db13d5f07010b8f9610040bd',
    'splits.csv': '8b1fe8c2da5d0eee7537d5f158c7e8cc86a696a2df1d2348914f6f859d953b08',
}
EXPECTED_CHECKPOINT = 'ba26620908ab9ae61255a99b38f6cdfadd8cbddb5c104db341d97e369ecc6b76'
CHECKPOINT_NAME = 'resnet50_t2f_t1c_t2w_multitask_core_edema_v1_best.pt'
HERE = Path(__file__).resolve().parent
CONFIG = {'seed': 52042, 'epochs': 6, 'validate_epochs': [0, 2, 4, 6], 'batch_size': 4,
          'lambda_component': 0.25, 'blend': 0.25, 'threshold': 0.5,
          'encoder_lr': 3e-6, 'decoder_lr': 4e-5, 'head_lr': 1e-4,
          'weight_decay': 1e-4, 'minimum_lr': 1e-6, 'amp': True, 'checkpoint_interval_patients': 5}


def digest(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def read_csv(path):
    with path.open(newline='', encoding='utf-8') as f:
        return list(csv.DictReader(f))


def seed_for(*parts):
    return int.from_bytes(hashlib.sha256(':'.join(map(str, parts)).encode()).digest()[:8], 'little') % (2**31)


def make_sampler():
    """Extend only the returned target channels; original sample draws stay unchanged."""
    source = inspect.getsource(ref.sample_patient)
    old = '    normalized, labels, target = load_case(cid)'
    new = ('    normalized, labels, target = load_case(cid)\n'
           '    region_ids, support = build_region_ids(target[0])\n'
           '    target = np.concatenate([target, region_ids[None]], axis=0)')
    assert source.count(old) == 1
    source = source.replace(old, new)
    old_shape = 'assert yy.shape == (SAMPLES_PER_CASE, 3, IMAGE_SIZE, IMAGE_SIZE)'
    assert source.count(old_shape) == 1
    source = source.replace(old_shape, 'assert yy.shape == (SAMPLES_PER_CASE, 4, IMAGE_SIZE, IMAGE_SIZE)')
    binary_assert = 'assert torch.all((yy == 0) | (yy == 1))'
    assert source.count(binary_assert) == 1
    source = source.replace(binary_assert, 'assert torch.all((yy[:, :3] == 0) | (yy[:, :3] == 1))')
    assert source.count('return xx, yy') == 1
    source = source.replace('return xx, yy', 'return xx, yy, support')
    namespace = ref.__dict__
    namespace['build_region_ids'] = build_region_ids
    exec(compile(source, '<nb52-extended-sampler>', 'exec'), namespace)
    sampler = namespace['sample_patient']
    # Keep the copied original available for direct parity testing.
    namespace['sample_patient'] = _ORIGINAL_SAMPLER
    return sampler


_ORIGINAL_SAMPLER = ref.sample_patient


def verify_source(notebook):
    """Compare ASTs of all copied definitions with the actual Notebook 20."""
    document = json.loads(Path(notebook).read_text(encoding='utf-8'))
    originals = {}
    for cell in document['cells']:
        if cell['cell_type'] != 'code':
            continue
        src = ''.join(cell['source'])
        try:
            tree = ast.parse(src)
        except SyntaxError:  # Ignore notebook-only magic cells, not definitions.
            continue
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                originals[node.name] = ast.dump(node, include_attributes=False)
    local = ast.parse((HERE / 'nb20_reference.py').read_text(encoding='utf-8'))
    defs = {n.name: ast.dump(n, include_attributes=False) for n in local.body
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))}
    wrong = sorted(k for k, v in defs.items() if originals.get(k) != v)
    if wrong:
        raise ValueError('Notebook 20 definitions differ: ' + ', '.join(wrong))
    return hashlib.sha256(json.dumps(defs, sort_keys=True).encode()).hexdigest()


def safe_load(path):
    safe = getattr(torch.serialization, 'safe_globals', None)
    if safe:
        from torch.torch_version import TorchVersion
        with safe([TorchVersion]):
            return torch.load(path, map_location='cpu', weights_only=True)
    return torch.load(path, map_location='cpu', weights_only=True)


def preflight(project_dir, dataset_root, run_dir):
    project = Path(project_dir).expanduser().resolve(strict=True)
    dataset = Path(dataset_root).expanduser().resolve(strict=True)
    run = Path(run_dir).expanduser().resolve()
    if run == project or project in run.parents or run == dataset or dataset in run.parents:
        raise ValueError('Experiment output must be outside both the original project and MRI dataset')
    if not dataset.is_dir():
        raise FileNotFoundError('Dataset root must be an existing directory')
    data = project / 'data'
    source_notebook = Path(os.environ.get('NB52_SOURCE_NOTEBOOK', project / '20_resnet50_t1c_flair_multitask_core_edema.ipynb'))
    source_hash = verify_source(source_notebook)
    if not isinstance(CONFIG['checkpoint_interval_patients'], int) or CONFIG['checkpoint_interval_patients'] < 1:
        raise ValueError('checkpoint_interval_patients must be a positive integer')
    for name, expected in EXPECTED_METADATA.items():
        if digest(data / name) != expected:
            raise ValueError(f'{name} does not match the original locked metadata')
    manifest, splits = read_csv(data / 'manifest.csv'), read_csv(data / 'splits.csv')
    case_map = {r['patient_id']: r for r in manifest}
    roles = {p: sorted(r['patient_id'] for r in splits if r['split'] == p) for p in ('train', 'val', 'test')}
    ids = [r['patient_id'] for r in splits]
    if (len(manifest) != 200 or len(case_map) != 200 or len(ids) != 200 or len(set(ids)) != 200
            or set(ids) != set(case_map) or [len(roles[x]) for x in ('train', 'val', 'test')] != [140, 30, 30]):
        raise ValueError('Manifest/split integrity or 140/30/30 counts do not match')
    missing = 0
    for cid in roles['train'] + roles['val']:
        row = case_map[cid]
        flair = dataset / row['flair_path']
        if flair.name.endswith('-t2f.nii.gz'): suffix = '-t2f.nii.gz'
        elif flair.name.endswith('-t2f.nii'): suffix = '-t2f.nii'
        else: raise ValueError('Unexpected training/validation FLAIR filename')
        ext = '.nii.gz' if suffix.endswith('.nii.gz') else '.nii'
        missing += not (dataset / row['mask_path']).is_file()
        for modality in ref.MODALITIES:
            path = flair.with_name(flair.name[:-len(suffix)] + '-' + modality + ext)
            missing += not path.is_file()
    if missing:
        raise FileNotFoundError(f'{missing} training/validation modality or mask paths are missing')
    lock = json.loads((data / 'final_eval_24' / 'evaluation_lock.json').read_text(encoding='utf-8'))
    lock_ckpt = lock['checkpoint_files']['Proposed ResNet50']
    if (lock_ckpt['checkpoint_sha256'] != EXPECTED_CHECKPOINT or lock_ckpt['epoch'] != 6
            or float(lock['locked_aux_blend']) != CONFIG['blend']
            or float(lock['locked_primary_threshold']) != CONFIG['threshold']):
        raise ValueError('Locked Notebook 24 metadata differs from the planned reference')
    ckpt_path = data / 'checkpoints' / CHECKPOINT_NAME
    if digest(ckpt_path) != EXPECTED_CHECKPOINT:
        raise ValueError('Notebook 20 checkpoint SHA-256 does not match the locked reference')
    checkpoint = safe_load(ckpt_path)
    if (checkpoint['model_name'] != 'ResNet50UNetMultiTask' or checkpoint['epoch'] != 6
            or tuple(checkpoint['modalities']) != ref.MODALITIES or checkpoint['image_size'] != ref.IMAGE_SIZE
            or float(checkpoint['blend']) != CONFIG['blend'] or float(checkpoint['whole_threshold']) != CONFIG['threshold']
            or list(checkpoint['train_patient_ids']) != roles['train']
            or list(checkpoint['validation_patient_ids']) != roles['val']):
        raise ValueError('Checkpoint experiment metadata or exact patient assignments differ')
    if not torch.cuda.is_available():
        raise RuntimeError('Notebook 52 requires a GPU-backed CUDA kernel')
    if run.exists() and not run.is_dir():
        raise ValueError('Run path is not a directory')
    parent = run
    while not parent.exists():
        parent = parent.parent
    if shutil.disk_usage(parent).free < 4 * 1024**3:
        raise RuntimeError('At least 4 GiB free space is required before starting')
    return project, dataset, run, case_map, roles, checkpoint, source_hash


def native_scores(pred, truth):
    pred, truth = np.asarray(pred, bool), np.asarray(truth, bool)
    if pred.shape != truth.shape:
        raise ValueError('Native prediction and reference shapes differ')
    tp = int((pred & truth).sum()); fp = int((pred & ~truth).sum()); fn = int((~pred & truth).sum())
    den = 2 * tp + fp + fn; union = tp + fp + fn
    structure = np.ones((3, 3, 3), dtype=np.uint8)
    truth_ids, n = ndi.label(truth, structure=structure)
    sizes = np.bincount(truth_ids.ravel(), minlength=n + 1)
    hits = np.bincount(truth_ids[pred], minlength=n + 1)
    detected = hits[1:] >= 0.05 * sizes[1:]
    small = sizes[1:] < 100
    pred_ids, npred = ndi.label(pred, structure=structure)
    overlapping = np.unique(pred_ids[truth])
    false_positive_components = npred - int(np.count_nonzero(overlapping))
    return {'dice': 1.0 if den == 0 else 2 * tp / den,
            'iou': 1.0 if union == 0 else tp / union, 'fp_voxels': fp, 'fn_voxels': fn,
            'fp_components': false_positive_components, 'regions': n, 'regions_covered': int(detected.sum()),
            'small_regions': int(small.sum()), 'small_covered': int((detected & small).sum())}


def validate(model, ids):
    rows = []
    for cid in ids:
        images, _, targets = ref.load_case(cid)
        probabilities, _, _ = ref.predict_native(model, images)
        rows.append({'patient_id': cid, **native_scores(probabilities >= CONFIG['threshold'], targets[0])})
    small = sum(x['small_regions'] for x in rows)
    result = {'mean_dice': float(np.mean([x['dice'] for x in rows])),
              'mean_iou': float(np.mean([x['iou'] for x in rows])),
              'zero_dice': sum(x['dice'] == 0 for x in rows),
              'small_covered': sum(x['small_covered'] for x in rows), 'small_regions': small,
              'small_coverage': (sum(x['small_covered'] for x in rows) / small if small else None),
              'fp_components': sum(x['fp_components'] for x in rows),
              'fp_components_per_patient': sum(x['fp_components'] for x in rows) / len(rows),
              'fp_voxels': sum(x['fp_voxels'] for x in rows)}
    return rows, result


def atomic_torch_save(obj, path):
    tmp = path.with_name(path.name + '.tmp')
    torch.save(obj, tmp)
    os.replace(tmp, path)


def write_json(path, obj):
    tmp = path.with_name(path.name + '.tmp')
    tmp.write_text(json.dumps(obj, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    os.replace(tmp, path)


def environment_report(project, dataset, output):
    """Report measurable resources before any patient images are accessed."""
    import importlib.metadata as md
    report = {'python': platform.python_version(), 'dataset_exists': Path(dataset).is_dir(),
              'project_exists': Path(project).is_dir(), 'cuda_available': torch.cuda.is_available(), 'packages': {}}
    for name in ('torch', 'torchvision', 'numpy', 'scipy', 'nibabel', 'jupyterlab'):
        try: report['packages'][name] = md.version(name)
        except md.PackageNotFoundError: report['packages'][name] = None
    if torch.cuda.is_available():
        free, total = torch.cuda.mem_get_info()
        report['gpu'] = torch.cuda.get_device_name(0)
        report['gpu_free_gib'] = round(free / 1024**3, 2)
        report['gpu_total_gib'] = round(total / 1024**3, 2)
    parent = Path(output).expanduser().resolve()
    while not parent.exists(): parent = parent.parent
    report['filesystem_free_gib'] = round(shutil.disk_usage(parent).free / 1024**3, 2)
    quota = shutil.which('quota')
    if quota:
        try:
            result = subprocess.run([quota, '-s'], capture_output=True, text=True, timeout=10)
            report['quota'] = (result.stdout + result.stderr).strip() or 'No quota details returned'
        except (OSError, subprocess.TimeoutExpired) as exc:
            report['quota'] = f'Unavailable: {exc}'
    else: report['quota'] = 'quota command unavailable; check JupyterHub quota separately'
    print(json.dumps(report, indent=2), flush=True)
    return report


def benchmark(source):
    """Synthetic forward/backward benchmark; no patient images or training state."""
    model = ref.ResNet50UNetMultiTask().to(ref.DEVICE)
    model.load_state_dict(source['model_state_dict'], strict=True)
    for p in model.encoder.parameters(): p.requires_grad_(False)
    for p in model.encoder.layer4.parameters(): p.requires_grad_(True)
    model.train()
    x = torch.randn(CONFIG['batch_size'], 3, ref.IMAGE_SIZE, ref.IMAGE_SIZE, device=ref.DEVICE)
    y = torch.zeros_like(x)
    torch.cuda.reset_peak_memory_stats()
    elapsed = []
    for i in range(4):
        torch.cuda.synchronize(); started = time.monotonic()
        model.zero_grad(set_to_none=True)
        with torch.autocast('cuda', enabled=CONFIG['amp']):
            loss = ref.multitask_loss(model(x), y)
        loss.backward()
        torch.cuda.synchronize()
        if i: elapsed.append(time.monotonic() - started)
    per_step = float(np.mean(elapsed))
    samples = 2 * CONFIG['epochs'] * 140 * ref.SAMPLES_PER_CASE
    result = {'batch_seconds': per_step, 'samples_per_second': CONFIG['batch_size'] / per_step,
              'compute_only_two_arm_hours': samples / (CONFIG['batch_size'] / per_step) / 3600,
              'peak_allocated_gib': torch.cuda.max_memory_allocated() / 1024**3,
              'caveat': 'Synthetic compute only: excludes data loading, optimizer, saves and validation; actual wall time will be longer.'}
    del model, x, y, loss
    torch.cuda.empty_cache()
    return result


def storage_benchmark(run_dir, model):
    """Measure private temporary sequential writes and estimate serialized state size."""
    parent = Path(run_dir)
    while not parent.exists(): parent = parent.parent
    chunk = bytes(1024 * 1024)
    started = time.monotonic()
    with tempfile.TemporaryFile(dir=parent) as f:
        for _ in range(16): f.write(chunk)
        f.flush()
        os.fsync(f.fileno())
    seconds = time.monotonic() - started
    model_bytes = sum(t.numel() * t.element_size() for t in model.state_dict().values())
    trainable_bytes = sum(p.numel() * p.element_size() for p in model.parameters() if p.requires_grad)
    estimated_checkpoint = model_bytes + 2 * trainable_bytes
    # 28 patient snapshots + one completed-epoch snapshot per arm/epoch at default interval.
    interval = CONFIG['checkpoint_interval_patients']
    patient_saves = 2 * CONFIG['epochs'] * ((140 - 1) // interval)
    epoch_saves = 2 * CONFIG['epochs']
    return {'synthetic_write_mib_per_second': 16 / seconds,
            'estimated_full_checkpoint_mib': estimated_checkpoint / 2**20,
            'estimated_patient_and_epoch_checkpoint_traffic_gib': (patient_saves + epoch_saves) * estimated_checkpoint / 2**30,
            'patient_interval_writes': patient_saves, 'completed_epoch_writes': epoch_saves,
            'weights_only_validation_writes': 2 * len([e for e in CONFIG['validate_epochs'] if e > 0]),
            'note': 'Estimate is model tensors plus two AdamW moment tensors; excludes serialization overhead, validation weights, retries, reads and metadata. Sequential write benchmark uses a temporary synthetic 16 MiB file and is not a checkpoint benchmark.'}


def readiness(project_dir, dataset_root, run_dir):
    """Run GPU/source/checkpoint and validation checks, but no optimizer steps or training."""
    environment_report(project_dir, dataset_root, run_dir)
    project, dataset, run_dir, cases, roles, source, source_hash = preflight(project_dir, dataset_root, run_dir)
    from torchvision.models import resnet50
    ref.resnet50 = resnet50
    ref.ROOT = dataset
    allowed = set(roles['train']) | set(roles['val'])
    ref.case_by_id = {k: v for k, v in cases.items() if k in allowed}
    ref.DEVICE = torch.device('cuda')
    # The reference function can only resolve IDs in this allowlist.
    sampler = make_sampler()
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.backends.cudnn.allow_tf32 = False
    torch.use_deterministic_algorithms(True)
    code_hashes = {p.name: digest(p) for p in (HERE / 'experiment.py', HERE / 'component_loss.py', HERE / 'nb20_reference.py')}
    signature = {'config': CONFIG, 'checkpoint_sha256': EXPECTED_CHECKPOINT, 'metadata_sha256': EXPECTED_METADATA,
                 'code_sha256': code_hashes, 'torch_version': str(torch.__version__),
                 'numpy_version': str(np.__version__), 'gpu': torch.cuda.get_device_name(0),
                 'cuda_version': torch.version.cuda, 'cudnn_version': torch.backends.cudnn.version(),
                 'python_version': platform.python_version(),
                 'torchvision_version': importlib.metadata.version('torchvision'),
                 'nibabel_version': importlib.metadata.version('nibabel'),
                 'scipy_version': importlib.metadata.version('scipy'),
                 'source_definitions_sha256': source_hash}
    probe = ref.ResNet50UNetMultiTask().to(ref.DEVICE)
    probe.load_state_dict(source['model_state_dict'], strict=True)
    for p in probe.encoder.parameters(): p.requires_grad_(False)
    for p in probe.encoder.layer4.parameters(): p.requires_grad_(True)
    storage = storage_benchmark(run_dir, probe)
    rows, metrics = validate(probe, roles['val'])
    if abs(metrics['mean_dice'] - 0.606392234708917) > 0.002:
        raise RuntimeError('Parent validation parity failed; do not continue before investigating')
    del probe
    speed = benchmark(source)
    print('Parent validation:', json.dumps(metrics, indent=2), flush=True)
    print('Measured synthetic GPU and storage checks:', json.dumps({'gpu': speed, 'storage': storage}, indent=2), flush=True)
    return {'run_dir': run_dir, 'roles': roles, 'source': source, 'sampler': sampler,
            'signature': signature, 'parent': {'summary': metrics, 'patients': rows},
            'benchmark': {'gpu': speed, 'storage': storage}}


def run(project_dir, dataset_root, run_dir, prepared=None):
    prepared = prepared or readiness(project_dir, dataset_root, run_dir)
    run_dir, roles, source, sampler = (prepared[k] for k in ('run_dir', 'roles', 'source', 'sampler'))
    signature = prepared['signature']
    if run_dir.exists():
        marker = run_dir / 'run.json'
        if not marker.is_file() or json.loads(marker.read_text(encoding='utf-8')) != signature:
            raise RuntimeError('Existing run directory has missing or mismatched provenance; choose a new directory')
    else:
        run_dir.mkdir(parents=True)
        write_json(run_dir / 'run.json', signature)
    write_json(run_dir / 'benchmark.json', prepared['benchmark'])
    write_json(run_dir / 'parent_validation.json', prepared['parent'])
    for arm in ('control', 'component'):
        train_arm(arm, run_dir, roles, source, sampler, parent_report=prepared['parent'])
    compare_arms(run_dir)
    print('Completed both arms. Validation is exploratory; original test remains locked.')


def train_arm(arm, run_dir, roles, source, sampler, parent_report=None):
    model = ref.ResNet50UNetMultiTask().to(ref.DEVICE)
    model.load_state_dict(source['model_state_dict'], strict=True)
    for p in model.encoder.parameters(): p.requires_grad_(False)
    for p in model.encoder.layer4.parameters(): p.requires_grad_(True)
    groups = [([p for p in model.encoder.parameters() if p.requires_grad], CONFIG['encoder_lr']),
              ([p for name, p in model.named_parameters() if p.requires_grad and name.startswith(('dec', 'out.'))], CONFIG['decoder_lr']),
              (list(model.core_head.parameters()) + list(model.edema_head.parameters()), CONFIG['head_lr'])]
    optimizer = torch.optim.AdamW([{'params': p, 'lr': lr} for p, lr in groups], weight_decay=CONFIG['weight_decay'])
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=CONFIG['epochs'], eta_min=CONFIG['minimum_lr'])
    scaler = torch.amp.GradScaler('cuda', enabled=CONFIG['amp'])
    folder = run_dir / arm
    folder.mkdir(exist_ok=True)
    latest = folder / 'latest.pt'
    history = []
    start_epoch, start_patient, resume_total, resume_seen = 1, 0, 0.0, 0
    resume_exposure = {}
    resume_seconds = 0.0
    if latest.exists():
        state = safe_load(latest)
        if state['arm'] != arm or state['config'] != CONFIG:
            raise ValueError('Resume checkpoint does not match this arm or configuration')
        model.load_state_dict(state['model_state_dict'], strict=True)
        optimizer.load_state_dict(state['optimizer_state_dict'])
        scheduler.load_state_dict(state['scheduler_state_dict'])
        scaler.load_state_dict(state['scaler_state_dict'])
        history = state['history']
        start_epoch = int(state['next_epoch'])
        start_patient = int(state['next_patient'])
        resume_total, resume_seen = state['running_total'], state['running_seen']
        resume_exposure = state['exposure']
        resume_seconds = state['epoch_seconds']
        write_json(folder / 'history.json', history)
    else:
        rows, metrics = (parent_report['patients'], parent_report['summary']) if parent_report else validate(model, roles['val'])
        if abs(metrics['mean_dice'] - 0.606392234708917) > 0.002:
            raise RuntimeError('Parent validation parity failed; do not continue before investigating')
        write_json(folder / 'validation_epoch_00.json', {'summary': metrics, 'patients': rows})
    for epoch in range(start_epoch, CONFIG['epochs'] + 1):
        started = time.monotonic()
        model.train()
        order = np.random.default_rng(seed_for(CONFIG['seed'], epoch, 'order')).permutation(roles['train'])
        total = resume_total if epoch == start_epoch else 0.0
        seen = resume_seen if epoch == start_epoch else 0
        exposure = resume_exposure.copy() if epoch == start_epoch else {}
        elapsed_before = resume_seconds if epoch == start_epoch else 0.0
        first_patient = start_patient if epoch == start_epoch else 0
        for patient_index, cid in enumerate(order):
            if patient_index < first_patient:
                continue
            x, y_with_ids, support = sampler(str(cid), epoch)
            gen = torch.Generator(device='cpu').manual_seed(seed_for(CONFIG['seed'], epoch, cid, 'permutation'))
            order_samples = torch.randperm(len(x), generator=gen)
            for j in range(0, len(order_samples), CONFIG['batch_size']):
                ix = order_samples[j:j + CONFIG['batch_size']]
                xb = x[ix].to(ref.DEVICE, non_blocking=True)
                yb = y_with_ids[ix, :3].to(ref.DEVICE, non_blocking=True)
                ids = y_with_ids[ix, 3:4].to(ref.DEVICE, non_blocking=True)
                batch_seed = seed_for(CONFIG['seed'], epoch, cid, j, 'augment')
                torch.manual_seed(batch_seed)
                torch.cuda.manual_seed_all(batch_seed)
                xb, yb, ids = augment_with_ids(ref, xb, yb, ids)
                for labels in ids.detach().cpu().numpy()[:, 0]:
                    for rid in np.unique(labels):
                        if rid == 0: continue
                        slices = int(support[int(rid)])
                        group = '1-2' if slices <= 2 else ('3-8' if slices <= 8 else '9+')
                        stat = exposure.setdefault(group, {'appearances': 0, 'weighted_appearances': 0.0})
                        stat['appearances'] += 1
                        stat['weighted_appearances'] += 1.0 / slices
                optimizer.zero_grad(set_to_none=True)
                with torch.autocast('cuda', enabled=CONFIG['amp']):
                    logits = model(xb)
                    base = ref.multitask_loss(logits, yb)
                    extra = component_positive_loss(logits[:, 0:1], ids, support) if arm == 'component' else base.new_zeros(())
                    loss = base + CONFIG['lambda_component'] * extra
                if not torch.isfinite(loss):
                    raise FloatingPointError('Non-finite training loss')
                scaler.scale(loss).backward()
                scaler.step(optimizer)
                scaler.update()
                total += float(loss.detach()) * len(ix); seen += len(ix)
            # The final patient is covered by the mandatory epoch checkpoint.
            if (patient_index + 1) % CONFIG['checkpoint_interval_patients'] == 0 and patient_index + 1 < len(order):
                save_started = time.monotonic()
                atomic_torch_save({'arm': arm, 'next_epoch': epoch, 'next_patient': patient_index + 1,
                               'running_total': total, 'running_seen': seen, 'exposure': exposure,
                               'epoch_seconds': elapsed_before + time.monotonic() - started, 'config': CONFIG, 'history': history,
                               'model_state_dict': model.state_dict(), 'optimizer_state_dict': optimizer.state_dict(),
                               'scheduler_state_dict': scheduler.state_dict(), 'scaler_state_dict': scaler.state_dict()}, latest)
                print(f'{arm}: checkpoint {latest.stat().st_size / 2**20:.1f} MiB, '
                      f'{time.monotonic() - save_started:.2f} s', flush=True)
            if (patient_index + 1) % 10 == 0 or patient_index + 1 == len(order):
                print(f'{arm}: epoch {epoch}/{CONFIG["epochs"]}, patients {patient_index + 1}/{len(order)}, '
                      f'elapsed {(elapsed_before + time.monotonic() - started) / 60:.1f} min', flush=True)
        scheduler.step()
        row = {'epoch': epoch, 'train_loss': total / seen, 'samples': seen,
               'training_seconds': round(elapsed_before + time.monotonic() - started, 2),
               'component_exposure_by_native_slice_support': exposure, 'validation': None}
        if epoch in CONFIG['validate_epochs']:
            rows, metrics = validate(model, roles['val'])
            row['validation'] = metrics
            write_json(folder / f'validation_epoch_{epoch:02}.json', {'summary': metrics, 'patients': rows})
            atomic_torch_save({'arm': arm, 'epoch': epoch, 'model_state_dict': model.state_dict(),
                               'config': CONFIG}, folder / f'weights_epoch_{epoch:02}.pt')
        history.append(row)
        atomic_torch_save({'arm': arm, 'next_epoch': epoch + 1, 'next_patient': 0,
                           'running_total': 0.0, 'running_seen': 0, 'exposure': {}, 'epoch_seconds': 0.0, 'config': CONFIG, 'history': history,
                           'model_state_dict': model.state_dict(), 'optimizer_state_dict': optimizer.state_dict(),
                           'scheduler_state_dict': scheduler.state_dict(), 'scaler_state_dict': scaler.state_dict()}, latest)
        write_json(folder / 'history.json', history)
        print(arm, 'epoch', epoch, 'training loss', round(row['train_loss'], 4),
              'validation', row['validation'], flush=True)


def compare_arms(run_dir):
    reports = {'parent': json.loads((run_dir / 'parent_validation.json').read_text(encoding='utf-8'))}
    for arm in ('control', 'component'):
        f = run_dir / arm / f"validation_epoch_{CONFIG['epochs']:02}.json"
        reports[arm] = json.loads(f.read_text(encoding='utf-8'))
    comparison = {'summaries': {k: v['summary'] for k, v in reports.items()}, 'comparisons': {},
                  'note': 'Exploratory patient bootstrap; validation patients are not independent test data. No automatic checkpoint selection or prespecified acceptable FP threshold.'}
    for reference, candidate in (('parent', 'control'), ('parent', 'component'), ('control', 'component')):
        comparison['comparisons'][candidate + '_minus_' + reference] = paired_analysis(
            reports[reference]['patients'], reports[candidate]['patients'])
    relative = comparison['comparisons']['component_minus_control']['intervals']
    coverage = relative['pooled_small_coverage_difference']['estimate']
    fp = relative['fp_components_mean_difference']['estimate']
    comparison['interpretation'] = {
        'component_vs_control_small_coverage': 'undefined (no small regions)' if coverage is None else
            ('increased' if coverage > 0 else 'decreased' if coverage < 0 else 'unchanged'),
        'component_vs_control_fp_components': 'increased' if fp > 0 else 'decreased' if fp < 0 else 'unchanged',
        'acceptable_false_positive_cost': 'Undetermined: no acceptance threshold was prespecified; review paired differences and intervals.'}
    write_json(run_dir / 'comparison.json', comparison)
    print('Exploratory interpretation:', json.dumps(comparison['interpretation']), flush=True)
    print('Final parent/control/component comparisons saved to comparison.json (private patient-level data).', flush=True)


def paired_analysis(reference, candidate, bootstrap_samples=2000):
    a = {r['patient_id']: r for r in reference}
    b = {r['patient_id']: r for r in candidate}
    if len(a) != len(reference) or len(b) != len(candidate) or not a or set(a) != set(b):
        raise ValueError('Validation patient IDs must be unique and match between reports')
    ids = sorted(a)
    if any((a[i]['small_regions'], a[i]['regions']) != (b[i]['small_regions'], b[i]['regions']) for i in ids):
        raise ValueError('Ground truth region counts differ between comparisons')
    differences = []
    for i in ids:
        x, y = a[i], b[i]
        d = {'patient_id': i}
        for key in ('dice', 'iou', 'fp_voxels', 'fp_components', 'small_covered'):
            d[key] = y[key] - x[key]
        d['zero_dice'] = int(y['dice'] == 0) - int(x['dice'] == 0)
        d['small_regions'] = x['small_regions']
        d['small_coverage'] = d['small_covered'] / d['small_regions'] if d['small_regions'] else None
        differences.append(d)
    rng = np.random.default_rng(52042)
    indexes = rng.integers(0, len(ids), size=(bootstrap_samples, len(ids)))
    intervals = {}
    for key in ('dice', 'iou', 'fp_voxels', 'fp_components', 'zero_dice'):
        values = np.array([d[key] for d in differences], dtype=float)
        samples = values[indexes].mean(axis=1)
        intervals[key + '_mean_difference'] = {'estimate': float(values.mean()),
                 'percentile_95': [float(x) for x in np.quantile(samples, [0.025, 0.975])]}
    numerator = np.array([d['small_covered'] for d in differences], dtype=float)
    denominator = np.array([d['small_regions'] for d in differences], dtype=float)
    den = denominator[indexes].sum(axis=1)
    ratios = numerator[indexes].sum(axis=1)[den > 0] / den[den > 0]
    intervals['pooled_small_coverage_difference'] = {'estimate': float(numerator.sum() / denominator.sum()) if denominator.sum() else None,
         'percentile_95': [float(x) for x in np.quantile(ratios, [0.025, 0.975])] if len(ratios) else None,
         'valid_bootstrap_samples': int(len(ratios))}
    return {'patients': differences, 'bootstrap_samples': bootstrap_samples, 'intervals': intervals}
