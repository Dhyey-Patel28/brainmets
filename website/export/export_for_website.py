"""Export cases from JupyterHub for the BrainMets Explorer website.

Run it first on ONE case and read the acceptance checks at the end. Implements docs/EXPORT_SPEC.md exactly.
The MRI is written as float32; `npm run optimize:data` then stores it losslessly as int16 (see docs/DEPLOYMENT.md).

Usage (notebook cell):
    %run export_for_website.py            # defines functions only
    out = export_cases(CASES, OUT_DIR='website_export')

Rules (see docs/EXPORT_SPEC.md):
  * read-only on the dataset, splits, checkpoints and saved predictions; writes only below OUT_DIR
  * never runs a model; predictions must already exist as arrays on the native canonical grid
  * every file of a case shares one shape/affine (brainmets.data.load_aligned enforces it)
  * predictions are binary 0/1 uint8; recomputed Dice must match the saved metric within 1e-9
  * anonymous demo IDs; the mapping to patient IDs is written OUTSIDE OUT_DIR
"""
from __future__ import annotations

import datetime as _dt
import json
import re
from pathlib import Path

import nibabel as nib
import numpy as np

from brainmets.data import load_aligned  # canonical RAS+, shape + affine checked, no resampling

MODALITY_SUFFIX = {'t1n': 't1n', 't1c': 't1c', 't2w': 't2w', 't2f': 't2f'}
MODALITY_LABEL = {'t1n': 'T1 native', 't1c': 'T1 post-contrast', 't2w': 'T2-weighted', 't2f': 'T2-FLAIR'}
ORIGINAL_ID = re.compile(r'BraTS|MET-\d{3,}|\d{5}-\d{3}', re.I)
TARGETS = {'whole', 'core', 'enhancing', 'edema'}
GRIDS = {'native', 'resized-160', 'resized-240'}


def modality_path(root, row, key):
    """data/manifest.csv only lists FLAIR (t2f) and the mask; other modalities follow the dataset naming.
    VERIFY this against the notebook's own path logic before trusting it."""
    flair = Path(root) / row['flair_path']
    path = Path(str(flair).replace('-t2f.nii.gz', f'-{MODALITY_SUFFIX[key]}.nii.gz'))
    return path


def whole_dice(pred, truth):
    p, g = pred.astype(bool), truth.astype(bool)
    tp = int((p & g).sum()); fp = int((p & ~g).sum()); fn = int((~p & g).sum())
    d = 2 * tp + fp + fn
    return 1.0 if d == 0 else 2 * tp / d, (tp, fp, fn)


def _write(img_array, affine, path, dtype):
    out = nib.Nifti1Image(np.asarray(img_array).astype(dtype), affine)
    out.set_sform(affine, code=1)
    out.set_qform(affine, code=1)
    out.header['descrip'] = b'BrainMets Explorer export'  # clears any identifier in the source header
    out.header['db_name'] = b''
    path.parent.mkdir(parents=True, exist_ok=True)
    nib.save(out, str(path))


def export_case(root, row, demo_id, partition, description, predictions, out_dir, modalities=('t1n', 't1c', 't2w', 't2f')):
    """
    predictions: list of dicts, one per model:
        id, name, notebook, target ('whole'...), scoreGrid, metricDefinition, threshold, recipe (optional),
        array  : np.ndarray binary 0/1 on the NATIVE canonical grid of this patient, or None (=> unavailable)
        saved  : optional dict(dice=float, iou=float, source='path/to/csv')  -- the notebook's own row for this case
    Returns the manifest entry (a dict).
    """
    if ORIGINAL_ID.search(demo_id):
        raise ValueError(f'demo_id {demo_id!r} looks like an original patient identifier')
    out_dir = Path(out_dir)
    case_dir = out_dir / 'cases' / demo_id

    paths = [modality_path(root, row, k) for k in modalities] + [Path(root) / row['mask_path']]
    for p in paths:
        if not p.is_file():
            raise FileNotFoundError(f'{p} (omit that modality rather than substituting another)')
    images = load_aligned(paths)  # raises on shape/affine mismatch; canonical orientation
    *mod_imgs, ann_img = images
    affine = ann_img.affine
    shape = tuple(int(n) for n in ann_img.shape)

    entry = {
        'id': demo_id, 'partition': partition, 'origin': 'research', 'description': description,
        'modalities': [], 'models': [], 'shape': list(shape), 'affine': [float(x) for x in np.asarray(affine).ravel()],
    }
    for key, img in zip(modalities, mod_imgs):
        rel = f'cases/{demo_id}/{key}.nii.gz'
        _write(np.asarray(img.dataobj, dtype=np.float32), affine, out_dir / rel, np.float32)
        entry['modalities'].append({'key': key, 'label': MODALITY_LABEL[key], 'path': rel})

    raw = np.asarray(ann_img.dataobj)
    if not np.isfinite(raw).all() or not np.allclose(raw, np.rint(raw), atol=1e-3):
        raise ValueError('Non-integer annotation labels')
    labels = np.rint(raw).astype(np.uint8)
    if not set(np.unique(labels).tolist()) <= {0, 1, 2, 3}:
        raise ValueError(f'Unexpected labels {np.unique(labels).tolist()}')
    rel = f'cases/{demo_id}/annotation.nii.gz'
    _write(labels, affine, out_dir / rel, np.uint8)
    entry['annotation'] = {'path': rel, 'labelMap': {'1': 'necrotic / non-enhancing core', '2': 'peritumoral edema', '3': 'enhancing tumour'}, 'wholeTumor': 'nonzero'}

    target_labels = {'whole': None, 'core': (1, 3), 'enhancing': (3,), 'edema': (2,)}
    for m in predictions:
        if m['target'] not in TARGETS or m['scoreGrid'] not in GRIDS:
            raise ValueError(f"bad target/scoreGrid for {m['id']}")
        me = {k: m[k] for k in ('id', 'name', 'notebook', 'target', 'scoreGrid', 'metricDefinition') }
        for opt in ('threshold', 'recipe', 'note'):
            if m.get(opt) is not None:
                me[opt] = m[opt]
        arr = m.get('array')
        if arr is not None:
            arr = np.asarray(arr)
            if arr.shape != shape:
                raise ValueError(f"{m['id']}: prediction shape {arr.shape} != native grid {shape}. Map to the native grid exactly as the notebook did for its native-grid score.")
            if not set(np.unique(arr).tolist()) <= {0, 1, False, True}:
                raise ValueError(f"{m['id']}: prediction must be binary; threshold before export")
            pred = arr.astype(np.uint8)
            truth = np.isin(labels, target_labels[m['target']]) if target_labels[m['target']] else labels != 0
            dice, counts = whole_dice(pred, truth)
            saved = m.get('saved')
            if saved is not None:
                if abs(dice - float(saved['dice'])) > 1e-9:
                    print(f"  !! {demo_id}/{m['id']}: recomputed Dice {dice:.12f} != saved {saved['dice']:.12f}; model omitted (shown as unavailable)")
                    pred = None
                else:
                    me['savedMetric'] = {k: float(v) if k != 'source' else v for k, v in saved.items()}
            if pred is not None:
                rel = f"cases/{demo_id}/pred_{m['id']}.nii.gz"
                _write(pred, affine, out_dir / rel, np.uint8)
                me['path'] = rel
                print(f"  {demo_id}/{m['id']}: Dice {dice:.6f} TP/FP/FN {counts}")
        entry['models'].append(me)
    return entry


def validate_manifest_dict(manifest):
    """Same structural rules as website/src/lib/manifest.ts (subset sufficient for pre-flight)."""
    errs = []
    if manifest.get('schemaVersion') != 1:
        errs.append('schemaVersion must be 1')
    ids = set()
    for c in manifest.get('cases', []):
        if c['id'] in ids:
            errs.append(f"duplicate id {c['id']}")
        ids.add(c['id'])
        if ORIGINAL_ID.search(c['id']):
            errs.append(f"id {c['id']} looks like an original identifier")
        if c['origin'] != 'research' or c['partition'] not in {'train', 'val', 'test'}:
            errs.append(f"{c['id']}: research cases need partition train|val|test")
        paths = [m['path'] for m in c['modalities']] + [c['annotation']['path']] + [m['path'] for m in c['models'] if 'path' in m]
        for p in paths:
            if re.match(r'^([a-z]+:|/|\\)', p, re.I) or '..' in re.split(r'[\\/]', p) or not re.search(r'\.nii(\.gz)?$', p, re.I):
                errs.append(f"{c['id']}: unsafe path {p}")
            if ORIGINAL_ID.search(p):
                errs.append(f"{c['id']}: original identifier in file name {p}")
    return errs


def verify_export(root, out_dir, manifest):
    """Reload everything with load_aligned and re-check predictions and saved metrics."""
    out_dir = Path(out_dir)
    for c in manifest['cases']:
        files = [out_dir / m['path'] for m in c['modalities']] + [out_dir / c['annotation']['path']] + [out_dir / m['path'] for m in c['models'] if 'path' in m]
        imgs = load_aligned(files)  # shape + affine
        ann = np.rint(np.asarray(imgs[len(c['modalities'])].dataobj)).astype(np.uint8)
        for m, f in zip([m for m in c['models'] if 'path' in m], files[len(c['modalities']) + 1:]):
            arr = np.asarray(nib.load(str(f)).dataobj)
            assert set(np.unique(arr).tolist()) <= {0, 1}, f'{f}: not binary'
            tl = {'whole': None, 'core': (1, 3), 'enhancing': (3,), 'edema': (2,)}[m['target']]
            truth = np.isin(ann, tl) if tl else ann != 0
            dice, _ = whole_dice(arr, truth)
            if 'savedMetric' in m:
                assert abs(dice - m['savedMetric']['dice']) <= 1e-9, f"{c['id']}/{m['id']}: {dice} vs saved {m['savedMetric']['dice']}"
    print('verify_export: all files reload, aligned, binary, and recomputed Dice matches saved metrics')


def export_cases(CASES, OUT_DIR='website_export', ROOT=None, PRIVATE_MAP='PRIVATE_id_map_do_not_share.json', VERIFY=True):
    """
    CASES: list of dict(row=<manifest.csv row dict>, demo_id='DEMO-01', partition='test'|'val'|'train',
                        description='why this case', predictions=[...see export_case...])
    """
    from brainmets.data import locate_dataset
    root = ROOT or locate_dataset()
    out_dir = Path(OUT_DIR)
    entries, id_map = [], {}
    for c in CASES:
        print(f"exporting {c['demo_id']}")
        entries.append(export_case(root, c['row'], c['demo_id'], c['partition'], c['description'], c['predictions'], out_dir))
        id_map[c['demo_id']] = c['row']['patient_id']
    manifest = {'schemaVersion': 1, 'generatedUtc': _dt.datetime.now(_dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'cases': entries}
    errs = validate_manifest_dict(manifest)
    if errs:
        raise ValueError('manifest problems:\n  ' + '\n  '.join(errs))
    (out_dir / 'manifest.json').write_text(json.dumps(manifest, indent=2))
    Path(PRIVATE_MAP).write_text(json.dumps(id_map, indent=2))  # OUTSIDE out_dir, never copy to the website
    if VERIFY:
        verify_export(root, out_dir, manifest)
    print(f'wrote {out_dir}/manifest.json with {len(entries)} case(s). Copy {out_dir}/ to website/public/data/real/ (local only).')
    return manifest
