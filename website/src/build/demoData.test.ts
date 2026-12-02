import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALLOWLIST_NAME, allowedPaths, DEMO_DIR, decoded, listFiles, NOTICE_PATH, readAllowlist, readNifti, sha256, verifyDemoData } from '../../scripts/demo-data.mjs';
import { isRestricted } from '../../scripts/restricted.mjs';
import { segmentationMetrics } from '../lib/metrics';
import { validateManifest } from '../lib/manifest';

/**
 * The public-demo data. These tests run from a clean checkout (demo-data/ is part of the repository) and check that what
 * is published is exactly what the allowlist says, that the files are well formed and aligned, and that the lossless
 * storage change kept every value (against the original export when it is present on this machine).
 */
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const originals = path.join(siteRoot, 'private', 'originals');

describe('demonstration data and its allowlist', () => {
  const { problems, summary, manifest } = verifyDemoData();
  it('every file is listed, with the listed size and SHA-256, and nothing else is present', () => {
    expect(problems).toEqual([]);
  });
  it('holds the eight cases and nothing else', () => {
    expect(summary.cases).toBe(8);
    expect(summary.files).toBe(77);
    const published = allowedPaths();
    for (const rel of ['DEMO-07/pred_metseg', 'DEMO-07/pred_m2ftrans', 'DEMO-08/pred_metseg']) {
      expect(published.has(`cases/${rel}.nii.gz`)).toBe(false);
    }
    expect(manifest.cases.map((c: { id: string }) => c.id)).toEqual(['DEMO-01', 'DEMO-02', 'DEMO-03', 'DEMO-04', 'DEMO-05', 'DEMO-06', 'DEMO-07', 'DEMO-08']);
    expect(manifest.cases.reduce((n: number, c: { modalities: unknown[] }) => n + c.modalities.length, 0)).toBe(32);
    expect(manifest.cases.reduce((n: number, c: { models: { path?: string }[] }) => n + c.models.filter((m) => m.path).length, 0)).toBe(36);
  });
  it('fits the free hosting limits with room to spare', () => {
    expect(summary.bytes).toBeLessThan(75 * 1024 * 1024);
    expect(summary.largest.bytes).toBeLessThan(3 * 1024 * 1024);
  });
  it('the manifest passes the viewer’s own validation and carries no internal paths or original identifiers', () => {
    expect(validateManifest(manifest).errors).toEqual([]);
    const text = readFileSync(path.join(DEMO_DIR, 'manifest.json'), 'utf8');
    expect(text).not.toMatch(/optimization_|BraTS|id_map|[A-Za-z]:\\|\/Users\//);
    expect(Object.keys(manifest).sort()).toEqual(['cases', 'generatedUtc', 'schemaVersion']);
  });
  it('the notice with the licence, citation and changes ships with the site', () => {
    const notice = readFileSync(path.join(siteRoot, 'public', NOTICE_PATH), 'utf8');
    for (const must of ['CC BY 4.0', 'https://doi.org/10.7937/6be1-r748', 'https://doi.org/10.1038/s41597-024-03021-9', 'https://creativecommons.org/licenses/by/4.0/', 'Changes made', '16-bit integers']) expect(notice).toContain(must);
    expect(readAllowlist()!.notice).toBe(NOTICE_PATH);
  });
  it('the About page carries the same attribution', () => {
    const about = readFileSync(path.join(siteRoot, 'src', 'pages', 'About.tsx'), 'utf8');
    for (const must of ['doi:10.7937/6be1-r748', 'doi:10.1038/s41597-024-03021-9', 'creativecommons.org/licenses/by/4.0', 'licenses/demo-data-notice.txt']) expect(about).toContain(must);
  });
});

describe('what the verifier rejects', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'demo-verify-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));
  const sample = 'cases/DEMO-01/annotation.nii.gz';
  const clone = (name: string) => {
    const dir = path.join(tmp, name);
    mkdirSync(path.join(dir, 'cases', 'DEMO-01'), { recursive: true });
    copyFileSync(path.join(DEMO_DIR, ALLOWLIST_NAME), path.join(dir, ALLOWLIST_NAME));
    copyFileSync(path.join(DEMO_DIR, sample), path.join(dir, sample));
    return dir;
  };
  it('a file that is not in the allowlist', () => {
    const dir = clone('extra');
    writeFileSync(path.join(dir, 'cases', 'DEMO-01', 'pred_extra.nii.gz'), 'x');
    expect(verifyDemoData(dir).problems.join('\n')).toMatch(/file not in the allowlist: cases\/DEMO-01\/pred_extra\.nii\.gz/);
  });
  it('a file whose bytes changed', () => {
    const dir = clone('changed');
    writeFileSync(path.join(dir, sample), Buffer.concat([readFileSync(path.join(dir, sample)), Buffer.from([0])]));
    expect(verifyDemoData(dir).problems.join('\n')).toMatch(/SHA-256 differs from the allowlist: cases\/DEMO-01\/annotation\.nii\.gz/);
  });
  it('a missing allowlist', () => {
    expect(verifyDemoData(path.join(tmp, 'nothing')).problems[0]).toMatch(/ALLOWLIST\.json is missing/);
  });
});

describe('allowlist semantics', () => {
  it('only exact paths are excepted from the scan restriction', () => {
    const allow = new Set(['data/demo/cases/DEMO-01/t1c.nii.gz']);
    expect(isRestricted('data/demo/cases/DEMO-01/t1c.nii.gz', allow)).toBe(false);
    expect(isRestricted('data/demo/cases/DEMO-01/t1n.nii.gz', allow)).toBe(true); // a neighbour
    expect(isRestricted('data/real/cases/DEMO-01/t1c.nii.gz', allow)).toBe(true);
    expect(isRestricted('private/id_map.local.json', allow)).toBe(true);
    expect(isRestricted('data/demo/cases/DEMO-01/t1c.nii.gz')).toBe(true); // without an allowlist nothing is excepted
    expect(['data/demo/manifest.json', 'a.nii.gz'].filter((f) => isRestricted(f))).toHaveLength(2); // safe as a filter callback
  });
  it('the allowlist names only files the viewer can use', () => {
    for (const p of allowedPaths()) expect(p).toMatch(/^(manifest\.json|cases\/DEMO-\d{2}\/[a-z0-9_]+\.nii\.gz)$/);
  });
});

describe('public-demo output is audited against the allowlist (scripts/check-dist.mjs --demo)', () => {
  const dist = mkdtempSync(path.join(os.tmpdir(), 'demo-dist-'));
  const script = path.join(siteRoot, 'scripts', 'check-dist.mjs');
  const audit = (mode: '--demo' | '') => {
    try { execFileSync(process.execPath, [script, ...(mode ? [mode] : []), dist], { encoding: 'utf8', stdio: 'pipe' }); return ''; } catch (e) { return String((e as { stderr?: string }).stderr); }
  };
  const put = (rel: string, text = 'x') => { const p = path.join(dist, rel); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); };
  beforeAll(() => {
    put('index.html', '<!doctype html><title>x</title>');
    put('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    put('assets/index-abc.js', 'console.log(1)');
    copyFileSync(path.join(siteRoot, 'public', NOTICE_PATH), (mkdirSync(path.join(dist, 'licenses'), { recursive: true }), path.join(dist, NOTICE_PATH)));
    for (const rel of listFiles(DEMO_DIR)) {
      if (rel === ALLOWLIST_NAME) continue;
      const to = path.join(dist, 'data', 'demo', rel);
      mkdirSync(path.dirname(to), { recursive: true });
      try { linkSync(path.join(DEMO_DIR, rel), to); } catch { copyFileSync(path.join(DEMO_DIR, rel), to); }
    }
  }, 120000);
  afterAll(() => rmSync(dist, { recursive: true, force: true }));

  it('passes for exactly the allowlisted files and rejects the same folder in a data-excluded build', () => {
    expect(audit('--demo')).toBe('');
    expect(audit('')).toMatch(/restricted/);
  });
  it('fails when a scan outside the allowlist is present', () => {
    put('data/demo/cases/DEMO-01/pred_other.nii.gz');
    expect(audit('--demo')).toMatch(/pred_other/);
    rmSync(path.join(dist, 'data/demo/cases/DEMO-01/pred_other.nii.gz'));
    put('data/real/cases/DEMO-01/t1c.nii.gz');
    expect(audit('--demo')).toMatch(/restricted/);
    rmSync(path.join(dist, 'data/real'), { recursive: true });
    put('assets/volume.nii.gz');
    expect(audit('--demo')).toMatch(/volume\.nii\.gz/);
    rmSync(path.join(dist, 'assets/volume.nii.gz'));
    expect(audit('--demo')).toBe('');
  });
  it('fails when an allowlisted file is missing or has changed', () => {
    const f = path.join(dist, 'data/demo/cases/DEMO-03/t2w.nii.gz');
    const bytes = readFileSync(f);
    rmSync(f);
    expect(audit('--demo')).toMatch(/missing from the build: data\/demo\/cases\/DEMO-03\/t2w\.nii\.gz/);
    writeFileSync(f, Buffer.concat([bytes, Buffer.from([1])])); // a new file, the original stays untouched
    expect(audit('--demo')).toMatch(/differs from the allowlist/);
    writeFileSync(f, bytes);
    expect(audit('--demo')).toBe('');
  });
  it('fails for files that are neither application assets nor allowlisted, and for id maps', () => {
    put('notes.txt');
    expect(audit('--demo')).toMatch(/outside the allowlist/);
    rmSync(path.join(dist, 'notes.txt'));
    put('private/id_map.local.json', '{}');
    expect(audit('--demo')).toMatch(/restricted/);
    rmSync(path.join(dist, 'private'), { recursive: true });
    expect(audit('--demo')).toBe('');
  });
});

describe.skipIf(!existsSync(originals))('lossless storage change, against the original export (this machine only)', () => {
  const manifest = JSON.parse(readFileSync(path.join(DEMO_DIR, 'manifest.json'), 'utf8')) as { cases: { id: string; annotation: { path: string }; modalities: { path: string }[]; models: { id: string; path?: string; target: 'whole' | 'core' | 'enhancing' | 'edema' }[] }[] };
  const read = (dir: string, rel: string) => readNifti(readFileSync(path.join(dir, rel)));

  it('every MRI intensity, label and prediction value is identical once scaling is applied, with the same grid and affine', () => {
    let files = 0;
    for (const rel of [...allowedPaths()].filter((p) => p.endsWith('.nii.gz'))) {
      const a = read(originals, rel), b = read(DEMO_DIR, rel);
      expect(b.info.dims, rel).toEqual(a.info.dims);
      expect(b.info.pixdim, rel).toEqual(a.info.pixdim);
      const ha = Buffer.from(a.hdr), hb = Buffer.from(b.hdr);
      ha.fill(0, 70, 74); hb.fill(0, 70, 74);
      expect(hb.equals(ha), `${rel} header (affine, orientation, scaling)`).toBe(true);
      const va = decoded(a), vb = decoded(b);
      expect(vb.length).toBe(va.length);
      let same = true;
      for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) { same = false; break; }
      expect(same, `${rel} voxel values`).toBe(true);
      files++;
    }
    expect(files).toBe(76);
  }, 300000);

  it('every Dice, IoU and error count computed from the published masks equals the one from the original masks', () => {
    let n = 0;
    for (const c of manifest.cases) {
      const ann = (dir: string) => read(dir, c.annotation.path);
      const [annA, annB] = [ann(originals), ann(DEMO_DIR)];
      const targets: Record<string, number[] | null> = { whole: null, core: [1, 3], enhancing: [3], edema: [2] };
      const truth = (v: ArrayLike<number>, t: string) => Uint8Array.from(v as ArrayLike<number>, (x) => (targets[t] ? (targets[t]!.includes(x) ? 1 : 0) : (x !== 0 ? 1 : 0)));
      for (const m of c.models.filter((x) => x.path)) {
        const dims = annA.info.dims as [number, number, number];
        const geom = (data: Uint8Array) => ({ dims, affine: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], data });
        const pa = Uint8Array.from(read(originals, m.path!).data as ArrayLike<number>), pb = Uint8Array.from(read(DEMO_DIR, m.path!).data as ArrayLike<number>);
        const ra = segmentationMetrics(geom(pa), geom(truth(annA.data!, m.target)));
        const rb = segmentationMetrics(geom(pb), geom(truth(annB.data!, m.target)));
        expect(rb, `${c.id} ${m.id}`).toEqual(ra);
        n++;
      }
    }
    expect(n).toBe(36);
  }, 300000);
});

describe('what is kept out of Git and out of a Vercel upload', () => {
  const lines = (f: string) => readFileSync(path.join(siteRoot, f), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  it('the local export, private folder and original files are ignored, and demo-data/ is not', () => {
    const git = lines('.gitignore'), vercel = lines('.vercelignore');
    for (const must of ['private/', 'public/data/real/', 'src/data/research.generated.json']) { expect(git).toContain(must); expect(vercel).toContain(must); }
    for (const l of [...git, ...vercel]) expect(l).not.toMatch(/demo-data/);
  });
  it('the build for Vercel is the public-demo build', () => {
    const pkg = JSON.parse(readFileSync(path.join(siteRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const cfg = JSON.parse(readFileSync(path.join(siteRoot, 'vercel.json'), 'utf8')) as { buildCommand: string };
    expect(cfg.buildCommand).toBe('npm run build:demo');
    expect(pkg.scripts['build:demo']).toMatch(/vite build --mode demo && node scripts\/check-dist\.mjs --demo/);
    expect(pkg.scripts.build).toMatch(/check-dist\.mjs$/); // the data-excluded build stays available and stricter
  });
  it('keeps Git from changing a single byte of the published data (line-ending conversion would break the hashes)', () => {
    const attrs = readFileSync(path.join(siteRoot, '.gitattributes'), 'utf8');
    expect(attrs).toMatch(/^demo-data\/\*\* -text/m);
    expect(attrs).toMatch(/\*\.nii\.gz binary/);
  });
});

describe('hash of the allowlist itself', () => {
  it('lists every file once, sorted with the manifest first', () => {
    const list = readAllowlist()!;
    const paths = list.files.map((f) => f.path);
    expect(paths[0]).toBe('manifest.json');
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.slice(1)).toEqual([...paths.slice(1)].sort());
    expect(sha256(readFileSync(path.join(DEMO_DIR, 'manifest.json')))).toBe(list.files[0].sha256);
  });
});
