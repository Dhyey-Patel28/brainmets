"""Read-only checks for the private report pack and generated pilot workers."""

import ast
import csv
import json
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


@unittest.skipUnless((ROOT / "data/final_eval_24").is_dir(), "Private result files unavailable")
class SavedArtifacts(unittest.TestCase):
    def test_patient_summary_and_bootstrap(self):
        source = ROOT / "data/final_eval_24"
        report = ROOT / "data/final_report_25"
        patients = rows(source / "test_patient_metrics.csv")
        summaries = rows(source / "test_model_summary.csv")
        scores = {}
        for summary in summaries:
            model = summary["model"]
            records = sorted(
                (r for r in patients if r["model"] == model), key=lambda r: r["patient_id"]
            )
            self.assertEqual(len(records), 30)
            for measure in ("dice", "iou"):
                values = np.array([float(r[measure]) for r in records])
                self.assertAlmostEqual(values.mean(), float(summary["mean_patient_" + measure]))
                if measure == "dice":
                    scores[model] = values
        config = json.loads((report / "report_manifest.json").read_bytes())
        draws = np.random.default_rng(config["bootstrap_seed"]).integers(
            0, 30, (config["bootstrap_resamples"], 30)
        )
        for r in rows(report / "bootstrap_dice_intervals.csv") + rows(
            report / "paired_bootstrap.csv"
        ):
            if "comparison" in r:
                first, second = r["comparison"].split(" minus ")
                values = scores[first] - scores[second]
            else:
                values = scores[r["model"]]
            np.testing.assert_allclose(
                np.quantile(values[draws].mean(axis=1), [0.025, 0.975]),
                [float(r["ci_low"]), float(r["ci_high"])],
                atol=1e-12,
                rtol=0,
            )

    def test_worker_sources(self):
        # Read string literals only. No generated script or notebook cell is run.
        for n, filename in [("49", "predict_hdbm.py"), ("50", "predict_transformer.py")]:
            path = next(ROOT.glob(n + "_*.ipynb"))
            notebook = json.loads(path.read_bytes())
            constants = {}
            worker = None
            for cell in notebook["cells"]:
                if cell["cell_type"] != "code":
                    continue
                tree = ast.parse("".join(cell["source"]))
                for node in tree.body:
                    if isinstance(node, ast.Assign) and isinstance(node.value, ast.Constant):
                        for target in node.targets:
                            if isinstance(target, ast.Name):
                                constants[target.id] = node.value.value
                    if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call):
                        call = node.value
                        if ast.unparse(call.func) == "WORKER.write_text":
                            payload = call.args[0]
                            if n == "49":
                                self.assertEqual(ast.unparse(payload.left), "SHIM")
                                worker = constants["SHIM"] + ast.literal_eval(payload.right)
                            else:
                                worker = ast.literal_eval(payload)
            folder = ROOT / "data" / ("optimization_" + n)
            if n == "50":
                prior = folder / "failed_attempt_20261128_025737" / filename
                self.assertEqual(worker, prior.read_text(encoding="utf-8"))
                self.assertEqual(worker.count(constants["old"]), 1)
                worker = worker.replace(constants["old"], constants["new"])
            self.assertEqual(worker, (folder / filename).read_text(encoding="utf-8"))
