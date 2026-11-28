"""Small checks on synthetic inputs, independent of MRI and trained weights."""

import importlib.util
import tempfile
import unittest
from pathlib import Path

import numpy as np
from brainmets.data import load_split
from brainmets.evaluation import native_metrics, overlap_component_stats
from brainmets.inference import tile_starts, nb29_base_probability
from brainmets.preprocessing import normalize_mri, sample_axial_slices


class ResearchConventions(unittest.TestCase):
    def test_foreground_normalization(self):
        volume = np.array([np.nan, 0, 1, 2, 3, np.inf, -np.inf], dtype=np.float32)
        result = normalize_mri(volume)
        np.testing.assert_array_equal(result[[0, 1, 5, 6]], 0)
        np.testing.assert_allclose(result[2:5], [-np.sqrt(1.5), 0, np.sqrt(1.5)], atol=1e-6)
        np.testing.assert_array_equal(normalize_mri(np.ones((2, 2))), 0)
        self.assertEqual(result.dtype, np.float32)

    def test_seeded_slice_order(self):
        mask = np.zeros((2, 2, 20), dtype=bool)
        mask[0, 0, ::2] = True
        rng = np.random.default_rng(42)
        expected = sorted(
            [
                *rng.choice(np.arange(0, 20, 2), 5, replace=False),
                *rng.choice(np.arange(1, 20, 2), 3, replace=False),
            ]
        )
        self.assertEqual(sample_axial_slices(mask, 42, 5, 3), expected)
        self.assertEqual(sample_axial_slices(mask[..., :0], 42, 5, 3), [])

    def test_tile_coverage(self):
        self.assertEqual(tile_starts(80, 160, 120), [0])
        self.assertEqual(tile_starts(400, 160, 120), [0, 120, 240])
        self.assertEqual(tile_starts(290, 160, 120), [0, 120, 130])

    def test_mask_metrics_and_connectivity(self):
        truth = np.zeros((5, 5, 5), dtype=bool)
        self.assertEqual(native_metrics(truth, truth), (1.0, 1.0))
        truth[0, 0, 0] = truth[1, 1, 1] = True
        pred = np.zeros_like(truth)
        pred[0, 0, 0] = pred[4, 4, 4] = True
        self.assertEqual(native_metrics(pred, truth), (0.5, 1 / 3))
        self.assertEqual(overlap_component_stats(pred, truth), (1, 1, 1))

    def test_partition_identity(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "split.csv"
            path.write_text("patient_id,split\nA,train\nB,val\n", encoding="utf-8")
            self.assertEqual(len(load_split(path, ["A", "B"], {"train": 1, "val": 1})), 2)
            with self.assertRaises(ValueError):
                load_split(path, ["A", "C"])
            path.write_text("patient_id,split\nA,train\nA,val\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                load_split(path)

    def test_nb29_blend_inputs(self):
        # Probe each source independently so swapped scales or channels are visible.
        coefficients = [0.159375, 0.053125, 0.159375, 0.053125, 0.10625, 0.10625, 0.2125, 0.15]
        # Each global contributes .85 * .5 * .5 * .5, the zoom branch twice that.
        for index, expected in enumerate(coefficients):
            maps = np.zeros((8, 2, 3), dtype=np.float32)
            maps[index] = 1
            output = nb29_base_probability(maps[:2], maps[2:4], *maps[4:])
            np.testing.assert_allclose(output, expected, rtol=1e-6)
            self.assertEqual(output.dtype, np.float32)


@unittest.skipUnless(importlib.util.find_spec("torch"), "PyTorch unavailable")
class TorchOperations(unittest.TestCase):
    def test_losses_keep_their_distinct_focal_terms(self):
        import torch
        from torch.nn import functional as F
        from brainmets.losses import resnet18_finetune_loss, multimodal_tuning_loss

        x = torch.tensor([[[[-1.0, 0.2], [0.3, 2.0]]]], requires_grad=True)
        y = torch.tensor([[[[0.0, 1.0], [0.0, 1.0]]]])
        early = resnet18_finetune_loss(x, y, 3.0, "focal_tversky")
        late = multimodal_tuning_loss(x, y, 3.0, "bce_focal_tversky")
        bce = F.binary_cross_entropy_with_logits(x, y, pos_weight=torch.tensor(3.0))
        torch.testing.assert_close(late - early, 0.5 * bce)
        self.assertTrue(torch.isfinite(torch.autograd.grad(late, x)[0]).all())

    def test_scratch_model_structure(self):
        from brainmets.models import TinyUNet

        model = TinyUNet(base=16)
        self.assertEqual(tuple(model.enc1.net[0].weight.shape), (16, 1, 3, 3))
        self.assertEqual(tuple(model.out.weight.shape), (1, 16, 1, 1))
        self.assertIn("up2.weight", model.state_dict())


if __name__ == "__main__":
    unittest.main()
