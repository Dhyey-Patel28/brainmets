# Local release inventory

The initial Git commit is a code, documentation and aggregate-results release candidate. The private working directory still contains the original research records. No remote is required to review the commit.

| Disposition | Files | Reason |
|---|---|---|
| Include | `brainmets/*.py`, `dataset_setup.py`, `starter.py` | Project implementation and dataset discovery. These contain generic paths and label conventions. No case images, weights or patient rows are embedded. |
| Include | `README.md`, `docs/{experiments,reproducibility,references,verification,release}.md`, the two requirements files and `.gitignore` | Methods, aggregate results, environment and provenance. Paths under `data/` describe locations in the private archive. |
| Include | `tools/verify_archive.py`, `tests/test_*.py` | Synthetic fixtures and checks that read a separately supplied local archive. Digests and file names identify records without distributing the records. |
| Private | All 51 root notebooks | 44 contain PNG outputs, totaling 149 PNG representations. A case-ID pattern appears in 47 notebook files, including 25 with IDs in cell source. Rich output can also hold tables, paths and widget state. Every original stays intact. |
| Private | Entire `data/` tree, `archive_inventory.json`, `docs/training.log` | Patient assignments, per-case measurements, filenames, diagnostic images, intermediate caches, provenance and logs. Aggregate CSVs also remain local to keep the immutable research archive together. |
| Separate permission review | Vendored code and environment fragments under `data/optimization_46/` and `data/optimization_49/`, generated external-model workers and failed attempts under `data/optimization_50/` | The presence of a local copy or public upstream repository does not establish redistribution rights for the full bundle, associated weights or patient-derived results. Upstream credits are in the references. |
| Private infrastructure | NIfTI/DICOM, original and pretrained weights, temporary downloads, local dataset configuration, credentials, environments, caches and build outputs | These files can contain medical data, private paths, credentials or large third-party artifacts. The review backup and its patient-level baseline inventory remain outside the repository. |
| Independently managed | `website/`, its dependencies and builds | The application is being developed separately. It was excluded from review, staging and integration claims. |

The ignore rules default to excluding files and expose only named documentation and reviewed source directories. Review any future change to those rules together with the staged diff. Before publishing, the team should approve the candidate contents and any desired project license. A future release of executed notebooks, images, patient-level metadata or external weights requires a separate permissions decision. No data or software license is granted here on behalf of upstream authors.
