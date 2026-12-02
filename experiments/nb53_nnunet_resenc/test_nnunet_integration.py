"""Version-specific synthetic integration gate; run in an isolated subprocess."""
import hashlib
import json
import os
import subprocess
from pathlib import Path

import numpy as np
import pytest


@pytest.mark.skipif(os.environ.get('NB53_RUN_INTEGRATION') != '1', reason='Requires pinned nnU-Net environment')
def test_train_only_planning_frozen_validation_and_export(tmp_path):
    import importlib.metadata
    import nibabel as nib
    import torch
    assert importlib.metadata.version('nnunetv2') == '2.4.1'
    raw = tmp_path / 'raw'; pre = tmp_path / 'pre'; result = tmp_path / 'results'
    dataset = raw / 'Dataset599_SyntheticLeakageGate'
    (dataset / 'imagesTr').mkdir(parents=True); (dataset / 'labelsTr').mkdir()
    val = tmp_path / 'validation'; val.mkdir()
    env = {**os.environ, 'nnUNet_raw': str(raw), 'nnUNet_preprocessed': str(pre),
           'nnUNet_results': str(result), 'OMP_NUM_THREADS': '1', 'nnUNet_n_proc_DA': '1'}
    os.environ.update({key: env[key] for key in ('nnUNet_raw', 'nnUNet_preprocessed', 'nnUNet_results')})
    meta = {'channel_names': {'0': 'FLAIR', '1': 'T1c', '2': 'T2w', '3': 'T1n'},
            'labels': {'background': 0, 'whole_tumor': 1}, 'numTraining': 2, 'file_ending': '.nii.gz'}
    (dataset / 'dataset.json').write_text(json.dumps(meta))
    def create_case(folder, cid, multiplier):
        rng = np.random.default_rng(7)
        mask = np.zeros((32, 32, 32), dtype=np.uint8); mask[13:19, 13:19, 13:19] = 1
        for channel in range(4):
            volume = np.zeros(mask.shape, np.float32)
            volume[3:29, 3:29, 3:29] = rng.normal(10, 2, (26, 26, 26)) * multiplier + channel
            nib.save(nib.Nifti1Image(volume, np.eye(4)), folder / f'{cid}_{channel:04}.nii.gz')
        return mask
    for cid in ('train_a', 'train_b'):
        mask = create_case(dataset / 'imagesTr', cid, 1)
        nib.save(nib.Nifti1Image(mask, np.eye(4)), dataset / 'labelsTr' / f'{cid}.nii.gz')
    mask = create_case(val, 'val', 1)
    nib.save(nib.Nifti1Image(mask, np.eye(4)), val / 'val.nii.gz')
    subprocess.run(['nnUNetv2_extract_fingerprint', '-d', '599', '-np', '1'], env=env, check=True)
    subprocess.run(['nnUNetv2_plan_experiment', '-d', '599', '-pl', 'nnUNetPlannerResEncM'], env=env, check=True)
    d = pre / dataset.name
    names = ['dataset_fingerprint.json', 'nnUNetResEncUNetMPlans.json']
    digest = lambda: [hashlib.sha256((d / n).read_bytes()).hexdigest() for n in names]
    frozen = digest()
    from nnunetv2.preprocessing.preprocessors.default_preprocessor import DefaultPreprocessor
    from nnunetv2.utilities.plans_handling.plans_handler import PlansManager
    from nnunetv2.inference.export_prediction import export_prediction_from_logits
    plans = PlansManager(json.loads((d / names[1]).read_text()))
    config = plans.get_configuration('3d_fullres')
    pp = DefaultPreprocessor(verbose=False)
    images = [str(val / f'val_{i:04}.nii.gz') for i in range(4)]
    _, seg, props = pp.run_case(images, str(val / 'val.nii.gz'), plans, config, meta)
    # Deliberately change validation intensities and preprocess again; no fingerprint/planning call occurs.
    create_case(val, 'val', 100)
    _, seg2, props2 = pp.run_case(images, str(val / 'val.nii.gz'), plans, config, meta)
    assert digest() == frozen
    assert seg.shape == seg2.shape and 'class_locations' in props2
    logits = torch.zeros((2, *seg2.shape[1:]), dtype=torch.float32)
    logits[1] = torch.from_numpy((seg2[0] > 0).astype(np.float32) * 20 - 10)
    export_prediction_from_logits(logits, props2, config, plans, meta, str(val / 'exported'), False)
    output = nib.load(str(val / 'exported.nii.gz')); reference = nib.load(str(val / 'val.nii.gz'))
    assert output.shape == reference.shape and np.allclose(output.affine, reference.affine)
