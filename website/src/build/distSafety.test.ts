import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { build, resolveConfig, type Plugin } from 'vite';
import { isRestricted } from '../../scripts/restricted.mjs';
import { safePublicCopy } from '../../vite.config';

/**
 * Distribution safety. The distributable build (dist/) must never contain scans, private manifests, id maps, archives
 * or patient-level rows, and must never contain them even transiently: Vite's old behaviour was to copy public/ into
 * dist/ first and delete the patient folder at the end, so an interrupted build left scans behind.
 * These tests build a tiny project with the real plugin and a public folder that contains restricted files.
 */
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpDirs: string[] = [];
const tmp = (name: string) => { const d = mkdtempSync(path.join(os.tmpdir(), `brainmets-${name}-`)); tmpDirs.push(d); return d; };
afterAll(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

const put = (root: string, rel: string, text = 'x') => { const p = path.join(root, rel); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); };
const walk = (dir: string, base = dir): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')])) : []);

const ALLOWED = ['favicon.svg', 'robots.txt', 'data/other/readme.txt'];
const RESTRICTED = [
  'data/real/manifest.json', 'data/real/cases/DEMO-99/t1c.nii.gz', 'data/real/cases/DEMO-99/annotation.nii.gz',
  'private/id_map.local.json', 'private/export.zip', 'cases/DEMO-98/pred.nii', 'scan.dcm', 'weights.pt', 'manifest.json', 'src/data/research.generated.json',
];

/** A minimal project: one page, one script, and a public folder holding both harmless and restricted files. */
function project() {
  const root = tmp('project');
  put(root, 'index.html', '<!doctype html><html><body><script type="module" src="/main.js"></script></body></html>');
  put(root, 'main.js', 'document.title = "x";');
  for (const f of [...ALLOWED, ...RESTRICTED]) put(root, path.join('public', f));
  return { root, pub: path.join(root, 'public'), out: path.join(root, 'dist') };
}

async function runBuild(p: ReturnType<typeof project>, extra: Plugin[] = []) {
  await build({ root: p.root, configFile: false, logLevel: 'silent', plugins: [safePublicCopy(), ...extra], base: './', build: { outDir: p.out, emptyOutDir: true } });
}

describe('restricted path definition', () => {
  it('flags scans, archives, private manifests and local data folders', () => {
    for (const f of RESTRICTED) expect(isRestricted(f), f).toBe(true);
    for (const f of ['assets/index-abc.js', 'index.html', 'favicon.svg', 'data/other/readme.txt']) expect(isRestricted(f), f).toBe(false);
    expect(isRestricted('Data\\Real\\x.json')).toBe(true); // Windows separators, any case
  });
});

describe('the build never writes restricted files into dist/', () => {
  it('copies harmless public files and skips every restricted one', async () => {
    const p = project();
    await runBuild(p);
    const files = walk(p.out);
    for (const f of ALLOWED) expect(files, `${f} should be copied`).toContain(f);
    for (const f of RESTRICTED) expect(existsSync(path.join(p.out, f)), `${f} must not be in dist`).toBe(false);
    expect(files.filter(isRestricted)).toEqual([]);
  });

  it('no restricted file exists in dist/ at any build phase (not even before the final cleanup)', async () => {
    const p = project();
    const seen: string[][] = [];
    const spy: Plugin = {
      name: 'spy',
      apply: 'build',
      writeBundle: { order: 'post', handler() { seen.push(walk(p.out).filter(isRestricted)); } },
      closeBundle: { order: 'pre', handler() { seen.push(walk(p.out).filter(isRestricted)); } },
    };
    await runBuild(p, [spy]);
    expect(seen.length).toBe(2);
    expect(seen).toEqual([[], []]);
  });

  it('a build interrupted right after the public files were copied leaves no restricted file behind', async () => {
    const p = project();
    const crash: Plugin = { name: 'crash', apply: 'build', writeBundle: { order: 'post', handler() { throw new Error('simulated interruption'); } } };
    await expect(runBuild(p, [crash])).rejects.toThrow(/simulated interruption/);
    expect(existsSync(path.join(p.out, 'favicon.svg'))).toBe(true); // the copy did run...
    expect(walk(p.out).filter(isRestricted)).toEqual([]); // ...and still nothing restricted was written
  });

  it('removes restricted leftovers from an earlier unsafe build', async () => {
    const p = project();
    put(p.root, 'dist/data/real/cases/DEMO-01/t1c.nii.gz');
    put(p.root, 'dist/data/real/manifest.json');
    await build({ root: p.root, configFile: false, logLevel: 'silent', plugins: [safePublicCopy()], base: './', build: { outDir: p.out, emptyOutDir: false } });
    expect(walk(p.out).filter(isRestricted)).toEqual([]);
  });

  it('is wired into the real configuration (Vite public copy off, safe copy on)', async () => {
    const cfg = await resolveConfig({ configFile: path.join(siteRoot, 'vite.config.ts'), root: siteRoot, logLevel: 'silent' }, 'build');
    expect(cfg.build.copyPublicDir).toBe(false);
    expect(cfg.plugins.map((x) => x.name)).toContain('safe-public-copy');
  });
});

describe('final distribution audit (scripts/check-dist.mjs)', () => {
  const audit = (dir: string) => {
    try { return { code: 0, out: execFileSync(process.execPath, [path.join(siteRoot, 'scripts', 'check-dist.mjs'), dir], { encoding: 'utf8', stdio: 'pipe' }) }; }
    catch (e) { const x = e as { status: number; stderr: string }; return { code: x.status, out: x.stderr }; }
  };
  it('passes a clean build', () => {
    const d = tmp('clean');
    put(d, 'index.html', '<html></html>');
    put(d, 'assets/app.js', 'console.log("hi")');
    expect(audit(d).code).toBe(0);
  });
  it('fails when a scan, manifest, or id map is present', () => {
    for (const f of ['data/real/cases/A/t1c.nii.gz', 'x/manifest.json', 'private/id_map.local.json', 'a/b.nii']) {
      const d = tmp('bad');
      put(d, 'index.html', '<html></html>');
      put(d, f);
      const r = audit(d);
      expect(r.code, f).toBe(1);
      expect(r.out).toMatch(/restricted/);
    }
  });
  it('fails on pseudonymous patient-level rows, original identifiers and synthetic fixtures inside bundles', () => {
    const cases: [string, RegExp][] = [
      ['assets/a.js', /patient:"T07",dice:0.5/],
      ['assets/b.json', /"patient": "V12"/],
      ['assets/c.js', /BraTS-MET-00001-000/],
      ['assets/d.js', /Synthetic A \(over-segments\)/],
    ];
    const bodies = ['x={patient:"T07",dice:0.5}', '{"patient": "V12", "dice": 1}', 'id="BraTS-MET-00001-000"', 'name="Synthetic A (over-segments)"'];
    cases.forEach(([f], i) => {
      const d = tmp('text');
      put(d, 'index.html', '<html></html>');
      put(d, f, bodies[i]);
      const r = audit(d);
      expect(r.code, f).toBe(1);
      expect(r.out).toMatch(/pseudonymous|original patient|synthetic/);
    });
  });
});
