"""CPU-only synthetic checks. No research images or checkpoints are needed."""
import os
from pathlib import Path

import numpy as np
import pytest
import torch

import nb20_reference as ref
import experiment
from component_loss import augment_with_ids, build_region_ids, component_positive_loss
from experiment import atomic_torch_save, make_sampler, native_scores, safe_load, verify_source


def test_connected_identities_and_slice_support():
    a = np.zeros((9, 9, 5), np.uint8)
    a[1, 1, 0] = a[2, 2, 1] = 1  # 26-connected diagonal across slices
    a[7, 7, 2:5] = 1
    ids, support = build_region_ids(a)
    assert ids[1, 1, 0] == ids[2, 2, 1] != 0
    assert ids[7, 7, 2] != ids[1, 1, 0]
    assert sorted(support[1:]) == [2, 3]


def test_normalization_finite_and_zero_background():
    volume = np.array([0, 1, 2, 3, np.nan, np.inf], dtype=np.float32)
    normalized = ref.normalize_mri(volume)
    assert np.isfinite(normalized).all()
    assert np.array_equal(normalized[[0, 4, 5]], np.zeros(3, dtype=np.float32))
    assert normalized.dtype == np.float32
    assert np.all(ref.normalize_mri(np.zeros((2, 2), np.float32)) == 0)


def test_empty_and_finite_gradient():
    logits = torch.zeros(1, 1, 4, 4, requires_grad=True)
    ids = torch.zeros_like(logits)
    loss = component_positive_loss(logits, ids, [0])
    loss.backward()
    assert loss.item() == 0 and torch.isfinite(logits.grad).all()
    ids[:, :, 1:3, 1:3] = 1
    logits.grad = None
    loss = component_positive_loss(logits, ids, [0, 2])
    loss.backward()
    assert torch.isfinite(loss) and torch.isfinite(logits.grad).all()
    assert logits.grad[0, 0, 1, 1] < 0
    assert logits.grad[0, 0, 0, 0] == 0


def test_slice_correction_does_not_cancel_for_single_region_batches():
    ids = torch.ones(1, 1, 4, 4)
    x = torch.zeros_like(ids)
    short = component_positive_loss(x, ids, [0, 1])
    long = component_positive_loss(x, ids, [0, 8])
    assert torch.allclose(long * 8, short)
    assert component_positive_loss(x + 5, ids, [0, 1]) < short


def test_augment_identity_and_reference_parity():
    x = torch.rand(2, 3, 48, 48)
    ids = torch.zeros(2, 1, 48, 48)
    ids[:, :, 8:16, 8:18] = 1
    ids[:, :, 25:35, 25:37] = 2
    whole = (ids > 0).float()
    y = torch.cat((whole, whole, torch.zeros_like(whole)), 1)
    torch.manual_seed(131)
    expected_x, expected_y = ref.augment(x, y)
    torch.manual_seed(131)
    actual_x, actual_y, actual_ids = augment_with_ids(ref, x, y, ids)
    assert torch.equal(expected_x, actual_x) and torch.equal(expected_y, actual_y)
    assert torch.equal(actual_ids > 0, actual_y[:, :1] > 0)
    assert set(actual_ids.unique().tolist()) <= {0, 1, 2}


def test_sampler_matches_original_and_retains_separate_ids(monkeypatch):
    shape = (24, 24, 5)
    image = np.random.default_rng(2).normal(size=shape).astype('float32')
    target = np.zeros((3, *shape), np.uint8)
    target[0, 3:6, 3:6, 1:3] = 1
    target[0, 17:20, 17:20, 3:5] = 1
    target[1] = target[0]
    monkeypatch.setattr(ref, 'load_case', lambda cid: ({k: image for k in ref.MODALITIES}, None, target))
    cid = 'BraTS-MET-00001-000'
    x0, y0 = ref.sample_patient(cid, 1)
    x1, y1, support = make_sampler()(cid, 1)
    assert torch.equal(x0, x1) and torch.equal(y0, y1[:, :3])
    assert torch.equal(y1[:, 3] > 0, y1[:, 0] > 0)
    assert 2 in y1[:, 3] and len(support) == 3


def test_native_metrics():
    truth = np.zeros((12, 12, 4), bool)
    truth[1:3, 1:3, 1] = True
    truth[8:10, 8:10, 2] = True
    pred = np.zeros_like(truth)
    pred[1, 1, 1] = True
    pred[5, 5, 0] = True
    scores = native_scores(pred, truth)
    assert scores['dice'] == pytest.approx(2 / 10)
    assert scores['iou'] == pytest.approx(1 / 9)
    assert scores['fp_voxels'] == 1 and scores['fp_components'] == 1
    assert scores['small_regions'] == 2 and scores['small_covered'] == 1
    assert native_scores(np.zeros_like(truth), np.zeros_like(truth))['dice'] == 1


def test_checkpoint_round_trip(tmp_path):
    model = torch.nn.Linear(2, 1)
    opt = torch.optim.AdamW(model.parameters())
    model(torch.ones(1, 2)).sum().backward(); opt.step()
    path = tmp_path / 'latest.pt'
    atomic_torch_save({'model': model.state_dict(), 'optimizer': opt.state_dict(), 'next_patient': 7}, path)
    restored = safe_load(path)
    other = torch.nn.Linear(2, 1)
    other.load_state_dict(restored['model'], strict=True)
    assert restored['next_patient'] == 7
    assert torch.equal(model.weight, other.weight)


def test_patient_boundary_resume_matches_uninterrupted(monkeypatch, tmp_path):
    class Tiny(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.encoder = torch.nn.Module()
            self.encoder.layer4 = torch.nn.Conv2d(3, 3, 1)
            self.dec = torch.nn.Conv2d(3, 3, 1)
            self.out = torch.nn.Conv2d(3, 1, 1)
            self.core_head = torch.nn.Conv2d(3, 1, 1)
            self.edema_head = torch.nn.Conv2d(3, 1, 1)

        def forward(self, x):
            x = self.dec(self.encoder.layer4(x))
            return torch.cat((self.out(x), self.core_head(x), self.edema_head(x)), dim=1)

    torch.manual_seed(11)
    initial = {'model_state_dict': Tiny().state_dict()}
    monkeypatch.setattr(ref, 'ResNet50UNetMultiTask', Tiny)
    monkeypatch.setattr(ref, 'DEVICE', torch.device('cpu'), raising=False)
    monkeypatch.setattr(experiment, 'augment_with_ids', lambda _, x, y, ids: (x, y, ids))
    monkeypatch.setattr(experiment, 'validate', lambda *_: ([], {'mean_dice': 0.606392234708917}))
    monkeypatch.setitem(experiment.CONFIG, 'epochs', 2)
    monkeypatch.setitem(experiment.CONFIG, 'validate_epochs', [0, 2])
    monkeypatch.setitem(experiment.CONFIG, 'batch_size', 1)
    monkeypatch.setitem(experiment.CONFIG, 'amp', False)
    monkeypatch.setitem(experiment.CONFIG, 'checkpoint_interval_patients', 2)
    roles = {'train': ['one', 'two', 'three', 'four'], 'val': ['validation']}
    def sampler(cid, epoch):
        x = torch.full((1, 3, 4, 4), 1.0 if cid == 'one' else 0.5)
        y = torch.zeros(1, 4, 4, 4)
        y[:, :2, 1:3, 1:3] = 1
        y[:, 3, 1:3, 1:3] = 1
        return x, y, np.array([0, 1])
    full, interrupted = tmp_path / 'full', tmp_path / 'interrupted'
    full.mkdir(); interrupted.mkdir()
    experiment.train_arm('component', full, roles, initial, sampler)
    calls = []
    def fail_after_one(cid, epoch):
        calls.append(cid)
        if len(calls) == 4: raise RuntimeError('synthetic interruption')
        return sampler(cid, epoch)
    with pytest.raises(RuntimeError, match='synthetic interruption'):
        experiment.train_arm('component', interrupted, roles, initial, fail_after_one)
    resumed = []
    def record(cid, epoch):
        resumed.append(cid)
        return sampler(cid, epoch)
    experiment.train_arm('component', interrupted, roles, initial, record)
    assert resumed[:2] == calls[2:4] and len(resumed) == 6
    a = safe_load(full / 'component/latest.pt')
    b = safe_load(interrupted / 'component/latest.pt')
    assert a['next_epoch'] == b['next_epoch'] == 3
    for key in a['model_state_dict']:
        assert torch.equal(a['model_state_dict'][key], b['model_state_dict'][key])


def test_source_verification_rejects_refactored_notebook_if_available(tmp_path):
    import inspect
    import json
    path = Path(os.environ.get('NB52_TEST_SOURCE', Path(__file__).resolve().parents[2] / '20_resnet50_t1c_flair_multitask_core_edema.ipynb'))
    if not path.is_file(): pytest.skip('Actual Notebook 20 not available locally')
    try:
        assert len(verify_source(path)) == 64
    except ValueError as exc:
        # This local copy imports the function instead of defining it. All
        # other definitions must match; the production verifier stays strict.
        assert str(exc) == 'Notebook 20 definitions differ: normalize_mri'
        document = json.loads(path.read_text(encoding='utf8'))
        document['cells'].append({'cell_type': 'code', 'source': inspect.getsource(ref.normalize_mri),
                                  'metadata': {}, 'outputs': [], 'execution_count': None})
        candidate = tmp_path / 'synthetic_source.ipynb'
        candidate.write_text(json.dumps(document), encoding='utf8')
        assert len(verify_source(candidate)) == 64


def test_paired_bootstrap_uses_patient_pairs_and_pooled_regions():
    a = [{'patient_id': 'a', 'dice': 0.2, 'iou': 0.1, 'fp_voxels': 5, 'fp_components': 1,
          'small_covered': 1, 'small_regions': 2, 'regions': 2},
         {'patient_id': 'b', 'dice': 0.0, 'iou': 0.0, 'fp_voxels': 1, 'fp_components': 1,
          'small_covered': 0, 'small_regions': 0, 'regions': 1}]
    b = [dict(a[1], dice=0.2, iou=0.1, fp_voxels=4), dict(a[0], dice=0.4, iou=0.2, small_covered=2)]
    result = experiment.paired_analysis(a, b, bootstrap_samples=100)
    assert result['intervals']['dice_mean_difference']['estimate'] == pytest.approx(0.2)
    assert result['intervals']['pooled_small_coverage_difference']['estimate'] == pytest.approx(0.5)
    assert result['intervals']['zero_dice_mean_difference']['estimate'] == pytest.approx(-0.5)
    with pytest.raises(ValueError): experiment.paired_analysis(a, b[:1])
