/// <reference types="vitest/config" />
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { allowedPaths, DEMO_DIR, DEMO_URL_PREFIX, verifyDemoData } from './scripts/demo-data.mjs';
import { isRestricted } from './scripts/restricted.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REAL_DIR = path.join(here, 'public', 'data', 'real');
const TYPES: Record<string, string> = { '.json': 'application/json', '.gz': 'application/gzip', '.nii': 'application/octet-stream' };

/**
 * Production builds ship a strict Content-Security-Policy: every request must stay on this origin (or blob:/data:),
 * so scans cannot be sent to a third party even by a compromised dependency. (Not applied to `vite dev`, whose HMR
 * client needs inline scripts and a websocket.)
 */
const localOnlyCsp = (): Plugin => ({
  name: 'local-only-csp',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'",
    },
  }],
});

/** All files below `dir` as posix paths relative to it. */
function listFiles(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}

/**
 * Restricted data (patient scans, private manifests, id maps, archives) must never be written to dist/, not even
 * briefly. Vite's own public-folder copy is therefore switched off for builds and replaced by a copy that skips
 * restricted paths *before* anything is written. An interrupted build can then not leave scans behind, because they
 * were never copied. A sweep at the end and scripts/check-dist.mjs remain as independent safeguards.
 */
export const safePublicCopy = (opts: { allow?: Set<string> } = {}): Plugin => {
  let pub = '';
  let out = '';
  return {
    name: 'safe-public-copy',
    apply: 'build',
    config: () => ({ build: { copyPublicDir: false } }),
    configResolved(c) {
      pub = c.publicDir || '';
      out = path.resolve(c.root, c.build.outDir);
    },
    writeBundle: {
      order: 'pre',
      handler() {
        if (!pub) return;
        for (const rel of listFiles(pub)) {
          if (isRestricted(rel)) continue;
          const to = path.join(out, rel);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.copyFileSync(path.join(pub, rel), to);
        }
      },
    },
    closeBundle: {
      order: 'post',
      handler() {
        for (const rel of listFiles(out)) if (isRestricted(rel, opts.allow)) fs.rmSync(path.join(out, rel), { force: true });
      },
    },
  };
};

/**
 * The authorized local viewer: `vite preview` serves the local export from public/data/real through a
 * localhost-only middleware, so the production bundle still works on this machine while dist/ stays free of scans.
 */
const localPatientData = (): Plugin => {
  const serve = (req: { url?: string }, res: import('node:http').ServerResponse, next: () => void) => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0]);
    const m = url.match(/^\/data\/real\/(.+)$/);
    if (!m) return next();
    const file = path.resolve(REAL_DIR, m[1]);
    if (!file.startsWith(REAL_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
    res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
  };
  return {
    name: 'local-patient-data',
    configurePreviewServer(server) { server.middlewares.use(serve); },
  };
};

/** Dist paths of the verified demonstration files (the only scans the public-demo build may contain). */
const demoDistPaths = (): Set<string> => new Set([...allowedPaths()].map((p) => `${DEMO_URL_PREFIX}/${p}`));

/**
 * Public-demo build (`vite build --mode demo`): copies exactly the files listed in demo-data/ALLOWLIST.json to
 * dist/data/demo/ after checking them against the list (sizes, SHA-256, format, geometry). Any difference fails the build.
 */
export const publicDemoData = (dir = DEMO_DIR): Plugin => {
  let out = '';
  return {
    name: 'public-demo-data',
    apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    writeBundle: {
      handler() {
        const { problems } = verifyDemoData(dir);
        if (problems.length) throw new Error(`demo-data does not match its allowlist:\n  ${problems.slice(0, 12).join('\n  ')}`);
        for (const rel of allowedPaths(dir)) {
          const to = path.join(out, DEMO_URL_PREFIX, rel);
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.copyFileSync(path.join(dir, rel), to);
        }
      },
    },
  };
};

/** Development and preview servers in demo mode serve the same allowlisted files at the same address. */
const demoDataServer = (): Plugin => {
  const allowed = allowedPaths();
  const serve = (req: { url?: string }, res: import('node:http').ServerResponse, next: () => void) => {
    const url = decodeURIComponent((req.url ?? '').split('?')[0]);
    const m = url.match(new RegExp(`^/${DEMO_URL_PREFIX}/(.+)$`));
    if (!m || !allowed.has(m[1])) return next();
    const file = path.join(DEMO_DIR, m[1]);
    res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  };
  return { name: 'demo-data-server', configureServer(s) { s.middlewares.use(serve); }, configurePreviewServer(s) { s.middlewares.use(serve); } };
};

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), localOnlyCsp(), safePublicCopy({ allow: demo ? demoDistPaths() : undefined }), ...(demo ? [publicDemoData(), demoDataServer()] : [localPatientData()])],
    // Absolute base: pages live at clean addresses (/results, /about), so assets and data are always requested from the root.
    base: '/',
    server: { host: '127.0.0.1', port: 5173, strictPort: false },
    preview: { host: '127.0.0.1', port: 4173 },
    build: { chunkSizeWarningLimit: 2500, license: { fileName: 'licenses/bundled-software.txt' } },
    test: {
      environment: 'node',
      include: ['src/**/*.test.{ts,tsx}'],
      testTimeout: 120000,
    },
  };
});
