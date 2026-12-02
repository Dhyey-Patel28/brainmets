# BrainMets

**Live interactive website: [brainmets.vercel.app](https://brainmets.vercel.app/)** · Source: [github.com/Dhyey-Patel28/brainmets](https://github.com/Dhyey-Patel28/brainmets)

The pages have clean addresses: [Explore](https://brainmets.vercel.app/), [Results](https://brainmets.vercel.app/results) and [About](https://brainmets.vercel.app/about). The viewer's state is in the query string, for example `/?case=DEMO-02&mri=t1c&model=proposed&view=coronal&err=1`, so any view can be shared or refreshed. Older links of the form `/#/results` still work: they are rewritten to the clean address when they are opened.

An interactive exhibit for the brain metastasis segmentation project. Three pages:

* **Explore** (landing page): real MRI, the expert annotation beside a chosen model's prediction, side by side and synchronized.
* **Results**: the held-out test results as three findings, with real examples that open in Explore.
* **About**: a visual walk through the problem, the data, the models, the architecture, the evaluation and the limits.

React · TypeScript · Vite · [NiiVue](https://github.com/niivue/niivue). Typefaces Fraunces and Inter are bundled locally under the SIL Open Font License (`public/licenses/fonts-OFL.txt`). The viewer decodes scans in the browser. The public demo serves the eight curated cases from the website, and the authorized local viewer reads its export from localhost. Neither viewer sends the scans to an inference service.

## Three ways to run it

| | Local viewer | Public demo | Data-excluded build |
|---|---|---|---|
| Scans | The full local export in `public/data/real/` (git-ignored) | The eight allowlisted cases in `demo-data/` | None |
| Use it for | Presenting and exploring on an authorized machine | The website on Vercel | A copy that carries no scans |
| Command | `npm run dev`, or `npm run build` + `npm run preview` | `npm run build:demo` (`dev:demo`, `preview:demo`) | `npm run build` |

Details, the data licence and attribution, and the Vercel settings: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

```powershell
cd website
npm ci                # first time
npm run dev           # http://127.0.0.1:5173  (local viewer)
npm run dev:demo      # the public demo with the published cases
```

```powershell
npm run build:demo    # type-check, bundle, audit dist/ against the allowlist
npm run verify:demo   # type-check + tests + public-demo build
npm run build         # the data-excluded build
npm run verify        # type-check + tests + data-excluded build
```

Both servers bind to `127.0.0.1` only. A fresh clone needs only Node 24.x; the research repository and the local export are optional (the tests that need them skip).

## Where the scans live

The published demonstration cases are in `demo-data/` (committed, listed with SHA-256 in `demo-data/ALLOWLIST.json`). They are derived from the PRETREAT-METSTOBRAIN-MASKS collection on The Cancer Imaging Archive (CC BY 4.0); the citation, DOI, licence link and the changes made are in `public/licenses/demo-data-notice.txt` and on the About page. The full local export stays in `public/data/real/`, which is git-ignored and never copied into `dist/`. The public-demo build copies only the allowlisted files, and `scripts/check-dist.mjs --demo` fails the build if the output differs from the list.

## What loads when

Only what is on screen is read. Opening a patient reads its annotation; choosing an MRI sequence reads that one volume (decompressed once, shared by both panels); choosing a model reads that one prediction. Switching models swaps only the overlay and never reloads the MRI. Error maps are built only when switched on. A failed read shows a message with *Try again*.

The page and its controls appear first; the viewer library (its own script, about 0.3 MB gzip) and the scan list download in parallel, and the first viewer shows its image before the second one starts. A patient costs about 2.5 MB to open (one MRI, the annotation, one prediction). Files just read are kept in a bounded in-memory cache (48 MB), downloads for a patient you have left are cancelled, and `vercel.json` sets long-lived cache headers for the hashed scripts and one-day headers for data. `npm run optimize:data` shrinks a local export losslessly (int16 instead of float32, verified voxel by voxel). Measurements and the hosting limits are in `docs/DEPLOYMENT.md` and `docs/DEVELOPER.md`.

## Keyboard

Focus a viewer (click it or Tab to it): **↑ ↓ ← → / Page Up / Page Down** change the slice, **Shift** steps by five, **Home / End** jump to the ends, **[ and ]** move between annotated regions. The segmented controls (MRI, view, model) are single tab stops; arrow keys, Home and End move within them. The slice slider and the other controls keep their native keys.

## Documentation

* [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md): the two arrangements, restricted data, sharing options, clean install.
* [`docs/DEVELOPER.md`](docs/DEVELOPER.md): architecture, lifecycle rules, tests, verification of the research numbers and of the architecture diagram.
* [`docs/DATA_SCHEMA.md`](docs/DATA_SCHEMA.md), [`docs/EXPORT_SPEC.md`](docs/EXPORT_SPEC.md), [`schema/case-manifest.schema.json`](schema/case-manifest.schema.json): the export format.
* About page content that needs your input (team, course, acknowledgments): [`src/content/team.ts`](src/content/team.ts).
