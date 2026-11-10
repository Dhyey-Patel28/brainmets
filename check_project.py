"""Read-only verification of the project paths and fixed patient split.

Run from repository root: python check_project.py
"""
from __future__ import annotations
import csv
from collections import Counter
from pathlib import Path
from dataset_setup import PROJECT_DIR, locate_dataset
from brainmets.data import load_split


def read_csv(path: Path):
    with path.open(newline='', encoding='utf-8') as f:
        return list(csv.DictReader(f))


def main():
    print('Project:', PROJECT_DIR)
    print('Data files are read-only; this script changes nothing.')
    try:
        root = locate_dataset()
        print('Shared dataset:', root)
    except FileNotFoundError as exc:
        root = None
        print('DATASET NOT FOUND:', exc)
    data = PROJECT_DIR / 'data'
    manifest, splits = data / 'manifest.csv', data / 'splits.csv'
    if not (manifest.is_file() and splits.is_file()):
        print('MISSING manifest or splits. Ask the team for the exact original files.')
        raise SystemExit(1)
    rows = read_csv(manifest)
    partition = load_split(splits, [r['patient_id'] for r in rows], {'train': 140, 'val': 30, 'test': 30})
    mids = [r['patient_id'] for r in rows]
    sids = [r['patient_id'] for r in partition]
    assert len(set(mids)) == len(mids), 'Duplicate manifest patient IDs'
    assert len(set(sids)) == len(sids), 'Duplicate split patient IDs'
    assert set(mids) == set(sids), 'Manifest and splits cover different patients'
    counts = Counter(r['split'] for r in partition)
    assert set(counts) <= {'train', 'val', 'test'}, 'Unexpected partition labels'
    print('Patients:',len(mids),'split:',dict(counts))
    if len(mids)==200:
        assert dict(counts)=={'train':140,'val':30,'test':30}, 'Unexpected 200-patient split sizes'
    if root is not None:
        for r in rows:
            for k in ('flair_path','mask_path'):
                if not (root / r[k]).is_file():
                    raise FileNotFoundError(f'Missing {k} for {r["patient_id"]}: {root/r[k]}')
        print('All manifest FLAIR/mask paths exist.')
    print('OK — ready for notebooks. Do not use test patients for model selection.')


if __name__ == '__main__':
    main()
