# Developer notes

Notebook numbers, internal hashes, verification tables, export instructions and test counts are kept out of the interface on purpose; they live here.

## Layout

```
src/pages/        Explore, Results, About (the whole user-facing site)
src/components/   ViewerPanel (NiiVue wrapper), Segmented (radio-group control), ResultCharts, AboutVisuals
src/lib/          metrics, components (regions), nifti, alignment, manifest, session (lazy loading), examples, slices,
                  keys (keyboard logic), parity (recorded vs recomputed scores), caseNotes, research (aggregate), researchFull
src/content/      team.ts: people, course, acknowledgments shown on About
src/data/         research.public.json (aggregate, tracked)  research.generated.json (patient-level, git-ignored)
src/legacy/       earlier dashboard pages, mounted only by `npm run dev` at /dev/<page>
src/synthetic/    synthetic phantom, used by automated tests and the development pages only
scripts/          build-research-data, restricted (shared definition), check-dist, demo-data (allowlist logic),
                  build-demo-data, verify-demo-data, optimize-real-data, sync-patient-figures
demo-data/        the published demonstration cases and ALLOWLIST.json (committed)
public/data/real/ local patient export (git-ignored, never in dist/)
public/licenses/  font licence and the demonstration-data notice
```

## Behaviour that matters

* **Routing and addresses.** `BrowserRouter` in `src/main.tsx`; pages are `/`, `/results`, `/about` and unknown paths go to `/`. Viewer state lives in the query string and is read with `useSearchParams`, so every view survives a refresh and works with Back and Forward. Old hash links are migrated once, before the router starts, by `cleanUrlFromHash` (`src/lib/legacyUrl.ts`, `history.replaceState`, so Back does not return to the hash form). Page title, canonical address and the Open Graph URL follow the page (`src/content/site.ts`, `src/App.tsx`). Vercel rewrites only the known page addresses to `index.html` (`vercel.json`); the tests in `src/routing.test.tsx` fail if a catch-all appears.

* **Lazy loading** (`lib/session.ts`): annotation on opening a case, one modality on demand, one prediction on demand. Each file is validated against the annotation's shape and affine (as `brainmets.data.load_aligned` does); a mismatch rejects that file, nothing is resampled. Predictions must be binary 0/1.
* **Request lifecycle.** Rules established after a review of the loading code (each was reproduced first and has a test):
  * *A slow earlier MRI request could revoke the volume of a newer selection.* `Explore` used to free "everything except my sequence" when its own request finished. The session now owns the rule: `selectModality(key)` records the newest choice, only the newest request frees the others, and freed blob URLs stay valid for a grace period (`revokeDelayMs`, 2 s) so a viewer that is still fetching one can finish. Tests overlap two requests in both completion orders and fail if the rule is removed.
  * *Pending work could create object URLs after `dispose()`.* Every step that resumes after an `await` now calls `assertOpen()` and throws `SessionClosedError`; `url()` refuses to allocate for a closed session; `Explore` ignores that error.
  * *A layer error survived a later successful load.* `ViewerPanel` now separates a permanent failure (no WebGL 2, context lost) from the last layer update, clears the latter on success, and ignores errors of updates that were overtaken (generation counter). A volume read after it was overtaken is kept only if it is still what the page asks for.
  * *Preparation failures were partly silent.* Annotation, MRI, prediction, overlay-URL and error-map failures are all surfaced in the affected panel with *Try again*. A failed read is not cached (annotation, MRI, prediction), while a prediction that was read but is invalid stays `rejected` with a reason.
  * Two panels cannot show different patients: every lazily loaded value is keyed to the case it was loaded for, and layers are only built for the current session.
* **Viewer** (`components/ViewerPanel.tsx`): the MRI layer is reloaded only when its URL changes; overlays are swapped individually. Two panels are synchronised with `broadcastTo` (slice, crosshair, 3D rotation and zoom) and a shared desired crosshair re-applied after any reload.
* **Data location.** `DATA_BASE` in `lib/session.ts` is `data/demo/` in the public-demo build (`--mode demo`) and `data/real/` otherwise. The tests that need scans read `demo-data/`, so they run from a clean clone.
* **Targets**: each model entry declares `target`. Met-Seg is `core`: it is scored against labels 1+3, the left panel shows the core-only annotation, and the page says so. Unavailable predictions (no `path`) are disabled in the model list, never scored, and a request for one falls back with a message.
* **Address as state**: `case`, `model`, `mri`, `view`, `err` (error map), `at` (voxel) and `zoom` are read from the address, so Results examples open on exactly the patient, sequence, slice and model they show. The preferred model survives patient changes whenever that patient has it.
* **Region coverage**: official definition (26-connected reference regions, ≥5 % of the region overlapped, small = under 100 voxels).
* **Keyboard**: logic is in `lib/keys.ts` (pure, unit-tested). Slice keys are handled on the viewer element only, never on `window`; segmented controls are radio groups with roving tabindex.
* **No synthetic data in the product**: development routes are imported only when `import.meta.env.DEV`; `check-dist.mjs` verifies the bundle holds no fixture strings.

## Commands

| Command | Does |
|---|---|
| `npm run dev` / `npm run preview` | servers on 127.0.0.1 (5173 / 4173) |
| `npm run build` | `tsc --noEmit`, vite build (restricted files never copied), `check-dist.mjs` |
| `npm run check:dist` | the distribution audit alone |
| `npm test` | regenerates the statistics from `../data` when present, then runs Vitest |
| `npm run verify` | type-check + tests + build |

## Tests

* metrics, regions, NIfTI, alignment, manifest and schema: identical / disjoint / partial / empty masks, IoU–Dice identity, mean-patient vs pooled Dice, OR-union, target label sets, error map; 6/18/26 connectivity, 99 vs 100 voxel threshold, exactly 5 % overlap; NIfTI round trips for RAS, LPS and oblique affines; shape, orientation and sub-voxel misalignment.
* session lifecycle (`session.test.ts`): files touched, caching, overlapping requests, grace period, dispose, retry after a failed read, rejected predictions, unavailable predictions.
* distribution safety (`src/build/distSafety.test.ts`): restricted paths never copied, none present at any build phase, interrupted build, stale leftovers swept, real config wiring, audit script exit codes.
* aggregate snapshot (`research.test.ts`): official numbers against the handoff document, 45 % relative vs 19.8-point difference, bootstrap 5,000 / seed 2026, no patient-level keys, labels or identifiers.
* keyboard (`keys.test.ts`), accessibility source checks (`a11y.test.tsx`: chart text alternatives, 12 px text floor).
* published export (`demo-data/`): 8 cases, 32 MRI volumes, 36 prediction masks, geometry aligned, labels valid, and **parity**: every recorded score with a published mask is compared with its recomputed score (`lib/parity.ts`: same target, same mask, native grid; otherwise "not comparable", never "passed"). The six scores with published overlays agree to 1e-6. Three additional recorded scores are retained for overlays withheld from distribution. Validation cases carry no recorded score, so none is claimed for them.
* case notes (`caseNotes.test.ts`, skipped without the export): every number in each one-line case note is re-derived from the real annotations and predictions.

## Research numbers

`scripts/build-research-data.mjs` reads `../data/**` read-only and writes two files: `src/data/research.public.json` (aggregate, distributable) and `src/data/research.generated.json` (patient-level, local). It performs ~117 checks (document claim vs saved file vs recomputation). All pass except one: NB29, NB41/42 and NB45 quote slightly different values for the same NB29 reference Dice (spread ≈ 7.4e-6, cause unknown, documented, not corrected).

**Bootstrap provenance.** The official report (Notebook 25, `final_report_25/report_manifest.json`) used **5,000 patient-level resamples with seed 2026**; the intervals shown on the site come from it. They are quoted, not regenerated here (point estimates and win/tie/loss counts are recomputed). Notebook 24 contains an optional bootstrap cell that describes 2,000 repeats; it is not the source of the reported intervals.

Other open notes: the "near-zero Dice" threshold is not recorded; baseline validation scores are on a resized grid and not comparable with native-grid test scores; the hyperparameter table does not record its grid; the fragments 11/32, 2/79, 13/8 and .001024 have no verified meaning and are not displayed.

## Architecture diagram: what it was checked against

The diagram on About (`AboutVisuals.tsx`, `ArchitectureDiagram`) was checked against Notebook 20 (`ResNet50UNetMultiTask`, fusion code), Notebook 24 (locked inference) and `brainmets/models.py` (`ResNet50UNet`):

| Item in the diagram | Source |
|---|---|
| Three inputs: FLAIR, T1c, T2 as three channels | NB20 and NB24: `MODALITIES = ('t2f','t1c','t2w')`, asserted against the checkpoint; the baselines read `('t2f',)` only. (The NB20 *file name* still says "t1c_flair"; the code reads three sequences.) |
| Axial 2D slices at 240 × 240 | NB20 `IMAGE_SIZE = 240`; slices stacked along the third axis in `predict_native` |
| ResNet50 encoder pretrained on ImageNet | `brainmets.models.ResNet50UNet`, `IMAGENET1K_V2`; NB10 (three-modality, warm start) records the same encoder |
| Stages 64 / 256 / 512 / 1024 / 2048 channels at ½ … 1/32 | `s0, s1, s2, s3, b` in `forward` |
| Only the last encoder stage is updated in the final stage | NB20: all encoder parameters frozen, then `encoder.layer4` unfrozen |
| Decoder: 5 blocks 256 / 128 / 96 / 64 / 32, skips from s3, s2, s1, s0, none for the last | `dec3, dec2, dec1, dec0, dec_final` |
| Three 1 × 1 heads: whole (`out`), `core_head`, `edema_head` on the 32-channel feature | NB20 `ResNet50UNetMultiTask` |
| Fusion: `0.75·p_whole + 0.25·(1 − (1 − p_core)(1 − p_edema))`, threshold 0.5 | NB20 `fused_whole_probs`, `AUX_BLEND = 0.25`; NB24 `THRESHOLD = 0.50` |
| Three outputs supervised in training | NB20 `multitask_loss`: weights 1, 0.75, 0.35 |

No activations, attention maps or confidence visualisations are drawn, and a test asserts that those words do not appear in the diagram.

## Data privacy

See [`DEPLOYMENT.md`](DEPLOYMENT.md). In short: scans and the manifest stay in `public/data/real/` (git-ignored); the build never copies restricted paths and audits its own output; the product imports only the aggregate research snapshot; the repository root also ignores `website/`.

## Editing content

* Team, institution, acknowledgments, shared project description: `src/content/team.ts` (only filled-in fields are shown).
* About text and references: `src/pages/About.tsx`; diagrams: `src/components/AboutVisuals.tsx`.
* Results text, findings and example choices: `src/pages/Results.tsx` (`EXAMPLES`).
* One-line case notes and their machine-checked claims: `src/lib/caseNotes.ts`.
* Model names, "what changed" lines, sequence explanations, label definitions: `src/lib/models.ts`.

## Visual system, guided views and help

* **Identity.** Warm ivory pages, Fraunces for headings and Inter for text (both bundled, SIL Open Font License 1.1; the licence text ships as `public/licenses/fonts-OFL.txt` and is linked from About). Fonts come from `@fontsource/fraunces` and `@fontsource/inter` (latin subset, regular/italic/semibold), so no request leaves the origin and the production CSP is unchanged. Scans always sit on dark wells (`--well`). Data colours (annotation amber, prediction teal, error-map colours) are fixed and never themed.
* **Display defaults** for the viewer (`DISPLAY` in `src/lib/guides.ts`), chosen by looking at the real MRI, not by changing any prediction: fills at 40 % opacity (the ring-enhancing texture of DEMO-02 stays readable through the fill; 35 % was not visibly different), crosshair off by default (Display → Crosshair brings it back), shared zoom 1.4× centred on the lesion (1.2× left the brain small in a wide panel; 1.4× keeps the whole brain in view), and "Reset zoom" / "Zoom in" always one click away. *Outlines instead of fill* now draws a real one-voxel contour mask (`edgeVoxels`, built on demand by `CaseSession`); the earlier NiiVue atlas-outline switch had no visible effect on our label overlays.
* **Guided views** are three deep links (`GUIDES`): compare models (DEMO-02, T1c, slice 41, voxel [104, 76, 40]), four MRI perspectives (same voxel, starts on T1, "Next sequence" steps T1 → T1c → T2 → FLAIR) and missed small regions (DEMO-03, T1c, slice 23, voxel [160, 80, 22], error map on, zoom 3). Tests check against the real export that the voxel is inside the annotation, that the DEMO-03 voxel is the representative of the 63-voxel region, that the multitask model misses it, and that the Dice values quoted in the story are the real ones.
* **Navigation.** The viewer goes where the address says whenever the *navigation key* changes (`navKey`: patient, `at`, `zoom`, and a counter bumped by every guide click). Fixed: choosing a guide for the patient already on screen did nothing, and coordinates or regions of the previous patient could be reused; now a new patient clears position, zoom, active region and filter, and the start voxel is resolved only from regions loaded for that patient (`resolveStart`). Scrolling slices never changes the key.
* **Help** is a handful of information buttons next to the control they explain (MRI sequences, annotation labels, models, Dice/IoU, region detection), each a short text or a tiny diagram: Enter/Space opens, Escape closes and returns focus, a click elsewhere closes. There is no global guide.
* **Educational illustrations** (About: task explorer, fusion simulator) are labelled as such. The fusion rule, `0.75 × whole + 0.25 × [1 − (1 − core)(1 − edema)]`, threshold 0.5, is unit-tested against an independent restatement, its algebra, and (when the research repository is next to the site) the text of Notebooks 20 and 24 (`src/lib/fusion.test.ts`).

## Framing of the views (and why one zoom number was wrong)

NiiVue fits the whole 240 × 240 × 155 grid to the panel and then applies pan and zoom: the visible window along each in-plane axis is `(grid range − pan) / zoom`. The anatomy fills very different shares of the grid in the three planes (a coronal or sagittal slice is only 155 slices tall), so a zoom that suited axial slices, centred on a lesion low in the head, cut the top off every coronal and sagittal slice.

* `lib/framing.ts` computes, as pure functions, the zoom and centre that show the **whole brain** in a given plane and panel shape: the bounding box of the voxels with signal (read from the volume NiiVue already holds, once per volume) is centred and fitted with a 10 % margin, never below 1× and never above 4×. `framing.test.ts` checks, on all eight real patients, three planes and four panel shapes, that the complete box is inside the visible window and fills the limiting direction.
* **Default = whole brain** in every plane, recomputed when the plane changes, so slice stepping never changes the framing. A localized zoom exists only as a deliberate *Focus lesion* (selected region, else the region nearest the crosshair; 4× for a small region, 2.5× otherwise), for the small-region guide (3×), for region jumps, and for an explicit `zoom=` in a link. Changing the plane returns to the whole brain.
* Synchronized location is unchanged: both panels share one crosshair voxel and the same framing rule, and the framing is purely a camera setting. No mask is resampled, smoothed or altered.
* The 3D view keeps NiiVue's whole-volume framing at 1.25× so the brain fills the panel without being cropped as it turns; *Reset view* restores rotation and scale.

## Region navigator

The annotated-region list states the result in words (*2 of 3 regions detected*, *0 of 1 small*), shows a coverage bar, and lists every region with its voxel count, the slice it jumps to, and *Detected* / *Missed* with the percentage of that region the model covers (so the 5 % rule is visible per region). The list scrolls inside a fixed height; filters carry counts. The bar counts regions, not voxels, and says so: it is not Dice.

## Display window of the MRI

NiiVue's default window (2nd to 98th percentile of the whole volume, background zeros included) washed out volumes whose tissue sits in a narrow high band (DEMO-05 T1c, coronal). The viewer now sets a fixed robust window once per loaded MRI: the 1st to 99.5th percentile of the voxels with signal (`intensityWindow`, histogram on a strided sample, no sorting). It changes only how the MRI is displayed. The scan data, the masks and every score are untouched. The viewer background is pure black, so the edge of the image grid is no longer visible as a lighter slab beside the brain.

## Layout rules (why the pages look aligned)

* Explore is a fluid, full-width workspace. Results and About use one grid: a margin column (heading, one short paragraph) beside a figure column; wide figures (architecture diagram, four-sequence strip, progression, split) use the full width; long text keeps a reading width (`ch`-based) inside its column. Limitations, Details and Team use the same columns, so every heading and table starts on the same two lines.
* Headings use `text-wrap: balance` and paragraphs `text-wrap: pretty`; there are no manual line breaks. Cards and popovers have a 12 px radius, fields, wells and thumbnails 8 px.
* Everything the visitor needs on Explore (headline, selectors, both viewers, slice slider, framing and error-map controls) fits a 1366 × 768 window without scrolling.
* Text inside a column (Limitations, accordion bodies, captions under figures, the architecture steps, which run in two columns) fills that column; only free-standing paragraphs keep a `ch` reading width. Each accordion section has one separator: a top border on every `details` and a bottom border on the last; the last row or paragraph inside a body has no border of its own.

## Brand mark and team

* The mark is `src/components/BrainMark.tsx` (navigation) and `public/favicon.svg` (browser tab): two symmetric hemispheres on a charcoal disc with an amber lesion outlined by a teal segmentation contour. It has no text and no gradient, and a test keeps the two drawings identical. The charcoal disc keeps it legible on light and dark browser themes.
* The About team section lists `TEAM` in order with the same role label and no ranking. Each GitHub link is a plain link with locally drawn icons (`src/components/Icons.tsx`); the page never requests avatars or profile data. The shared project description is `PROJECT_DESCRIPTION` in `src/content/team.ts`.
* The patient-split figure (`SplitDiagram`) takes its colours from `--split-train/-val/-test` on `.split-fig`; hovering or focusing a partition highlights its squares.


## Loading performance (measured, and what each part does)

Profile first: add `?perf` to the address (always on in `npm run dev`) and read `performance.getEntriesByType('measure')` in the console. Marks and measures: `app:render`, `viewer:attach-start`, `viewer:attached`, `viewer:applied:N` (a panel put N layers on screen), `fetch:*`, `gunzip:*`, `parse:annotation`, `process:annotation`, `niivue:read:*`, `niivue:updateGLVolume`, `niivue:addVolume`, `window:intensity`, `explore:applyTo`.

What the profile showed (RTX 3070 Ti laptop, localhost, so the network was never the limit; the time was main-thread work, about 2.8 s of long tasks in a 3.1 s load):

| Bottleneck | Measured | Change |
|---|---|---|
| Each viewer compiles its shaders on the main thread (`attachToCanvas`) | 360 to 720 ms each, and in `npm run dev` React StrictMode created **four** viewers instead of two | Viewers start one after another, a viewer removed before its turn never starts (StrictMode), the second waits for the first image, the WebGL test context is created once |
| `updateGLVolume` re-uploads every layer; it ran **23 times** for one patient (each add, each `setOpacity`, `setCornerOrientationText`, every crosshair move) | 1.1 s | Opacity and window are set on the image before it is added, corner labels are a constructor option, the crosshair move redraws only: 11 calls. Output is pixel-identical (checked) |
| Annotation processed before the MRI download even started | 130 ms (plus 8 M-voxel passes per derived mask using a `Set` lookup) | Downloads start together; the derived masks are built on first use with a lookup table |
| The same 36 MB MRI parsed once per panel | 140 to 300 ms and 36 MB each | One decoded image serves both panels |
| Everything (NiiVue included) in one 1.27 MB script | 450 KB gzip before the page could start | NiiVue is its own chunk (316 KB gzip) requested in parallel with the scan list; Results and About never load it |
| Nothing cached, nothing cancelled | 4.4 MB on every visit; 94.7 MB for 32 quick patient switches | Bounded in-memory cache (48 MB, least recently used), downloads cancelled when the patient changes, `vercel.json` cache headers |
| MRI stored as float32 although every value is a whole number | 36 MB decoded, 3.4 MB download | Lossless int16 + gzip level 9 (`npm run optimize:data`, verified voxel by voxel, original kept in `private/originals`): 18 MB decoded, 2.4 MB download |

Notes for maintainers (each has a test or a comment):

* **Calling `AbortController.abort()` on a controller whose request had already finished made the page retain about 110 MB per patient switch** (heap rose to 3.4 GB over 28 switches). It was bisected to that single call, with every other change reverted one at a time; the cause inside the browser was not found. `CaseSession.cancel()` therefore aborts only while a download is in flight.
* The 3D size used to be applied by luck of timing (an effect ran when the patient's geometry arrived, and only worked if the viewer already existed). It is now applied when a viewer becomes ready.
* A viewer that React had already removed must not wait in the start queue (it added 2.5 s in development).
* `vite` allows one command per project at a time; measuring two builds side by side needs a separate static server.

Lossless data step: `npm run optimize:data` (`--dry-run`, `--restore`, `--dir=<folder>`). It only rewrites a float32 volume as int16 when every voxel is a whole number in range, recompresses all `.nii.gz` at level 9, and refuses to replace a file unless the voxels and header geometry are identical.
