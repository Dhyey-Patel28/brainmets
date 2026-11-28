"""Optional comparisons with the trusted original archive. No notebook cell is run."""

import ast
import json
import os
import unittest
import zipfile
from importlib.util import find_spec
from pathlib import Path

import numpy as np
from scipy import ndimage

from brainmets import evaluation, preprocessing
from brainmets.inference import nb29_base_probability, tile_starts
from tools.verify_archive import ROOT, read_json, verify, verify_backup

BASELINE = os.environ.get("BRAINMETS_BASELINE")


@unittest.skipUnless(BASELINE, "Set BRAINMETS_BASELINE to the trusted private baseline.json")
class ArchiveParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.baseline = Path(BASELINE)
        cls.original = cls.baseline.with_name("project-original.zip")
        verify_backup(cls.original, read_json(cls.baseline))
        cls.trees = {}
        with zipfile.ZipFile(cls.original) as archive:
            for name in read_json(cls.baseline)["notebooks"]:
                number = name.split("_")[0]
                trees = []
                for cell in json.loads(archive.read(name))["cells"]:
                    if cell["cell_type"] == "code":
                        source = "".join(cell["source"])
                        if not source.lstrip().startswith(("%", "!")):
                            trees.append(ast.parse(source))
                cls.trees[number] = trees

    def nodes(self, number):
        return [node for tree in self.trees[number] for node in tree.body]

    def node(self, number, name, index=0):
        return [node for node in self.nodes(number) if getattr(node, "name", None) == name][index]

    def function(self, number, name, env, index=0):
        # Execute only a named helper definition from the verified, user-owned ZIP.
        node = self.node(number, name, index)
        self.assertIsInstance(node, ast.FunctionDef)
        self.assertFalse(node.decorator_list)
        module = ast.Module(body=[node], type_ignores=[])
        exec(compile(module, "<original helper>", "exec"), env)
        return env[name]

    def test_preserved_records(self):
        verify(ROOT, read_json(self.baseline))

    def test_normalization(self):
        rng = np.random.default_rng(321)
        volumes = [
            np.zeros((2, 3, 4)),
            np.ones((4, 3)),
            np.array([0, np.inf, -np.inf, np.nan, 1, 7, 18]),
            rng.normal(size=(12, 11, 9)).astype(np.float32),
        ]
        for n in "02 03 05 06 10 12 17 18 20 24 29".split():
            name = "normalize_flair" if n in {"02", "03", "05", "06"} else "normalize_mri"
            original = self.function(n, name, {"np": np})
            for volume in volumes:
                np.testing.assert_array_equal(original(volume), preprocessing.normalize_mri(volume))

    def test_sampling(self):
        for n in "02 03 05 06 10 12".split():
            pos, neg = (6, 6) if n == "02" else (16, 8)
            original = self.function(
                n,
                "choose_train_slices" if n == "02" else "selected_axial_slices",
                dict(
                    np=np,
                    POS_SLICES_PER_PATIENT=pos,
                    NEG_SLICES_PER_PATIENT=neg,
                    POS_SLICES_PER_TRAIN_PATIENT=pos,
                    NEG_SLICES_PER_TRAIN_PATIENT=neg,
                ),
            )
            for even, odd in [(False, False), (True, False), (False, True), (True, True)]:
                mask = np.empty((3, 5, 48), dtype=bool)
                mask[:, :, ::2], mask[:, :, 1::2] = even, odd
                for seed in (0, 42, 899):
                    self.assertEqual(
                        original(mask, seed),
                        preprocessing.sample_axial_slices(mask, seed, pos, neg),
                    )

    def test_tile_grids(self):
        for n, index in [("17", 0), ("18", 0), ("29", 0), ("29", 1)]:
            original = self.function(
                n, "starts_for_axis", dict(CROP_SIZE=160, TILE_STRIDE=120), index
            )
            for length in [1, 112, 160, 161, 240, 288, 512]:
                for crop, stride in [(160, 120), (112, 84)]:
                    self.assertEqual(
                        original(length, crop, stride), tile_starts(length, crop, stride)
                    )

    def test_modality_and_slab_order(self):
        def assigned(n, name):
            return next(
                node.value
                for node in self.nodes(n)
                if isinstance(node, ast.Assign)
                and any(getattr(t, "id", "") == name for t in node.targets)
            )

        for n in ["10", "12", "20", "24"]:
            self.assertEqual(ast.literal_eval(assigned(n, "MODALITIES")), ("t2f", "t1c", "t2w"))
        mods = ast.literal_eval(assigned("29", "MOD2"))
        self.assertEqual(mods, ("t2f", "t1c", "t2f"))
        # Also inspect the current notebooks: a changed adapter can preserve the output shape.
        for n, variable, expected in [
            ("10", "MODALITIES", ("t2f", "t1c", "t2w")),
            ("12", "MODALITIES", ("t2f", "t1c", "t2w")),
            ("20", "MODALITIES", ("t2f", "t1c", "t2w")),
            ("24", "MODALITIES", ("t2f", "t1c", "t2w")),
            ("17", "MODALITIES", ("t2f", "t1c", "t2f")),
            ("29", "MOD2", mods),
        ]:
            notebook = read_json(next(ROOT.glob(n + "_*.ipynb")))
            assignments = []
            for cell in notebook["cells"]:
                source = "".join(cell["source"])
                if cell["cell_type"] == "code" and not source.lstrip().startswith(("%", "!")):
                    assignments.extend(
                        node.value
                        for node in ast.parse(source).body
                        if isinstance(node, ast.Assign)
                        and any(getattr(t, "id", "") == variable for t in node.targets)
                    )
            self.assertEqual([ast.literal_eval(value) for value in assignments], [expected])
        slab = self.function("29", "one_slab", dict(np=np, MOD2=mods))
        image = {"t2f": np.arange(3).reshape(1, 1, 3), "t1c": np.arange(10, 13).reshape(1, 1, 3)}
        np.testing.assert_array_equal(slab(image, 0)[:, 0, 0], [0, 10, 0, 0, 10, 0, 1, 11, 1])

    def test_component_conventions(self):
        truth = np.zeros((7, 7, 7), bool)
        truth[1:5, 1:5, 1:5] = True
        pred = np.zeros_like(truth)
        pred[1, 1, 1] = True
        self.assertEqual(evaluation.overlap_component_stats(pred, truth), (1, 1, 0))
        diagnostic = self.function("24", "region_overlap_diagnostic", dict(np=np, ndi=ndimage))
        self.assertEqual(diagnostic(pred, truth)["regions_ge_5pct_overlap"], 0)
        points = np.zeros((3, 3, 3), bool)
        points[0, 0, 0] = points[1, 1, 1] = True
        filter_small = self.function(
            "29",
            "filter_components",
            dict(np=np, ndi=ndimage, STRUCT=ndimage.generate_binary_structure(3, 2)),
        )
        self.assertEqual(filter_small(points, 2).sum(), 0)
        self.assertEqual(evaluation.overlap_component_stats(points, points)[0], 1)

    def test_nb29_probability_parity(self):
        rng = np.random.default_rng(29)
        env = {"np": np}
        blend = self.function("29", "blend", env)
        reference = self.function("29", "reference_prediction", env)
        assignment = next(
            node
            for tree in self.trees["29"]
            for node in ast.walk(tree)
            if isinstance(node, ast.Assign)
            and any(getattr(t, "id", "") == "base_prob" for t in node.targets)
            and isinstance(node.value, ast.Call)
        )
        self.assertEqual(ast.unparse(assignment.value), "blend(reference, p27, 0.15)")
        for dtype in (np.float32, np.float64):
            maps = rng.random((8, 4, 5, 6)).astype(dtype)
            groups = {
                "main20": {"tta4_240": maps[:2], "tta2_288": maps[2:4]},
                "global2": {"tta4_240": maps[4:5]},
                "global3": {"tta4_240": maps[5:6]},
            }
            # Supply deterministic arrays in place of all network calls.
            env["infer_full_model"] = lambda label, norm, include_large: groups[label]
            env["infer_zoom_volume"] = lambda norm: maps[6]
            expected = blend(reference(None), maps[7], 0.15)
            np.testing.assert_array_equal(
                expected, nb29_base_probability(maps[:2], maps[2:4], *maps[4:])
            )

    @unittest.skipUnless(find_spec("torch"), "PyTorch unavailable")
    def test_losses_and_tensor_metrics(self):
        import torch
        from torch.nn import functional as F
        from brainmets import losses

        x = torch.linspace(-6, 6, 24).reshape(2, 1, 3, 4)
        y = (x > 1).float()
        for n in ["02", "03", "05", "06", "10", "12"]:
            for kind in (
                ["bce_dice", "focal_tversky"]
                if n == "06"
                else ["bce_dice", "bce_focal_tversky"] if n == "12" else ["bce_dice"]
            ):
                env = dict(torch=torch, F=F, POS_WEIGHT=3.0, LOSS_NAME=kind, CONFIG={"loss": kind})
                original = self.function(
                    n, "bce_dice_loss" if n == "02" else "segmentation_loss", env
                )
                a, b = x.clone().requires_grad_(), x.clone().requires_grad_()
                expected = original(a, y)
                if n == "02":
                    actual = losses.bce_dice_loss(b, y)
                elif n == "06":
                    actual = losses.resnet18_finetune_loss(b, y, 3.0, kind)
                elif n == "12":
                    actual = losses.multimodal_tuning_loss(b, y, 3.0, kind)
                else:
                    actual = losses.weighted_bce_dice(b, y, 3.0)
                self.assertTrue(torch.equal(expected, actual))
                self.assertTrue(
                    torch.equal(
                        torch.autograd.grad(expected, a)[0], torch.autograd.grad(actual, b)[0]
                    )
                )
                if n != "02":
                    metric = self.function(n, "binary_metrics", env)
                    for pred, target in [(y, y), (y, 1 - y), (0 * y, 0 * y)]:
                        self.assertEqual(
                            metric(pred, target), evaluation.binary_metrics(pred, target)
                        )

    def test_model_definitions(self):
        packaged = ast.parse((ROOT / "brainmets" / "models.py").read_text(encoding="utf-8"))

        def canonical(node):
            node = ast.parse(ast.unparse(node)).body[0]
            node.name = "Component"
            for item in ast.walk(node):
                if isinstance(item, ast.FunctionDef):
                    item.body = [x for x in item.body if not isinstance(x, ast.ImportFrom)]
                if isinstance(item, ast.Name) and item.id in {"DecodeBlock18", "DecodeBlock50"}:
                    item.id = "DecodeBlock"
            return ast.dump(node)

        for n, model, block, converted in [
            ("03", "TinyUNet", "ConvBlock", "ConvBlock"),
            ("24", "TinyUNet", "ConvBlock", "ConvBlock"),
            ("05", "FrozenResNet18UNet", "DecodeBlock", "DecodeBlock18"),
            ("06", "FineTunedResNet18UNet", "DecodeBlock", "DecodeBlock18"),
            ("10", "ResNet50UNet", "DecodeBlock", "DecodeBlock50"),
            ("12", "ResNet50UNet", "DecodeBlock", "DecodeBlock50"),
        ]:
            for before, after in [(model, model), (block, converted)]:
                new = next(node for node in packaged.body if getattr(node, "name", None) == after)
                self.assertEqual(canonical(self.node(n, before)), canonical(new))
