# Running, building and publishing the site

Live site: <https://brainmets.vercel.app/> · Repository: <https://github.com/Dhyey-Patel28/brainmets>

The same code produces three arrangements. They differ only in which scans are present.

| | **Local viewer** | **Public demo** | **Data-excluded build** |
|---|---|---|---|
| Purpose | Work with the full local export on an authorized machine | The website on Vercel: eight published demonstration cases | A copy that carries no scans at all (zip, USB stick, any static host) |
| Scans served | Everything in `public/data/real/` (git-ignored) | Exactly the 77 files in `demo-data/ALLOWLIST.json` | None |
| Where the app reads them | `/data/real/` | `/data/demo/` | n/a (Explore explains that scans are not included) |
| Commands | `npm run dev`, or `npm run build` then `npm run preview` | `npm run build:demo`, `npm run dev:demo`, `npm run preview:demo` | `npm run build` |
| Audit | `scripts/check-dist.mjs` on the build | `scripts/check-dist.mjs --demo` | `scripts/check-dist.mjs` |
| Output | `dist/` has no scans | `dist/` = application + 77 allowlisted files (about 70.6 MiB) | `dist/` (about 2.9 MiB) |

Both development servers bind to `127.0.0.1`. The production build carries a Content-Security-Policy that limits requests to the page's own origin (`connect-src 'self' blob: data:`). Hosting the demo places the allowlisted files on the provider and serves them to visitors. The browser processes the received volumes locally.

## 1. Local viewer

Place the export (`manifest.json` plus `cases/`) in `website/public/data/real/` (git-ignored); keep the private archive in `website/private/` (also git-ignored). Then:

```powershell
cd website
npm ci            # first time only
npm run dev       # http://127.0.0.1:5173
```

or `npm run build` followed by `npm run preview` (http://127.0.0.1:4173). Only what is on screen is read: the selected patient's annotation, one MRI sequence, one prediction.

After a new export, `npm run optimize:data` stores the MRI losslessly as int16 (see "Changes made to the data").

## 2. Public demo

The demonstration data live in `demo-data/` and are the inputs to the proposed Git release:

```
demo-data/
  manifest.json          the eight cases (scan list, recorded case-level scores, notes)
  ALLOWLIST.json         every published file with its size and SHA-256
  cases/DEMO-01 ... DEMO-08/   four MRI sequences, annotation, prediction masks (.nii.gz)
public/licenses/demo-data-notice.txt     source, licence, citation and changes (shipped with the site)
```

`npm run build:demo` is `tsc`, `vite build --mode demo` and `scripts/check-dist.mjs --demo`.

* **Allowlist, not a blanket rule.** Outside the public-demo build every scan is still restricted. In the demo build `scripts/restricted.mjs` excepts only the exact paths in the allowlist, never a folder or a pattern. `data/real/`, `private/`, id maps, archives and weights stay restricted in every mode.
* **The build verifies the data first.** `scripts/demo-data.mjs` checks that `demo-data/` holds exactly the listed files with the listed size and SHA-256; that file names follow the allowed pattern; that every NIfTI file is single-file NIfTI-1 with no header extension, the description `BrainMets Explorer export`, no intensity scaling, 1 mm voxels, int16 for MRI and uint8 for masks, the grid in the manifest, and the same affine as its case's annotation; that labels are 0 to 3 and predictions are 0/1; and that the manifest names no internal path or original identifier. Any difference fails the build.
* **The audit checks the output.** `check-dist.mjs --demo` requires `dist/data/demo/` to equal the allowlist (set, size, SHA-256), allows no other file except `index.html`, `favicon.svg`, `assets/*` and `licenses/*`, requires the licence notice, and still scans every text file for patient-level rows, original identifiers and synthetic fixtures.
* **Changing a published file** means running `npm run demo:build` (it rebuilds `demo-data/` and the allowlist from a local export) and reviewing the change in Git. `npm run demo:verify` re-checks the folder; with `-- --against=private/originals` it also compares every file with the original export, voxel by voxel.
* **Clean checkout.** Nothing from `private/`, `public/data/real/` or the research repository is needed: `npm ci && npm run verify:demo` (type-check, tests, public-demo build, audit) works from a fresh clone.

The distribution includes Vite-generated dependency licences and the BSD notice from the NiiVue 0.69.0 source revision. Neither requires a network request at build time.

## 3. Data-excluded build

`npm run build` produces a build with no scans. Three independent layers keep restricted files out of `dist/`:

1. **Never copied.** Vite's copy of `public/` into `dist/` is off (`build.copyPublicDir: false`); a replacement (`safePublicCopy` in `vite.config.ts`) skips restricted paths before anything is written, so an interrupted build cannot leave scans behind.
2. **Swept at the end** of the build.
3. **Audited** by `scripts/check-dist.mjs` (also `npm run check:dist`), which fails on a scan (`.nii`, `.nii.gz`, `.dcm`), archive or weights file, `manifest.json`, id map, local-data folder (`data/real`, `data/demo`, `private`, `cases`), a file over 30 MB, original identifiers, patient-level rows or synthetic fixtures.

What counts as restricted is defined once in `scripts/restricted.mjs` and shared by all layers and by the tests (`src/build/distSafety.test.ts`, `src/build/demoData.test.ts`).

**Research numbers.** The site is built from `src/data/research.public.json`, an aggregate-only snapshot generated by `scripts/build-research-data.mjs` from the saved experiment artifacts (cohort-level values only). Patient-level tables go to `src/data/research.generated.json`, which is git-ignored and used only by tests and development pages. The research data under `../data` is only read.

## Data licence, attribution and changes

**Source.** PRETREAT-METSTOBRAIN-MASKS on The Cancer Imaging Archive (200 patients; T1, T1 post-contrast, T2, FLAIR and segmentations).

* Licence: the collection page lists the images, segmentations and clinical data under **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/).
* Data citation (must include the DOI): Ramakrishnan D., Jekel L., Chadha S., … Aboian M. (2023), *A Large Open Access Dataset of Brain Metastasis 3D Segmentations on MRI with Clinical and Imaging Feature Information (Version 1)*, The Cancer Imaging Archive, https://doi.org/10.7937/6be1-r748. Publication: Ramakrishnan D. et al., *Scientific Data* 11, 254 (2024), https://doi.org/10.1038/s41597-024-03021-9. TCIA's general reference (Clark K. et al., 2013, *Journal of Digital Imaging* 26(6), https://doi.org/10.1007/s10278-013-9622-7) is given in the notice.
* All three appear in `public/licenses/demo-data-notice.txt` and in the About page (accordion "Data source, licence and changes").

**Conditions that were read (2026-11-30) and how they are met**

| Condition | Source | Status |
|---|---|---|
| Give appropriate credit, link the licence, indicate changes | CC BY 4.0 deed | Done: About page and notice; changes listed below |
| Cite the data citation with its DOI whenever the data are used | TCIA Data Usage Policies and Restrictions | Done |
| Do not use the data to identify or contact participants, or to generate information (for example facial images) that could make identities ascertainable | TCIA policy | Nothing is generated; the scans are skull-stripped and carry pseudonymous names; no mapping or clinical table is published |
| No additional legal or technical restrictions on what the licence permits | CC BY 4.0 deed | No download restriction is added; the site simply has no download buttons |
| Commercial, scientific and educational use is allowed for CC BY collections | TCIA policy and disclaimer | Use here is educational |
| No warranty of accuracy or completeness | TCIA site disclaimer | Stated in the notice; not for clinical use |

**Changes made to the data** (also in the notice)

1. Eight patients selected (six validation, two training-partition patients) and renamed DEMO-01 to DEMO-08; the collection's other patients and its clinical spreadsheet are not included; the mapping to the collection's identifiers is kept private and never published.
2. Re-export with the project's reader (closest-canonical axis order, one grid per case, no resampling, cropping, interpolation or intensity rescaling) to single-file NIfTI-1; header text replaced by `BrainMets Explorer export`; no header extension.
3. **Lossless storage change.** The export wrote each MRI as float32 values that are all whole numbers; they are now stored as int16 (same values, no scaling) and every file is gzip level 9. Each published file was compared with its original: 76 files, 678,528,000 voxels, with identical dimensions, voxel size, affine and orientation fields and identical decoded values (stored value with the NIfTI slope and intercept applied; slope is 1 and intercept 0 in every file). Segmentation labels are unchanged. The case-level Dice and IoU computed from every published prediction (36) equal those computed from the original masks. The check is `npm run demo:verify -- --against=private/originals` and the test in `src/build/demoData.test.ts`.
4. Prediction masks from the models on the Results page were added (binary, same grid). They are not part of the collection and are not expert annotations.
5. In the manifest, the internal artifact path in each saved score's `source` was replaced by "Notebook NN case record".

**Publication review (December 2026)**

The [TCIA usage policy](https://www.cancerimagingarchive.net/data-usage-policies-and-restrictions/) covers websites giving direct access to TCIA data. Give the full collection citation and DOI, link the policy and require downstream users to do the same. The [DAC directory](https://wiki.cancerimagingarchive.net/pages/viewpage.action?pageId=22515655) asks qualifying operators to contact the helpdesk for listing and attribution assistance. No minimum subset size or separate pre-publication permission requirement is stated there. This exhibit serves files to visitors' browsers. Describe the eight-case subset to the [TCIA helpdesk](https://www.cancerimagingarchive.net/support/) for listing guidance.

| Research output | Verified source terms | Remaining question |
|---|---|---|
| HD-BM slim and normal, DEMO-07 and DEMO-08 | [Code](https://github.com/CCI-Bonn/HD-BM) is Apache-2.0. The [specific trained weights](https://doi.org/10.5281/zenodo.7024601) are CC BY 4.0 in the DOI metadata. | No restriction specific to redistributing a generated mask was identified. Cite the authors and weights. No checkpoint or upstream code is included. |
| Met-Seg, DEMO-07 and DEMO-08 | The [official repository](https://github.com/JonOttesen/Met-Seg) links its HRNet3D checkpoint. It has no detected repository licence or root licence file. | Both overlays are withheld. The published materials reviewed do not establish terms for redistribution of these inference masks. Clarify with the authors or the university rights reviewer. |
| M2FTrans, DEMO-07 only | The [code repository](https://github.com/Jun-Jie-Shi/M2FTrans) is MIT and links separately hosted pretrained weights. | The DEMO-07 overlay is withheld. No separate output-mask grant was verified for those weights. DEMO-08 has no M2FTrans file. Neither case ships an mmFormer mask. |

The dataset licence applies to the supplied images and expert segmentations. The eight-case manifest identifies training and validation partitions. The authors should confirm the university source copy, research/course publication authority, and external-model output terms before the files leave the approved environment, including a private repository or preview. Eastern Michigan University's [human-subjects policy reference](https://commons.emich.edu/asa_policy/6/) provides a university review route. A general policy does not decide this specific project.

## Hosting on Vercel Hobby (free) and GitHub

Static files and client-side rendering only: no functions, database, storage product, rewrites, crons or inference.

**Exact Vercel settings** (also in `vercel.json`, which overrides the dashboard)

| Setting | Value |
|---|---|
| Root Directory | `website` (the Git repository root is the parent folder) |
| Framework Preset | Vite |
| Install Command | `npm ci` |
| Build Command | `npm run build:demo` |
| Output Directory | `dist` |
| Node.js version | 24.x (use the same major in the package and the dashboard) |
| Environment variables | none |
| Optional products (Analytics, Speed Insights, storage, databases) | off |

**Clean addresses.** The app uses browser-history routing, so the pages are `/`, `/results` and `/about` and the viewer's state is in the query string (`case`, `mri`, `model`, `view`, `err`, `at`, `zoom`, `guide`). `vercel.json` rewrites exactly four addresses (`/results`, `/results/`, `/about`, `/about/`) to `/index.html`. There is deliberately no catch-all rewrite: a missing scan, a private path or a missing script returns a real 404 instead of the page. Old hash links (`/#/results`, `/#/?case=DEMO-02`) cannot be seen by a server, so the app rewrites them to the clean address when it starts (`src/lib/legacyUrl.ts`). The site is served from the domain root (`base: '/'`).

`vercel.json` sets long-lived cache headers (hashed scripts: immutable for a year; data: one day with stale-while-revalidate; `manifest.json`: always revalidated) and a few security headers. `.vercelignore` keeps `private/`, `public/data/real/` and the generated patient-level file out of any `vercel` CLI upload; `demo-data/` is deliberately not excluded because the build needs it.

**Sizes (public-demo build, measured)**

| | Files | Size |
|---|---|---|
| `dist/` in total | 102 | about 70.6 MiB |
| of which the 77 demonstration files | 77 | 67.7 MiB |
| Largest file | | 2.40 MiB (`data/demo/cases/DEMO-02/t1c.nii.gz`) |
| One patient (4 sequences, annotation, 3 to 5 predictions) | 8 to 10 | about 8 to 10 MiB |
| First view on Explore, cold | | 3.14 MB |
| Results or About only | | about 0.26 MB |

**Limits (read from the vendors' pages on 2026-11-30)**

* A personal, noncommercial coursework exhibit is consistent with [Vercel's terms](https://vercel.com/legal/terms). Use the owner's Hobby team, a personally owned private repo, an owner-authored release commit, and the assigned HTTPS `vercel.app` address. Hobby includes 100 GB/month Fast Data Transfer, 1 million CDN requests/month, 10 GB/month Fast Origin Transfer, and 10 GB of retained deployment storage. At quota, usage or service may pause. No paid upgrade or overage is required. Avoid trials, purchased domains, integrations and payment methods. [Hobby plan](https://vercel.com/docs/plans/hobby) · [Private Git restrictions](https://vercel.com/docs/deployments/troubleshoot-project-collaboration) · [Storage](https://vercel.com/docs/deployment-storage)
* Before importing the repo, opt out of optional model training in Team Settings → Data Preferences, and give the GitHub App access only to the selected repository. Disable including files outside the root directory during build. Use Vercel Authentication with All Deployments for approved preview material, and Standard Protection for public production after release clearance. [Data preferences](https://vercel.com/changelog/updates-to-terms-of-service-march-2026) · [Deployment protection](https://vercel.com/docs/deployment-protection)
* GitHub: a file over 100 MiB is blocked, and repositories should stay small (under 1 GB recommended). The largest file is 2.4 MB, so **Git LFS is not needed**.

**Estimated monthly bandwidth** (cold visitors, no browser caching, 1 GB = 1000 MB)

| Visitor | Data per visitor | 100 visitors | 500 | 1,000 |
|---|---|---|---|---|
| Results and About only | 0.26 MB | 0.03 GB | 0.13 GB | 0.26 GB |
| One look at Explore | 3.2 MB | 0.3 GB | 1.6 GB | 3.2 GB |
| Typical: that plus 3 more MRI volumes and 5 predictions | 9.6 MB | 1.0 GB | 4.8 GB | 9.6 GB |
| Thorough: all build files once | 74.1 MB | 7.41 GB | 37.05 GB | 74.1 GB |

For conservative capacity planning, one full build is approximately 74.1 decimal MB, or 74.1 GB for 1,000 cold visitors and 370.5 GB for 5,000. One complete traversal per visitor omits repeat requests, bots, preview traffic and other team usage. A fresh browser-cache hit saves visitor transfer. A CDN-cache hit still sends the volume to the visitor.

## Release checklist

1. `npm ci && npm run verify:demo` (clean clone).
2. `npm run demo:verify -- --against=private/originals` on the machine that holds the originals.
3. Confirm the open points above with the authors, TCIA and the university as needed.
4. Commit `demo-data/`, `public/licenses/demo-data-notice.txt`, `vercel.json`, `.vercelignore`, `.gitattributes` and the code. Never commit `private/`, `public/data/real/` or `src/data/research.generated.json`.
5. Import the repository in Vercel with the settings above.

## Clean install

A fresh clone needs Node 24.x and npm:

```powershell
cd website
npm ci
npm run verify:demo    # type-check, tests, public-demo build and audit
npm run verify         # the same with the data-excluded build
```

The research repository (`../data`) is not required: when it is absent, `scripts/build-research-data.mjs` keeps the committed aggregate snapshot and the patient-level tests skip. The tests that use the demonstration data run from the clone itself; the comparison with the original export runs only where `private/originals` exists.
