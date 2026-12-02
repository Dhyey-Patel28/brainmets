#!/usr/bin/env node
/**
 * Final audit of a finished build. The build itself keeps restricted files out of dist/ (the public-folder copy step skips
 * them), so this is a second, independent safeguard.
 *
 *   node scripts/check-dist.mjs [dist-folder]          data-excluded build: nothing that could be patient data may be present
 *   node scripts/check-dist.mjs --demo [dist-folder]   public-demo build: the output must match an explicit allowlist
 *
 * Both modes fail on scans, archives, weights, id maps, private manifests, patient-level research rows, development-only
 * synthetic fixtures, or files over 30 MB.
 *
 * Demo mode additionally requires that
 *   - dist/data/demo/ holds exactly the files in demo-data/ALLOWLIST.json, each with the listed size and SHA-256,
 *   - every other file in dist/ is an application asset from a short list of expected locations (index.html, favicon.svg,
 *     assets/, licenses/), and
 *   - the licence notice for the data is present.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allowedPaths, DEMO_URL_PREFIX, NOTICE_PATH, readAllowlist, sha256 } from './demo-data.mjs';
import { FORBIDDEN_TEXT, isAllowedParent, isRestricted } from './restricted.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const demo = args.includes('--demo');
const dist = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(here, '..', 'dist'));
if (!fs.existsSync(dist)) { console.error(`dist/ not found at ${dist}; run the build first`); process.exit(1); }

const allow = demo ? new Set([...allowedPaths()].map((p) => `${DEMO_URL_PREFIX}/${p}`)) : undefined;
const APP_ASSET = /^(index\.html|favicon\.svg|assets\/[^/]+|licenses\/[^/]+)$/;
const problems = [];
const seen = new Set();
let files = 0, bytes = 0, largest = { rel: '', size: 0 };
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(dist, p).split(path.sep).join('/');
    if (e.isDirectory()) { if (isRestricted(rel, allow) && !isAllowedParent(rel, allow)) problems.push(`restricted directory ${rel}/`); walk(p); continue; }
    files++; const size = fs.statSync(p).size; bytes += size; seen.add(rel);
    if (size > largest.size) largest = { rel, size };
    if (isRestricted(rel, allow)) problems.push(`restricted file ${rel}`);
    if (demo && !allow.has(rel) && !APP_ASSET.test(rel)) problems.push(`file outside the allowlist and the application assets: ${rel}`);
    if (/\.(js|mjs|html|css|json|map|txt|svg)$/i.test(e.name)) {
      const text = fs.readFileSync(p, 'utf8');
      for (const f of FORBIDDEN_TEXT) if (f.re.test(text)) problems.push(`${f.why} in ${rel}`);
    }
    if (size > 30 * 1024 * 1024) problems.push(`unexpectedly large file ${rel} (${(size / 1e6).toFixed(0)} MB)`);
  }
})(dist);

if (demo) {
  const list = readAllowlist();
  if (!list) problems.push('demo-data/ALLOWLIST.json is missing');
  else {
    for (const f of list.files) {
      const rel = `${DEMO_URL_PREFIX}/${f.path}`;
      if (!seen.has(rel)) { problems.push(`allowlisted file is missing from the build: ${rel}`); continue; }
      const b = fs.readFileSync(path.join(dist, rel));
      if (b.length !== f.bytes || sha256(b) !== f.sha256) problems.push(`${rel} differs from the allowlist (size or SHA-256)`);
    }
  }
  if (!seen.has(NOTICE_PATH)) problems.push(`the data licence notice is missing: ${NOTICE_PATH}`);
  if (!seen.has(`${DEMO_URL_PREFIX}/manifest.json`)) problems.push('the demonstration manifest is missing');
}

if (problems.length) { console.error('dist check FAILED:\n  ' + problems.join('\n  ')); process.exit(1); }
const mb = (n) => (n / 1048576).toFixed(2);
if (demo) {
  const dataFiles = [...seen].filter((r) => r.startsWith(`${DEMO_URL_PREFIX}/`)).length;
  console.log(`public-demo dist check passed: ${files} files, ${mb(bytes)} MiB (${dataFiles} demonstration files exactly as allowlisted); largest ${largest.rel} (${mb(largest.size)} MiB).`);
} else {
  console.log(`dist check passed: ${files} files, ${(bytes / 1e6).toFixed(1)} MB; no scans, manifests, patient-level rows or synthetic fixtures.`);
}
