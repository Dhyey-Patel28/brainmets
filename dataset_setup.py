"""Read-only dataset discovery and preparation for TCIA brain metastasis NIfTI scans.

The shared MRI files are never changed, copied, or moved. Outputs are stored in
Project/data/. Import functions in 01_dataset_exploration.ipynb, or run starter.py.
"""
from __future__ import annotations
import argparse
import csv
import json
import os
from collections import Counter, defaultdict
from pathlib import Path

PACKAGE = "PKG - Pretreat-MetsToBrain-Masks"
INNER = "Pretreat-MetsToBrain-Masks"
PROJECT_DIR = Path(__file__).resolve().parent
LOCAL_CONFIG = PROJECT_DIR / "config.local.json"


def _candidate_bases():
    """Check a few conventional JupyterHub mounts, not the whole shared drive."""
    candidates = []
    for directory in [Path.cwd(), PROJECT_DIR, Path.home()]:
        candidates.extend([directory, *directory.parents])
    candidates.extend([
        Path('/shared/datasets'), Path('/home/shared/datasets'),
        Path('/home/jovyan/shared/datasets'), Path('/mnt/shared/datasets'),
        Path('/home/jovyan'),
    ])
    seen = set()
    for root in candidates:
        root = root.expanduser()
        for option in (
            root / 'shared' / 'datasets' / PACKAGE,
            root / 'datasets' / PACKAGE,
            root / PACKAGE,
            root / 'shared' / 'datasets' / INNER,
            root / 'datasets' / INNER,
            root / INNER,
        ):
            if str(option) not in seen:
                seen.add(str(option))
                yield option


def locate_dataset(override=None):
    from brainmets.data import locate_dataset as locate
    return locate(override)


def show_tree(root, depth=2, max_items=8):
    """Print a bounded tree without enumerating thousands of children."""
    root = Path(root)
    print(root.resolve())
    def walk(folder, level):
        if level >= depth:
            return
        try:
            entries = sorted(folder.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
        except PermissionError:
            print('  ' * (level + 1) + '[permission denied]')
            return
        for p in entries[:max_items]:
            print('  ' * (level + 1) + ('📁 ' if p.is_dir() else '📄 ') + p.name)
            if p.is_dir():
                walk(p, level + 1)
        if len(entries) > max_items:
            print('  ' * (level + 1) + f'... {len(entries)-max_items} more items')
    walk(root, 0)


def nifti_files(root):
    root = Path(root)
    return sorted(p for p in root.rglob('*')
                  if p.is_file() and p.name.lower().endswith(('.nii', '.nii.gz')))


def scan_cases(root):
    """Pair FLAIR (-t2f) and segmentation (-seg) by exact BraTS-MET case ID.

    Returns (complete_rows, diagnostics). Manifest paths are relative to root,
    matching the main brain-mets-cv-starter v2 training scripts.
    """
    root = Path(root).expanduser().resolve()
    files = nifti_files(root)
    grouped = defaultdict(lambda: defaultdict(list))
    unmatched = []
    for path in files:
        stem = path.name.lower()
        if stem.endswith('.nii.gz'):
            stem = path.name[:-7]
        elif stem.endswith('.nii'):
            stem = path.name[:-4]
        else:
            continue
        if '-' not in stem:
            unmatched.append(path)
            continue
        case_id, sequence = stem.rsplit('-', 1)
        if sequence not in ('t2f', 'seg'):
            if sequence not in ('t1n', 't1c', 't2w'):
                unmatched.append(path)
            continue
        # case ID matching is case-sensitive; a case ID can appear in one folder only
        grouped[case_id][sequence].append(path)

    records, issues = [], []
    for case_id, modalities in sorted(grouped.items()):
        flair = modalities.get('t2f', [])
        mask = modalities.get('seg', [])
        if len(flair) != 1 or len(mask) != 1:
            issues.append(f'{case_id}: FLAIR files={len(flair)}, mask files={len(mask)}')
            continue
        if flair[0].parent != mask[0].parent:
            issues.append(f'{case_id}: FLAIR/mask stored in different case directories')
            continue
        records.append({
            'patient_id': case_id,
            'flair_path': flair[0].relative_to(root).as_posix(),
            'mask_path': mask[0].relative_to(root).as_posix(),
        })
    info = {
        'nifti_count': len(files),
        'complete_patients': len(records),
        'incomplete_or_duplicate': issues,
        'other_nifti_count': len(unmatched),
        'example_filenames': [p.name for p in files[:12]],
    }
    return records, info


def write_manifest(records, path=None):
    if not records:
        raise ValueError('No image/mask pairs found. Inspect the dataset tree and NIfTI filenames first.')
    path = Path(path or (PROJECT_DIR / 'data' / 'manifest.csv'))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', encoding='utf-8', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=('patient_id', 'flair_path', 'mask_path'))
        writer.writeheader()
        writer.writerows(records)
    return path


def write_splits(records, path=None, seed=42):
    raise RuntimeError('Split generation is disabled. Obtain and preserve the original verified splits.csv.')


def save_root(root):
    LOCAL_CONFIG.write_text(json.dumps({'dataset_root': str(Path(root).resolve())}, indent=2) + '\n',
                            encoding='utf-8')


def read_pair(root, row):
    from brainmets.data import read_pair as read
    return read(root, row)


def main():
    parser = argparse.ArgumentParser(description='Inspect TCIA NIfTI files and create a patient manifest')
    parser.add_argument('--root', help='Dataset location; auto-detected when omitted')
    parser.add_argument('--no-split', action='store_true')
    args = parser.parse_args()
    from brainmets.data import load_split
    split_path = PROJECT_DIR / 'data' / 'splits.csv'
    load_split(split_path, expected_counts={'train': 140, 'val': 30, 'test': 30})
    root = locate_dataset(args.root)
    print('Dataset located at:', root)
    show_tree(root)
    records, info = scan_cases(root)
    print('\nInventory:', json.dumps(info, indent=2))
    if not records:
        raise SystemExit('No matched cases. Check whether the inner archive is extracted.')
    if info['incomplete_or_duplicate']:
        print('WARNING: incomplete cases found; inspect before publishing results.')
    load_split(split_path, [row['patient_id'] for row in records], {'train': 140, 'val': 30, 'test': 30})
    manifest = write_manifest(records)
    save_root(root)
    print('\nSaved:', manifest)
    print('Original split validated and left unchanged:', split_path)
    print('Raw data was not modified.')


if __name__ == '__main__':
    main()
