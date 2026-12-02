"""Version-specific, training-only planning and frozen-plan preprocessing."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import pickle
import zipfile
from pathlib import Path
import numpy as np

from core import DATASET_NAME, PLANS_NAME, atomic_json, checked_split, load_assignments, resource_report, sha256, verify_input_case
from deadline import expired


def configure_paths(scratch, persistent):
    scratch, persistent = Path(scratch).expanduser().resolve(), Path(persistent).expanduser().resolve()
    if str(scratch) == '/tmp' or Path('/tmp') not in scratch.parents:
        raise ValueError('Scratch must be a dedicated directory below /tmp')
    if persistent == scratch or scratch in persistent.parents or persistent == Path('/home/jovyan/Project'):
        raise ValueError('Choose a separate dedicated persistent output directory')
    old_run = Path('/home/jovyan/nb53_resenc_run').resolve()
    old_scratch = Path(os.environ.get('NB53_PREVIOUS_SCRATCH', '/tmp/brainmets_nb53_resenc')).resolve()
    if persistent == old_run or old_run in persistent.parents:
        raise ValueError('The failed original run is read-only; choose the new v2 output directory')
    if scratch == old_scratch or old_scratch in scratch.parents or scratch in old_scratch.parents:
        raise ValueError('The previous scratch directory is read-only; choose separate v2 scratch')
    return scratch, persistent


def environment(scratch, persistent):
    return {**os.environ, 'nnUNet_raw': str(scratch / 'raw'), 'nnUNet_preprocessed': str(scratch / 'preprocessed'),
            'nnUNet_results': str(persistent / 'results'), 'nnUNet_n_proc_DA': '2', 'nnUNet_def_n_proc': '1',
            'OMP_NUM_THREADS': '2', 'MKL_NUM_THREADS': '2', 'OPENBLAS_NUM_THREADS': '1',
            'nnUNet_compile': 'false', 'TMPDIR': str(scratch / 'temporary'),
            'PATH': str(Path(sys.executable).parent) + os.pathsep + os.environ.get('PATH', '')}


def link_exact(source, destination):
    source = Path(source).resolve(strict=True)
    destination = Path(destination)
    if destination.is_symlink():
        if destination.resolve(strict=True) != source: raise ValueError('Existing scratch link has a different target')
    elif destination.exists():
        raise FileExistsError('Refusing to replace a scratch file')
    else: destination.symlink_to(source)


def prepare(project, dataset, existing, scratch, persistent):
    """Stage only train cases for fingerprinting; never fingerprint 170 cases."""
    scratch, persistent = configure_paths(scratch, persistent)
    project, dataset, existing = map(lambda p: Path(p).expanduser().resolve(strict=True), (project, dataset, existing))
    if any(p == root or root in p.parents for p in (scratch, persistent) for root in (project, dataset, existing)):
        raise ValueError('Outputs may not be placed within existing inputs')
    roles, mapping = load_assignments(project)
    meta = json.loads((existing / 'dataset.json').read_text(encoding='utf-8'))
    if (meta.get('channel_names') != {'0': 'FLAIR', '1': 'T1c', '2': 'T2w', '3': 'T1n'} or
        meta.get('labels') != {'background': 0, 'whole_tumor': 1} or meta.get('file_ending') != '.nii.gz'):
        raise ValueError('Unexpected nnU-Net dataset modality/label metadata')
    image_ids = {p.name[:-12] for p in (existing / 'imagesTr').glob('*_0000.nii.gz')}
    label_ids = {p.name[:-7] for p in (existing / 'labelsTr').glob('*.nii.gz')}
    allowed = set(roles['train']) | set(roles['val'])
    if image_ids != allowed or label_ids != allowed:
        raise ValueError('Existing prepared IDs differ from original train/validation assignments')
    scratch.mkdir(parents=True, exist_ok=True); persistent.mkdir(parents=True, exist_ok=True)
    (scratch / 'temporary').mkdir(exist_ok=True)
    raw = scratch / 'raw' / DATASET_NAME
    (raw / 'imagesTr').mkdir(parents=True, exist_ok=True); (raw / 'labelsTr').mkdir(exist_ok=True)
    expected_names = {f'{cid}_{i:04}.nii.gz' for cid in roles['train'] for i in range(4)}
    existing_names = {p.name for p in (raw / 'imagesTr').iterdir()}
    if not existing_names <= expected_names: raise ValueError('Scratch raw dataset contains non-training cases')
    # Geometry and mask checks are explicit and restricted to the allowlist.
    for role in ('train', 'val'):
        for index, cid in enumerate(roles[role], 1):
            if expired(): raise RuntimeError('Graceful deadline reached during input verification')
            images, label = verify_input_case(cid, existing, dataset, mapping[cid])
            if role == 'train':
                for i, image in enumerate(images): link_exact(image, raw / 'imagesTr' / f'{cid}_{i:04}.nii.gz')
                link_exact(label, raw / 'labelsTr' / f'{cid}.nii.gz')
            if index % 25 == 0: print(f'Checked {index}/{len(roles[role])} {role} cases', flush=True)
    if {p.name for p in (raw / 'imagesTr').iterdir()} != expected_names:
        raise ValueError('Training-only raw staging is incomplete')
    atomic_json(raw / 'dataset.json', {**meta, 'numTraining': len(roles['train'])})
    split = [{'train': roles['train'], 'val': roles['val']}]
    checked_split(split, roles['train'], roles['val'])
    return {'scratch': scratch, 'persistent': persistent, 'project': project, 'dataset': dataset, 'existing': existing,
            'roles': roles, 'mapping': mapping, 'split': split}


def plan(ctx):
    """Use upstream fingerprint/planner only for the isolated training-only raw view."""
    scratch, persistent = ctx['scratch'], ctx['persistent']
    pre = scratch / 'preprocessed' / DATASET_NAME
    saved = persistent / 'frozen_plan'
    fp, plans = pre / 'dataset_fingerprint.json', pre / f'{PLANS_NAME}.json'
    previous = Path(os.environ.get('NB53_FROZEN_PLAN_SOURCE', '/home/jovyan/nb53_resenc_run/frozen_plan'))
    if not saved.exists() and previous.is_dir():
        lock = json.loads((previous / 'lock.json').read_text(encoding='utf8'))
        names = ('dataset_fingerprint.json', f'{PLANS_NAME}.json', 'dataset.json')
        if json.loads((previous / 'training_ids.json').read_text(encoding='utf8')) != ctx['roles']['train']:
            raise ValueError('Previous frozen plan has different training patients')
        for name in names:
            if sha256(previous / name) != lock[name]: raise ValueError('Previous planning artifact failed SHA-256 verification')
        temp = Path(tempfile.mkdtemp(prefix='.nb53-plan-', dir=persistent))
        try:
            for name in (*names, 'lock.json', 'training_ids.json'):
                shutil.copy2(previous / name, temp / name)
                if sha256(previous / name) != sha256(temp / name): raise ValueError('Planning artifact copy mismatch')
            os.replace(temp, saved)
        finally:
            if temp.exists(): shutil.rmtree(temp)
        print('Imported verified training-only plans from the previous run; original remains unchanged', flush=True)
    if saved.exists():
        if json.loads((saved / 'training_ids.json').read_text(encoding='utf8')) != ctx['roles']['train']:
            raise ValueError('Frozen fingerprint training assignments differ')
        lock = json.loads((saved / 'lock.json').read_text(encoding='utf-8'))
        for name in ('dataset_fingerprint.json', f'{PLANS_NAME}.json', 'dataset.json'):
            if sha256(saved / name) != lock[name]: raise ValueError('Persistent frozen planning artifact changed')
            pre.mkdir(parents=True, exist_ok=True)
            shutil.copy2(saved / name, pre / name)
        print('Restored frozen training-only plans to scratch')
        return
    env = environment(scratch, persistent)
    raw = scratch / 'raw' / DATASET_NAME
    actual = {p.name[:-12] for p in (raw / 'imagesTr').glob('*_0000.nii.gz')}
    label_ids = {p.name[:-7] for p in (raw / 'labelsTr').glob('*.nii.gz')}
    if actual != set(ctx['roles']['train']) or label_ids != actual:
        raise ValueError('Fingerprint raw view is not training-only')
    subprocess.run(['nnUNetv2_extract_fingerprint', '-d', '502', '-np', '1', '--verify_dataset_integrity'], env=env, check=True)
    subprocess.run(['nnUNetv2_plan_experiment', '-d', '502', '-pl', 'nnUNetPlannerResEncM'], env=env, check=True)
    if not fp.is_file() or not plans.is_file(): raise FileNotFoundError('Expected ResEnc M fingerprint/plans missing')
    shutil.copy2(raw / 'dataset.json', pre / 'dataset.json')
    saved.mkdir(parents=True)
    for name in ('dataset_fingerprint.json', f'{PLANS_NAME}.json', 'dataset.json'):
        shutil.copy2(pre / name, saved / name)
    atomic_json(saved / 'lock.json', {p.name: sha256(p) for p in (saved / 'dataset_fingerprint.json', saved / f'{PLANS_NAME}.json', saved / 'dataset.json')})
    atomic_json(saved / 'training_ids.json', ctx['roles']['train'])


def preprocess(ctx, sample_only=False):
    """Run pinned upstream per-case preprocessor using a frozen plan; no fingerprint calls."""
    import importlib.metadata
    if importlib.metadata.version('nnunetv2') != '2.4.1': raise RuntimeError('Requires pinned nnunetv2 2.4.1')
    os.environ.update(environment(ctx['scratch'], ctx['persistent']))
    from nnunetv2.preprocessing.preprocessors.default_preprocessor import DefaultPreprocessor
    from nnunetv2.utilities.plans_handling.plans_handler import PlansManager
    pre = ctx['scratch'] / 'preprocessed' / DATASET_NAME
    saved = ctx['persistent'] / 'frozen_plan'
    before = {name: sha256(pre / name) for name in ('dataset_fingerprint.json', f'{PLANS_NAME}.json', 'dataset.json')}
    if before != json.loads((saved / 'lock.json').read_text(encoding='utf8')):
        raise ValueError('Scratch fingerprint/plans differ from frozen training artifacts')
    plans = PlansManager(json.loads((pre / f'{PLANS_NAME}.json').read_text(encoding='utf8')))
    cfg = plans.get_configuration('3d_fullres')
    out = pre / cfg.data_identifier
    out.mkdir(parents=True, exist_ok=True)
    old_base = Path(os.environ.get('NB53_PREVIOUS_SCRATCH', '/tmp/brainmets_nb53_resenc')) / 'preprocessed' / DATASET_NAME
    if old_base.is_dir() and old_base.resolve() != pre.resolve():
        locked = json.loads((saved / 'lock.json').read_text(encoding='utf8'))
        if all((old_base / name).is_file() and sha256(old_base / name) == value for name, value in locked.items()):
            old_data = old_base / cfg.data_identifier
            if old_data.is_dir():
                print('Verifying reusable prior scratch cases; old files remain read-only.', flush=True)
                for cid in ctx['roles']['train'] + ctx['roles']['val']:
                    if expired(): raise RuntimeError('Graceful deadline reached during scratch-cache verification')
                    old_npz, old_pkl = old_data / f'{cid}.npz', old_data / f'{cid}.pkl'
                    new_npz, new_pkl = out / old_npz.name, out / old_pkl.name
                    if new_npz.exists() or new_pkl.exists() or not (old_npz.is_file() and old_pkl.is_file()): continue
                    try:
                        with zipfile.ZipFile(old_npz) as archive:
                            if archive.testzip() is not None: raise ValueError('corrupt cached data')
                            if not {'data.npy', 'seg.npy'}.issubset(archive.namelist()): raise ValueError('missing arrays')
                        with old_pkl.open('rb') as f: properties = pickle.load(f)  # trusted previous local run only
                        if not isinstance(properties, dict) or 'class_locations' not in properties:
                            raise ValueError('missing foreground sampling metadata')
                        link_exact(old_npz, new_npz); link_exact(old_pkl, new_pkl)
                    except (OSError, ValueError, EOFError, pickle.UnpicklingError, zipfile.BadZipFile) as exc:
                        print(f'Prior cached case rejected and will be rebuilt: {type(exc).__name__}', flush=True)
        else:
            print('Prior scratch plans differ or are missing; preprocessing will rebuild locally.', flush=True)
    dataset_json = json.loads((saved / 'dataset.json').read_text(encoding='utf8'))
    runner = DefaultPreprocessor(verbose=False)
    ids = [(role, cid) for role in ('train', 'val') for cid in ctx['roles'][role]]
    if sample_only: ids = [ids[0]]
    for role, cid in ids:
        if expired(): raise RuntimeError('Graceful deadline reached before the next preprocessing case')
        limits = resource_report(ctx['scratch'], ctx['persistent'])
        mem_limit, mem_current = limits.get('cgroup_memory_limit_bytes'), limits.get('cgroup_memory_current_bytes')
        if mem_limit and mem_current is not None and mem_limit - mem_current < 2 * 2**30:
            raise RuntimeError('Less than 2 GiB cgroup memory headroom before preprocessing next case')
        if limits['scratch_free_bytes'] < 10 * 2**30:
            raise RuntimeError('Scratch safety reserve of 10 GiB would be breached')
        stem = out / cid
        if (out / (cid + '.npz')).is_file() and (out / (cid + '.pkl')).is_file(): continue
        images = [ctx['existing'] / 'imagesTr' / f'{cid}_{i:04}.nii.gz' for i in range(4)]
        label = ctx['existing'] / 'labelsTr' / f'{cid}.nii.gz'
        temp = str(out / (cid + '.partial'))
        runner.run_case_save(temp, [str(p) for p in images], str(label), plans, cfg, dataset_json)
        os.replace(temp + '.npz', str(stem) + '.npz'); os.replace(temp + '.pkl', str(stem) + '.pkl')
        print('Preprocessed a', role, 'case', flush=True)
    if {name: sha256(pre / name) for name in before} != before:
        raise RuntimeError('Frozen training fingerprint or plans changed during preprocessing')
    if sample_only:
        with np.load(out / (ids[0][1] + '.npz')) as sample:
            unpacked = sample['data'].nbytes + sample['seg'].nbytes
        compressed = (out / (ids[0][1] + '.npz')).stat().st_size
        compressed_present = sum((out / f'{cid}.npz').is_file() for cid in ctx['roles']['train'] + ctx['roles']['val'])
        unpacked_present = sum((out / f'{cid}.npy').is_file() and (out / f'{cid}_seg.npy').is_file()
                               for cid in ctx['roles']['train'] + ctx['roles']['val'])
        estimated = (170 - compressed_present) * compressed + (170 - unpacked_present) * unpacked
        free = resource_report(ctx['scratch'], ctx['persistent'])['scratch_free_bytes']
        print(f'One-case scratch bytes: compressed={compressed}, unpacked={unpacked}; projected remaining={estimated}; free={free}')
        if free < estimated * 1.5 + 10 * 1024**3:
            raise RuntimeError('Insufficient scratch space for conservative projected footprint and safety margin')
        return
    all_ids = ctx['roles']['train'] + ctx['roles']['val']
    checked_split(ctx['split'], ctx['roles']['train'], ctx['roles']['val'],
                  [p.stem for p in out.glob('*.npz')])
    atomic_json(pre / 'splits_final.json', ctx['split'])
    atomic_json(ctx['persistent'] / 'expected_roles.json', {'train': ctx['roles']['train'], 'val': ctx['roles']['val']})
    atomic_json(ctx['persistent'] / 'split_verification.json', {'split_sha256': sha256(ctx['project'] / 'data/splits.csv'),
                'train_count': 140, 'val_count': 30, 'fold_file_sha256': sha256(pre / 'splits_final.json')})
    # Upstream actual validation expects native binary references here.
    gt = pre / 'gt_segmentations'; gt.mkdir(exist_ok=True)
    for cid in ctx['roles']['val']: link_exact(ctx['existing'] / 'labelsTr' / (cid + '.nii.gz'), gt / (cid + '.nii.gz'))
