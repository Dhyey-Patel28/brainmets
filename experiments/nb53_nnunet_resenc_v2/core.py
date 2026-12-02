"""Read-only input verification and isolated nnU-Net experiment primitives."""
from __future__ import annotations
import csv
import hashlib
import json
import os
import shutil
from pathlib import Path

import numpy as np
from scipy import ndimage

SPLIT_SHA256 = '8b1fe8c2da5d0eee7537d5f158c7e8cc86a696a2df1d2348914f6f859d953b08'
MANIFEST_SHA256 = 'ec73213d0a3279d2b6b542b2895cfb2e223fc626db13d5f07010b8f9610040bd'
DATASET_NAME = 'Dataset502_BrainMetsResEnc'
PLANS_NAME = 'nnUNetResEncUNetMPlans'
MILESTONES = (5, 10, 15, 25, 100, 250, 500, 750, 1000)


def sha256(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.tmp')
    temp.write_text(json.dumps(data, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    os.replace(temp, path)


def load_assignments(project):
    project = Path(project)
    split, manifest = project / 'data/splits.csv', project / 'data/manifest.csv'
    if sha256(split) != SPLIT_SHA256 or sha256(manifest) != MANIFEST_SHA256:
        raise ValueError('Original split or manifest hash differs from locked research metadata')
    with split.open(newline='', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    with manifest.open(newline='', encoding='utf-8') as f:
        manifest_rows = list(csv.DictReader(f))
    mapping = {r['patient_id']: r for r in manifest_rows}
    roles = {r: sorted(x['patient_id'] for x in rows if x['split'] == r) for r in ('train', 'val', 'test')}
    if (len(mapping) != 200 or len(manifest_rows) != 200 or len(rows) != 200 or
        len({r['patient_id'] for r in rows}) != 200 or set(mapping) != {r['patient_id'] for r in rows} or
        [len(roles[k]) for k in ('train', 'val', 'test')] != [140, 30, 30]):
        raise ValueError('Unexpected patient assignments')
    return roles, mapping


def checked_split(split, expected_train, expected_val, available=None):
    if not isinstance(split, list) or len(split) != 1 or set(split[0]) != {'train', 'val'}:
        raise ValueError('A single explicit fold is required')
    a, b = split[0]['train'], split[0]['val']
    if (len(set(a)) != len(a) or len(set(b)) != len(b) or set(a) & set(b) or
            set(a) != set(expected_train) or set(b) != set(expected_val)):
        raise ValueError('Training/validation split differs from locked assignments')
    if available is not None and set(available) != set(a) | set(b):
        raise ValueError('Preprocessed cases differ from the train/validation allowlist')
    return sorted(a), sorted(b)


def native_metrics(pred, truth):
    p, t = np.asarray(pred, bool), np.asarray(truth, bool)
    if p.shape != t.shape or p.ndim != 3: raise ValueError('Native 3D shapes differ')
    tp = int((p & t).sum()); fp = int((p & ~t).sum()); fn = int((~p & t).sum())
    labels, n = ndimage.label(t, structure=np.ones((3, 3, 3), dtype=np.uint8))
    sizes = np.bincount(labels.ravel(), minlength=n + 1)[1:]
    hits = np.bincount(labels[p], minlength=n + 1)[1:]
    covered = hits >= 0.05 * sizes
    small = sizes < 100
    pred_labels, n_pred = ndimage.label(p, structure=np.ones((3, 3, 3), dtype=np.uint8))
    false_components = n_pred - np.count_nonzero(np.unique(pred_labels[t]))
    return {'dice': 1.0 if 2 * tp + fp + fn == 0 else 2 * tp / (2 * tp + fp + fn),
            'iou': 1.0 if tp + fp + fn == 0 else tp / (tp + fp + fn),
            'fp_voxels': fp, 'fp_components': int(false_components),
            'regions': int(n), 'regions_covered': int(covered.sum()),
            'small_regions': int(small.sum()), 'small_covered': int((small & covered).sum())}


def paired_differences(reference, candidate, n_boot=2000):
    left = {x['patient_id']: x for x in reference}
    right = {x['patient_id']: x for x in candidate}
    if len(left) != len(reference) or len(right) != len(candidate) or not left or set(left) != set(right):
        raise ValueError('Patient IDs must match uniquely')
    rows = []
    for cid in sorted(left):
        a, b = left[cid], right[cid]
        if a['small_regions'] != b['small_regions']: raise ValueError('Reference small-region counts differ')
        row = {'patient_id': cid, 'small_regions': a['small_regions']}
        for key in ('dice', 'iou', 'fp_voxels', 'fp_components', 'small_covered'):
            row[key] = b[key] - a[key]
        row['zero_dice'] = int(b['dice'] == 0) - int(a['dice'] == 0)
        rows.append(row)
    idx = np.random.default_rng(53042).integers(0, len(rows), size=(n_boot, len(rows)))
    intervals = {}
    for key in ('dice', 'iou', 'fp_voxels', 'fp_components', 'zero_dice'):
        x = np.array([r[key] for r in rows], dtype=float)
        intervals[key] = {'mean_difference': float(x.mean()),
                          'percentile_95': np.quantile(x[idx].mean(axis=1), [0.025, 0.975]).tolist()}
    numerator = np.array([r['small_covered'] for r in rows], dtype=float)
    denominator = np.array([r['small_regions'] for r in rows], dtype=float)
    den = denominator[idx].sum(axis=1)
    ratio = numerator[idx].sum(axis=1)[den > 0] / den[den > 0]
    intervals['small_coverage'] = {'difference': float(numerator.sum() / denominator.sum()) if denominator.sum() else None,
                                   'percentile_95': np.quantile(ratio, [.025, .975]).tolist() if len(ratio) else None,
                                   'valid_bootstraps': int(len(ratio))}
    return {'patients': rows, 'intervals': intervals, 'bootstrap_samples': n_boot}


def resource_report(scratch, persistent):
    report = {'cpu_affinity': len(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else None}
    for version in ('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'):
        p = Path(version)
        if p.is_file():
            raw = p.read_text().strip()
            report['cgroup_memory_limit_bytes'] = None if raw == 'max' else int(raw)
            break
    for name in ('/sys/fs/cgroup/memory.current', '/sys/fs/cgroup/memory/memory.usage_in_bytes'):
        if Path(name).is_file():
            report['cgroup_memory_current_bytes'] = int(Path(name).read_text().strip())
            break
    if Path('/sys/fs/cgroup/cpu.max').is_file():
        quota, period = Path('/sys/fs/cgroup/cpu.max').read_text().split()[:2]
        report['cgroup_cpu_quota_cores'] = None if quota == 'max' else int(quota) / int(period)
    for key, root in [('scratch', Path(scratch)), ('persistent', Path(persistent))]:
        while not root.exists(): root = root.parent
        report[key + '_free_bytes'] = shutil.disk_usage(root).free
    return report


def verify_input_case(cid, prepared, dataset, manifest_row):
    """Read only a specifically allowlisted train or validation case."""
    import nibabel as nib
    prepared, dataset = Path(prepared), Path(dataset)
    flair = dataset / manifest_row['flair_path']
    suffix = '-t2f.nii.gz'
    if not flair.name.endswith(suffix): raise ValueError('Unexpected modality naming')
    images = [prepared / 'imagesTr' / f'{cid}_{i:04}.nii.gz' for i in range(4)]
    for i, modality in enumerate(('t2f', 't1c', 't2w', 't1n')):
        expected = flair.with_name(flair.name[:-len(suffix)] + '-' + modality + '.nii.gz')
        if not images[i].is_file() or images[i].resolve() != expected.resolve(strict=True):
            raise ValueError('Prepared channel target differs from manifest-derived modality')
    labels = prepared / 'labelsTr' / f'{cid}.nii.gz'
    original = dataset / manifest_row['mask_path']
    imgs = [nib.as_closest_canonical(nib.load(str(p))) for p in images]
    mask = nib.as_closest_canonical(nib.load(str(labels)))
    reference_mask = nib.as_closest_canonical(nib.load(str(original)))
    reference = imgs[0]
    for im in imgs[1:] + [mask, reference_mask]:
        if im.shape != reference.shape or not np.allclose(im.affine, reference.affine, atol=1e-3, rtol=1e-4):
            raise ValueError('Modality or segmentation geometry mismatch')
    binary = np.asarray(mask.dataobj)
    original_data = np.asarray(reference_mask.dataobj)
    if not np.isin(binary, [0, 1]).all() or not np.array_equal(binary != 0, original_data != 0):
        raise ValueError('Prepared binary mask differs from original whole-tumor annotation')
    return images, labels
