from pathlib import Path
import ast
import json
import tempfile
import unittest

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from brainmets import models, evaluation, losses, training, checkpoints

try:
    from torchvision.models import resnet18, resnet50, ResNet18_Weights, ResNet50_Weights
    HAS_TORCHVISION = True
except (ImportError, RuntimeError):
    HAS_TORCHVISION = False

ROOT = Path(__file__).resolve().parents[1]
torch.set_num_threads(1)


def notebook_defs(filename, names, extra=None):
    env = {'torch': torch, 'nn': nn, 'F': F, 'np': np, 'Path': Path}
    if extra:
        env.update(extra)
    references = json.loads((ROOT / 'tests' / 'notebook_reference_definitions.json').read_text(encoding='utf8'))
    for source in references[filename]:
        node = ast.parse(source).body[0]
        if node.name in names:
            exec(compile(source, filename, 'exec'), env)
    return env


class ModelAndMetricsTests(unittest.TestCase):
    def compare_model(self, filename, name, args, input_channels, extras=None):
        orig = notebook_defs(filename, {'ConvBlock', 'DecodeBlock', name}, extras)[name]
        torch.manual_seed(19)
        old = orig(*args).eval()
        torch.manual_seed(19)
        new = getattr(models, name)(*args).eval()
        self.assertEqual(list(old.state_dict()), list(new.state_dict()))
        for key in old.state_dict():
            torch.testing.assert_close(old.state_dict()[key], new.state_dict()[key], rtol=0, atol=0)
        x = torch.randn(1, input_channels, 32, 32)
        with torch.no_grad():
            expected = old(x)
            result = new(x)
        self.assertEqual(tuple(result.shape), (1, 1, 32, 32))
        torch.testing.assert_close(result, expected, rtol=0, atol=0)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'synthetic.pt'
            torch.save({'model_state_dict': old.state_dict(), 'epoch': 2}, path)
            new.load_state_dict(torch.load(path, map_location='cpu', weights_only=True)['model_state_dict'], strict=True)
            with torch.no_grad():
                torch.testing.assert_close(new(x), expected, rtol=0, atol=0)

    def test_tiny_unet_parity(self):
        self.compare_model('03_unet_scratch_full.ipynb', 'TinyUNet', (4,), 1)

    @unittest.skipUnless(HAS_TORCHVISION, 'compatible torchvision unavailable')
    def test_resnet_models_parity(self):
        extra = {'resnet18': resnet18, 'resnet50': resnet50,
                 'ResNet18_Weights': ResNet18_Weights, 'ResNet50_Weights': ResNet50_Weights}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'synthetic_encoder.pt'
            torch.save(resnet18(weights=None).state_dict(), path)
            self.compare_model('05_resnet18_frozen_full.ipynb', 'FrozenResNet18UNet', (path,), 1, extra)
        self.compare_model('06_resnet18_finetune_A_full.ipynb', 'FineTunedResNet18UNet', (), 1, extra)
        self.compare_model('07_resnet50_flair_2d_160_full.ipynb', 'ResNet50UNet', (False,), 3, extra)

    def test_metrics_match_original(self):
        from scipy.ndimage import label
        env = notebook_defs('09_resnet50_flair_2d_240_full.ipynb',
                            {'binary_metrics', 'native_metrics', 'overlap_component_stats'},
                            {'connected_components': label})
        for p, y in [(torch.tensor([0, 1, 1]), torch.tensor([0, 1, 0])),
                     (torch.zeros(3), torch.zeros(3))]:
            self.assertEqual(env['binary_metrics'](p, y), evaluation.binary_metrics(p, y))
        pred = np.zeros((5, 5, 5), dtype=bool)
        truth = pred.copy()
        pred[0, 0, 0] = truth[0, 0, 0] = True
        pred[4, 4, 4] = True
        self.assertEqual(env['native_metrics'](pred, truth), evaluation.native_metrics(pred, truth))
        self.assertEqual(env['overlap_component_stats'](pred, truth), evaluation.overlap_component_stats(pred, truth))


class LossAndTrainingTests(unittest.TestCase):
    def test_losses_match_originals(self):
        cases = [
            ('02_preprocessing_unet_smoke_test.ipynb', 'bce_dice_loss', {}, lambda a, b: losses.bce_dice_loss(a, b)),
            ('03_unet_scratch_full.ipynb', 'segmentation_loss', {'POS_WEIGHT': 3.0}, lambda a, b: losses.weighted_bce_dice(a, b, 3.0)),
            ('06_resnet18_finetune_A_full.ipynb', 'segmentation_loss', {'POS_WEIGHT': 3.0, 'CONFIG': {'loss': 'bce_dice'}}, lambda a, b: losses.resnet18_finetune_loss(a, b, 3.0, 'bce_dice')),
            ('06_resnet18_finetune_A_full.ipynb', 'segmentation_loss', {'POS_WEIGHT': 3.0, 'CONFIG': {'loss': 'focal'}}, lambda a, b: losses.resnet18_finetune_loss(a, b, 3.0, 'focal')),
            ('12_multimodal_hptune_D_NOT_EXECUTED.ipynb', 'segmentation_loss', {'POS_WEIGHT': 3.0, 'LOSS_NAME': 'bce_dice'}, lambda a, b: losses.multimodal_tuning_loss(a, b, 3.0, 'bce_dice')),
            ('12_multimodal_hptune_D_NOT_EXECUTED.ipynb', 'segmentation_loss', {'POS_WEIGHT': 3.0, 'LOSS_NAME': 'bce_focal_tversky'}, lambda a, b: losses.multimodal_tuning_loss(a, b, 3.0, 'bce_focal_tversky')),
            ('13_monai_3d_unet_NOT_EXECUTED.ipynb', 'segmentation_loss', {'POS_WEIGHT': 3.0}, lambda a, b: losses.monai_3d_loss(a, b, 3.0)),
        ]
        for filename, name, env, actual in cases:
            with self.subTest(filename=filename, env=env):
                torch.manual_seed(5)
                shape = (2, 1, 3, 4, 5) if filename.startswith('13_') else (2, 1, 3, 4)
                a = torch.randn(*shape, requires_grad=True)
                b = (torch.rand(*shape) > .7).float()
                original = notebook_defs(filename, {name}, env)[name](a, b)
                result = actual(a, b)
                torch.testing.assert_close(original, result, rtol=0, atol=0)
                old_grad, = torch.autograd.grad(original, a, retain_graph=True)
                new_grad, = torch.autograd.grad(result, a)
                torch.testing.assert_close(old_grad, new_grad, rtol=0, atol=0)

    def test_train_step_matches_notebook_loop(self):
        torch.manual_seed(2)
        first = nn.Conv2d(1, 1, 1)
        second = nn.Conv2d(1, 1, 1)
        second.load_state_dict(first.state_dict())
        opt_a = torch.optim.SGD(first.parameters(), lr=0.1)
        opt_b = torch.optim.SGD(second.parameters(), lr=0.1)
        x = torch.randn(2, 1, 3, 3)
        y = (torch.rand(2, 1, 3, 3) > .5).float()
        loss_fn = lambda a, b: losses.weighted_bce_dice(a, b, 2.0)
        for seed in (0, 1):
            torch.manual_seed(seed)
            xb = x.to('cpu', non_blocking=True)
            yb = y.to('cpu', non_blocking=True)
            if torch.rand(()) < 0.5:
                xb = torch.flip(xb, dims=[-1]); yb = torch.flip(yb, dims=[-1])
            opt_a.zero_grad(set_to_none=True)
            loss = loss_fn(first(xb), yb)
            loss.backward(); opt_a.step()
            torch.manual_seed(seed)
            got, count = training.train_batch(second, opt_b, loss_fn, x, y, 'cpu')
            self.assertEqual((got, count), (float(loss.item()), 2))
            for a, b in zip(first.parameters(), second.parameters()):
                torch.testing.assert_close(a, b, rtol=0, atol=0)
        self.assertTrue(training.is_better_checkpoint(.5, .4, .5, .5))
        self.assertFalse(training.is_better_checkpoint(.5, .5, .5, .4))

    def test_checkpoint_loader(self):
        model = models.TinyUNet(base=4)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'synthetic.pt'
            torch.save({'model_state_dict': model.state_dict(), 'epoch': 1}, path)
            checkpoint = checkpoints.load_checkpoint(path)
            other = models.TinyUNet(base=4)
            other.load_state_dict(checkpoint['model_state_dict'], strict=True)
            for a, b in zip(model.parameters(), other.parameters()):
                torch.testing.assert_close(a, b, rtol=0, atol=0)


class NotebookMigrationTests(unittest.TestCase):
    def test_cleaned_notebooks_use_shared_definitions(self):
        notebook_dir = ROOT / 'notebooks'
        prefixes = ('02_', '03_', '04_', '05_', '06_', '07_', '09_', '09B_', '10_', '11_', '12_')
        for path in sorted(notebook_dir.glob('*.ipynb')):
            if not path.name.startswith(prefixes):
                continue
            notebook = json.loads(path.read_text(encoding='utf8'))
            source = '\n'.join(''.join(cell['source']) for cell in notebook['cells'] if cell['cell_type'] == 'code')
            with self.subTest(notebook=path.name):
                self.assertIn('from brainmets.models import', source)
                self.assertNotIn('class TinyUNet(', source)
                self.assertNotIn('class ResNet50UNet(', source)
                self.assertNotIn('class FrozenResNet18UNet(', source)
                self.assertNotIn('class FineTunedResNet18UNet(', source)
                if path.name.startswith(('03_', '05_', '06_', '07_', '09_', '09B_', '10_', '11_', '12_')):
                    self.assertIn('train_batch(model, optimizer, segmentation_loss', source)
                    self.assertIn('from brainmets.evaluation import binary_metrics', source)


if __name__ == '__main__':
    unittest.main()
