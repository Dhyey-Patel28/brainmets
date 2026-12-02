import json
import numpy as np
import pytest

from core import checked_split, native_metrics, paired_differences, verify_input_case
from schedule import EpochPolynomial
from deadline import expired, remaining_seconds


def test_split_rejects_leakage_missing_or_wrong_fold():
    split = [{'train': ['a', 'b'], 'val': ['c']}]
    assert checked_split(split, ['b', 'a'], ['c'], ['c', 'a', 'b']) == (['a', 'b'], ['c'])
    with pytest.raises(ValueError): checked_split([{'train': ['a', 'c'], 'val': ['c']}], ['a', 'b'], ['c'])
    with pytest.raises(ValueError): checked_split([], ['a', 'b'], ['c'])
    with pytest.raises(ValueError): checked_split(split, ['a', 'b'], ['c'], ['a', 'b', 'c', 'test'])


def test_native_metrics_tiny_regions_and_false_positives():
    t = np.zeros((12, 12, 4), bool)
    t[1:3, 1:3, 1] = True; t[8:10, 8:10, 2] = True
    p = np.zeros_like(t); p[1, 1, 1] = True; p[5, 5, 0] = True
    x = native_metrics(p, t)
    assert x['dice'] == pytest.approx(0.2) and x['iou'] == pytest.approx(1 / 9)
    assert x['small_regions'] == 2 and x['small_covered'] == 1
    assert x['fp_voxels'] == x['fp_components'] == 1
    assert native_metrics(np.zeros_like(t), np.zeros_like(t))['dice'] == 1


def test_paired_bootstrap_respects_patient_matching():
    a = [{'patient_id': 'a', 'dice': 0.2, 'iou': 0.1, 'fp_voxels': 5, 'fp_components': 1,
          'small_covered': 1, 'small_regions': 2},
         {'patient_id': 'b', 'dice': 0., 'iou': 0., 'fp_voxels': 1, 'fp_components': 1,
          'small_covered': 0, 'small_regions': 0}]
    b = [dict(a[1], dice=0.2, iou=0.1, fp_voxels=4), dict(a[0], dice=0.4, iou=0.2, small_covered=2)]
    result = paired_differences(a, b, n_boot=100)
    assert result['intervals']['dice']['mean_difference'] == pytest.approx(.2)
    assert result['intervals']['small_coverage']['difference'] == pytest.approx(.5)
    with pytest.raises(ValueError): paired_differences(a, b[:1])


def test_poly_schedule_preserves_full_horizon_across_resume():
    class Optimizer: param_groups = [{'lr': 0}]
    uninterrupted = Optimizer()
    scheduler = EpochPolynomial(uninterrupted, .01, 1000)
    for epoch in (0, 25, 100, 999):
        scheduler.step(epoch)
        assert uninterrupted.param_groups[0]['lr'] == pytest.approx(.01 * (1 - epoch / 1000) ** .9)
    resumed = Optimizer()
    EpochPolynomial(resumed, .01, 1000).step(250)
    assert resumed.param_groups[0]['lr'] == pytest.approx(.01 * (1 - .25) ** .9)


def test_timezone_aware_graceful_deadline():
    assert expired('2000-01-01T12:00:00-05:00')
    assert not expired('2100-01-01T12:00:00-05:00')
    assert remaining_seconds('') is None
    with pytest.raises(ValueError): remaining_seconds('2026-11-30T14:30:00')


def test_real_nifti_geometry_and_binary_mask_validation(tmp_path, monkeypatch):
    import nibabel as nib
    import shutil
    from pathlib import Path
    dataset = tmp_path / 'dataset'; dataset.mkdir()
    prepared = tmp_path / 'prepared'; (prepared / 'imagesTr').mkdir(parents=True); (prepared / 'labelsTr').mkdir()
    cid = 'synthetic'; seg = np.zeros((8, 8, 4), np.uint8); seg[2:4, 2:4, 1] = 2
    link_targets = {}
    for i, mod in enumerate(('t2f', 't1c', 't2w', 't1n')):
        path = dataset / f'{cid}-{mod}.nii.gz'
        nib.save(nib.Nifti1Image(np.ones(seg.shape, np.float32), np.eye(4)), path)
        channel = prepared / 'imagesTr' / f'{cid}_{i:04}.nii.gz'
        shutil.copyfile(path, channel)
        link_targets[channel] = path
    original_resolve = Path.resolve
    def fake_resolve(self, strict=False):
        return original_resolve(link_targets.get(self, self), strict=strict)
    monkeypatch.setattr(Path, 'resolve', fake_resolve)
    nib.save(nib.Nifti1Image(seg, np.eye(4)), dataset / f'{cid}-seg.nii.gz')
    mask = prepared / 'labelsTr' / f'{cid}.nii.gz'
    nib.save(nib.Nifti1Image((seg > 0).astype(np.uint8), np.eye(4)), mask)
    row = {'flair_path': f'{cid}-t2f.nii.gz', 'mask_path': f'{cid}-seg.nii.gz'}
    assert len(verify_input_case(cid, prepared, dataset, row)[0]) == 4
    wrong_affine = np.eye(4); wrong_affine[0, 3] = 2
    nib.save(nib.Nifti1Image((seg > 0).astype(np.uint8), wrong_affine), mask)
    with pytest.raises(ValueError, match='geometry'): verify_input_case(cid, prepared, dataset, row)
    nib.save(nib.Nifti1Image(np.full(seg.shape, 2, dtype=np.uint8), np.eye(4)), mask)
    with pytest.raises(ValueError, match='binary'): verify_input_case(cid, prepared, dataset, row)


def test_milestone_checkpoint_keeps_epoch_and_optimizer(tmp_path, monkeypatch):
    import importlib.util
    import sys
    import types
    from pathlib import Path
    import torch

    class StubTrainer:
        def save_checkpoint(self, filename):
            torch.save({'current_epoch': self.current_epoch + 1,
                        'network_weights': {'x': torch.tensor([1])},
                        'optimizer_state': {'state': {'marker': 17}, 'param_groups': [{'lr': .1}]},
                        'grad_scaler_state': {'scale': 2}, 'logging': {}, 'init_args': {},
                        'trainer_name': 'BrainMetsTrainer', 'inference_allowed_mirroring_axes': None}, filename)
        def on_epoch_end(self):
            if (self.current_epoch + 1) % self.save_every == 0 and self.current_epoch != self.num_epochs - 1:
                self.save_checkpoint(str(Path(self.output_folder) / 'checkpoint_latest.pth'))
            self.current_epoch += 1

    modules = ['nnunetv2', 'nnunetv2.training', 'nnunetv2.training.nnUNetTrainer',
               'nnunetv2.training.nnUNetTrainer.nnUNetTrainer', 'nnunetv2.training.dataloading',
               'nnunetv2.training.dataloading.utils']
    for name in modules: monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
    sys.modules[modules[3]].nnUNetTrainer = StubTrainer
    sys.modules[modules[5]].get_case_identifiers = lambda path: []
    spec = importlib.util.spec_from_file_location('nb53_test_worker', Path(__file__).with_name('train_worker.py'))
    worker = importlib.util.module_from_spec(spec); spec.loader.exec_module(worker)
    trainer = worker.BrainMetsTrainer()
    trainer.current_epoch = 24; trainer.num_epochs = 1000; trainer.save_every = 1; trainer.output_folder = str(tmp_path)
    monkeypatch.setenv('NB53_CHECKPOINT_SCRATCH', str(tmp_path / 'scratch'))
    torch.save({'current_epoch': 24, 'network_weights': {'x': torch.tensor([1])},
                'optimizer_state': {'state': {'marker': 17}, 'param_groups': [{'lr': .1}]},
                'grad_scaler_state': {'scale': 2}, 'logging': {}, 'init_args': {},
                'trainer_name': 'BrainMetsTrainer', 'inference_allowed_mirroring_axes': None}, tmp_path / 'checkpoint_latest.pth')
    with pytest.raises(worker.StopAtBoundary): trainer.on_epoch_end()
    latest = torch.load(tmp_path / 'checkpoint_latest.pth', weights_only=True)
    milestone = torch.load(tmp_path / 'checkpoint_epoch_0025.pth', weights_only=True)
    assert latest == milestone and milestone['current_epoch'] == 25
    assert milestone['optimizer_state']['state']['marker'] == 17 and milestone['grad_scaler_state']['scale'] == 2


def test_sigterm_is_recorded_and_saved_once_at_boundary(tmp_path, monkeypatch):
    import importlib.util, signal, sys, types, torch
    from pathlib import Path
    class StubTrainer:
        def save_checkpoint(self, filename):
            self.saves += 1
            torch.save({'current_epoch': self.current_epoch + 1, 'network_weights': {'x': torch.tensor([1])},
                        'optimizer_state': {'state': {}, 'param_groups': [{}]}, 'grad_scaler_state': {'scale': 2},
                        'logging': {}, 'init_args': {}, 'trainer_name': 'BrainMetsTrainer',
                        'inference_allowed_mirroring_axes': None}, filename)
        def on_epoch_end(self):
            self.save_checkpoint(str(Path(self.output_folder) / 'checkpoint_latest.pth'))
            self.current_epoch += 1
    modules = ['nnunetv2', 'nnunetv2.training', 'nnunetv2.training.nnUNetTrainer',
               'nnunetv2.training.nnUNetTrainer.nnUNetTrainer', 'nnunetv2.training.dataloading',
               'nnunetv2.training.dataloading.utils']
    for name in modules: monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
    sys.modules[modules[3]].nnUNetTrainer = StubTrainer
    sys.modules[modules[5]].get_case_identifiers = lambda path: []
    spec = importlib.util.spec_from_file_location('nb53_signal_worker', Path(__file__).with_name('train_worker.py'))
    worker = importlib.util.module_from_spec(spec); spec.loader.exec_module(worker)
    trainer = worker.BrainMetsTrainer(); trainer.current_epoch = 0; trainer.num_epochs = 1000
    trainer.output_folder = str(tmp_path); trainer.saves = 0
    monkeypatch.setenv('NB53_CHECKPOINT_SCRATCH', str(tmp_path / 'scratch'))
    old_term, old_int = signal.getsignal(signal.SIGTERM), signal.getsignal(signal.SIGINT)
    try:
        worker.install_stop_handlers(trainer)
        signal.raise_signal(signal.SIGTERM)
        with pytest.raises(worker.StopAtBoundary): trainer.on_epoch_end()
    finally:
        signal.signal(signal.SIGTERM, old_term); signal.signal(signal.SIGINT, old_int)
    assert trainer.current_epoch == 1 and trainer.saves == 1
