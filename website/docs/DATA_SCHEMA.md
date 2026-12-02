# Data schema (case manifest v1)

The website loads real research cases from `website/public/data/real/manifest.json`. The same schema describes the built-in synthetic fixture, so every viewer page treats both identically. Machine-readable version: [`../schema/case-manifest.schema.json`](../schema/case-manifest.schema.json). The authoritative runtime validator is `src/lib/manifest.ts` (`validateManifest`); `src/lib/manifest.test.ts` and `src/lib/schema.test.ts` keep the JSON Schema and the validator consistent.

Nothing in this folder is ever uploaded. `public/data/real/` is git-ignored.

## Folder layout

```
website/public/data/real/
  manifest.json
  cases/<DEMO-ID>/
    t1n.nii.gz  t1c.nii.gz  t2w.nii.gz  t2f.nii.gz     any non-empty subset, all on one grid
    annotation.nii.gz                                    uint8 labels 0,1,2,3
    pred_<model-id>.nii.gz                               uint8 0/1, one file per model (optional)
```

File names are free; the manifest holds the paths. Paths must be relative, use `/`, contain no `..`, no URL scheme and end in `.nii` or `.nii.gz`.

## `manifest.json`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schemaVersion` | integer `1` | yes | Bump only with a breaking change |
| `generatedUtc` | string (ISO-8601) | yes | When the export ran |
| `cases` | array of **Case** (≥1) | yes | |

## Case

| Field | Type | Required | Rules |
|---|---|---|---|
| `id` | string | yes | **Anonymous demo ID** (e.g. `DEMO-01`). Unique. IDs that look like original identifiers (`BraTS…`, `MET-12345`, `00185-000`) are rejected |
| `partition` | `"train"` \| `"val"` \| `"test"` \| `"synthetic"` | yes | Original partition of the patient. `synthetic` ⇔ `origin: "synthetic"` |
| `origin` | `"research"` \| `"synthetic"` | yes | Research records and synthetic fixtures are never mixed in one entry |
| `description` | string | yes | Why this case is in the demo (e.g. "high Dice, small lesion missed") |
| `modalities` | array of **Modality** (≥1) | yes | |
| `annotation` | **Annotation** | yes | |
| `models` | array of **Model** (may be empty) | yes | |
| `suggestedWorldCoordinate` | `[x,y,z]` mm | no | Initial crosshair, world (RAS mm) |
| `shape` | `[nx,ny,nz]` | no | Recorded at export; re-checked against the header at load |
| `affine` | 16 numbers (row-major 4×4) | no | Recorded at export; re-checked (atol 1e-3, rtol 1e-4) |
| `tags` | string[] | no | Free-form |

### Modality
`{ "key": "t1n"|"t1c"|"t2w"|"t2f", "label": string, "path": string }` — `t2f` is T2-FLAIR.

### Annotation
`{ "path": string, "labelMap": {"1": "...", "2": "...", "3": "..."}, "wholeTumor": "nonzero" }`

Label values: `0` background, `1` necrotic / non-enhancing core, `2` peritumoral edema, `3` enhancing tumour. Derived targets: **whole** = any non-zero, **core** = {1,3}, **enhancing** = {3}, **edema** = {2}. Any other value, or a non-integer, rejects the case.

### Model
| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Unique within the case |
| `name` | string | yes | Display name, e.g. `Proposed ResNet50` |
| `notebook` | string | yes | Notebook that produced the prediction (`"24"`) |
| `target` | `whole`\|`core`\|`enhancing`\|`edema` | yes | What the binary mask predicts. A whole-tumour mask is **never** reinterpreted as edema |
| `path` | string | no | Binary 0/1 mask on the case grid. **Absent ⇒ shown as "unavailable", never scored as zero** |
| `scoreGrid` | `native`\|`resized-160`\|`resized-240` | yes | Grid on which the *notebook's saved metric* was computed. The exported mask itself is always on the native grid |
| `metricDefinition` | string | yes | e.g. `binary whole-tumour Dice/IoU, mean over patients` |
| `threshold` | number | no | Binarisation threshold, e.g. `0.5` |
| `recipe` | string | no | e.g. `epoch 6, aux blend 0.25` |
| `savedMetric` | `{dice, iou?, source}` | no | The notebook's saved row for this case/model. The viewer also recomputes Dice from the masks and shows both |
| `note` | string | no (required when `origin: "synthetic"`) | For synthetic stand-ins: states they are not trained-model output |

## Geometry contract (enforced when a case loads)

Mirrors `brainmets/data.py:load_aligned`:

* every modality, the annotation and every prediction are 3-D NIfTI-1 with **identical shape**;
* affines are equal within `atol=1e-3`, `rtol=1e-4`; the header declares an sform or qform (a header with neither is rejected for research data);
* no implicit resampling and no alignment by shape alone — a mismatching model is marked **rejected** with the reason; a mismatching modality/annotation rejects the case;
* predictions must be exactly 0/1 (probability maps are rejected: threshold in the notebook, as in the official evaluation);
* the export applies `nib.as_closest_canonical`, so arrays are RAS+ ordered. The viewer's NiiVue pages use the affine directly; the Canvas2D gallery pages assume RAS+ axis order.

## What the viewer computes from a loaded case

For each OK model: TP/FP/FN, Dice, IoU (both-empty ⇒ 1, labelled), region coverage (26-connected annotated regions, ≥5 % of the region overlapped, small = strictly < 100 voxels), the lenient any-overlap count for comparison, TP/FP/FN error map, voxel counts and physical volume `voxels × |det(A[:3,:3])|` (mm assumed).

## Statistics data (separate from images)

Research statistics are **not** part of the manifest. They are built read-only from `../data/**` by `scripts/build-research-data.mjs` into `src/data/research.generated.json` (git-ignored, regenerated on `dev`, `build` and `test`):

| Key | Source |
|---|---|
| `official`, `patients`, `sizeGroups`, `paired` | `final_eval_24`, `final_report_25` |
| `historical`, `hyperparameters` | `final_report_48` |
| `exploratory`, `nb29*` | `optimization_29/41/42/45` |
| `checks`, `discrepancies`, `unavailable` | computed: document claim vs saved file vs recomputation |
| `readOnlySourceFiles` | SHA-256 of every file read |

Patient identifiers in these tables are replaced by `T01…T30` (test) and `V01…V30` (validation). The mapping is written to `website/private/id_map.local.json` (git-ignored).
