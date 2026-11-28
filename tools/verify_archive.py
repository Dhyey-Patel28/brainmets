"""Compare a local research archive with its private pre-refactor baseline."""

import argparse
import csv
import hashlib
import json
import zipfile
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
EDITABLE_MODULES = {
    f"brainmets/{name}.py"
    for name in (
        "checkpoints",
        "data",
        "evaluation",
        "losses",
        "models",
        "preprocessing",
        "training",
    )
}


def read_json(path):
    return json.loads(path.read_bytes())


def file_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check(condition, message):
    if not condition:
        raise ValueError(message)


def protected_hash(notebook):
    # Only source text may change. The list order and every other JSON field are protected.
    content = {
        **notebook,
        "cells": [
            {key: value for key, value in cell.items() if key != "source"}
            for cell in notebook["cells"]
        ],
    }
    canonical = json.dumps(content, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def csv_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def verify_backup(path, baseline):
    with zipfile.ZipFile(path) as archive:
        check(
            sorted(archive.namelist()) == sorted(baseline["files"]), "Backup ZIP inventory differs"
        )
        for name, expected in baseline["files"].items():
            content = archive.read(name)
            check(hashlib.sha256(content).hexdigest() == expected, f"Backup hash differs in {name}")
            if name in baseline["notebooks"]:
                saved = baseline["notebooks"][name]["protected_sha256"]
                check(
                    protected_hash(json.loads(content)) == saved,
                    f"Backup notebook differs in {name}",
                )


def verify(root, baseline):
    books = baseline["notebooks"]
    filenames = {p.relative_to(root).as_posix() for p in root.glob("*.ipynb")}
    check(len(books) == 51 and filenames == set(books), "Notebook inventory differs")
    for name, record in books.items():
        check(
            protected_hash(read_json(root / name)) == record["protected_sha256"],
            f"Notebook structure, output, count, or metadata changed in {name}",
        )

    for name, expected in baseline["files"].items():
        path = root / name
        check(path.is_file(), f"Missing original file {name}")
        if name in books or name in EDITABLE_MODULES:
            continue
        check(file_hash(path) == expected, f"Changed original file {name}")
    data = root / "data"
    check(
        {p.relative_to(root).as_posix() for p in data.rglob("*") if p.is_file()}
        == {name for name in baseline["files"] if name.startswith("data/")},
        "Data inventory differs",
    )

    locked = data / "final_eval_24"
    lock = read_json(locked / "evaluation_lock.json")
    check(lock["status"] == "COMPLETE - do not rerun", "Incomplete held-out lock")
    for name, expected in lock["metadata_sha256"].items():
        check(file_hash(data / name) == expected, f"Locked metadata differs in {name}")
    manifest = read_json(data / "final_report_25" / "report_manifest.json")
    for name, expected in manifest["source_files"].items():
        check(file_hash(locked / name) == expected, f"Report input differs in {name}")

    split = csv_rows(data / "splits.csv")
    ids = {row["patient_id"] for row in split}
    records = csv_rows(data / "manifest.csv")
    check(
        len(ids) == len(records) == len(split) == 200
        and ids == {row["patient_id"] for row in records},
        "Patient identity mismatch",
    )
    check(
        Counter(row["split"] for row in split) == {"train": 140, "val": 30, "test": 30},
        "Partition sizes differ",
    )
    test_ids = {row["patient_id"] for row in split if row["split"] == "test"}
    metrics = csv_rows(locked / "test_patient_metrics.csv")
    names = {row["model"] for row in csv_rows(locked / "test_model_summary.csv")}
    expected_pairs = {(name, patient) for name in names for patient in test_ids}
    check(
        len(names) == 4
        and len(metrics) == 120
        and {(row["model"], row["patient_id"]) for row in metrics} == expected_pairs,
        "Held-out patient or model identity differs",
    )
    print(
        "Verified all 51 notebooks, original artifacts, patient partitions and held-out report inputs."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "baseline", type=Path, help="Private baseline.json stored with the original ZIP"
    )
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    baseline = read_json(args.baseline)
    verify_backup(args.baseline.with_name("project-original.zip"), baseline)
    verify(args.root, baseline)
