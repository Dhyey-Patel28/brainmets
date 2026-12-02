"""Read-only data location, geometry and original patient split validation."""

from __future__ import annotations

import csv
import json
import os
from collections import Counter
from pathlib import Path

import numpy as np

PROJECT_DIR = Path(__file__).resolve().parent.parent
LOCAL_CONFIG = PROJECT_DIR / 'config.local.json'
HUB_DATASET = Path('/home/jovyan/shared/datasets/PKG - Pretreat-MetsToBrain-Masks')


def locate_dataset(override=None):
    """Use an explicit root, environment, local configuration, or the Hub mount."""
    root = override or os.environ.get('BRAIN_METS_DATA_ROOT')
    if root is None and LOCAL_CONFIG.is_file():
        try:
            root = json.loads(LOCAL_CONFIG.read_text(encoding='utf-8'))['dataset_root']
        except (OSError, ValueError, KeyError) as exc:
            raise ValueError(f'Invalid local dataset configuration: {LOCAL_CONFIG}') from exc
    root = Path(root).expanduser() if root else HUB_DATASET
    if not root.is_dir():
        raise FileNotFoundError(
            f'Dataset directory not found: {root}. Set BRAIN_METS_DATA_ROOT or provide an override.'
        )
    return root.resolve()


def canonical_volume(path):
    """Load one NIfTI in canonical orientation, without resampling."""
    import nibabel as nib

    return nib.as_closest_canonical(nib.load(str(path)))


def load_aligned(paths):
    """Load canonical 3D NIfTIs and reject geometry mismatches, without resampling."""
    images = [canonical_volume(path) for path in paths]
    if not images:
        raise ValueError('At least one image is required')
    reference = images[0]
    for image in images:
        if image.ndim != 3 or image.shape != reference.shape:
            raise ValueError(f'Image shape mismatch: {image.shape} vs {reference.shape}')
        if not np.allclose(image.affine, reference.affine, atol=1e-3, rtol=1e-4):
            raise ValueError('Image world coordinate mismatch')
    return images


def read_pair(root, row):
    """Read a FLAIR/mask pair with the original label checks and return arrays."""
    image, segmentation = load_aligned(
        [Path(root) / row['flair_path'], Path(root) / row['mask_path']]
    )
    x = np.asarray(image.dataobj, dtype=np.float32)
    raw = np.asarray(segmentation.dataobj)
    if not np.isfinite(raw).all() or not np.allclose(raw, np.rint(raw), atol=1e-3):
        raise ValueError('Noninteger or invalid segmentation mask labels')
    raw = np.rint(raw).astype(np.int16)
    ids = np.unique(raw)
    if not np.isin(ids, [0, 1, 2, 3]).all():
        raise ValueError(f'Unexpected labels: {ids.tolist()}')
    return x, raw, raw != 0


def load_split(path, manifest_ids=None, expected_counts=None):
    """Read and validate an existing split; never create or change it.

    Counts cannot establish identity with the original split: provenance must be
    verified separately. Supply expected_counts for the historical 140/30/30 split.
    """
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(
            f'Missing original patient split: {path}. Obtain the verified original; do not regenerate it.'
        )
    with path.open(newline='', encoding='utf-8-sig') as f:
        reader = csv.DictReader(f)
        if not {'patient_id', 'split'} <= set(reader.fieldnames or []):
            raise ValueError('Split requires patient_id and split columns')
        rows = list(reader)
    ids = [r['patient_id'].strip() for r in rows]
    labels = [r['split'].strip() for r in rows]
    if not ids or any(not i for i in ids) or len(ids) != len(set(ids)):
        raise ValueError('Split has empty or duplicate patient IDs')
    if not set(labels) <= {'train', 'val', 'test'}:
        raise ValueError('Unexpected split label')
    counts = Counter(labels)
    if expected_counts is not None and counts != Counter(expected_counts):
        raise ValueError(f'Unexpected split counts: {dict(counts)}')
    if manifest_ids is not None:
        manifest_ids = list(manifest_ids)
        if len(manifest_ids) != len(set(manifest_ids)) or set(ids) != set(manifest_ids):
            raise ValueError('Manifest and split patient IDs do not match uniquely')
    return rows
