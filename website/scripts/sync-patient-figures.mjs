#!/usr/bin/env node
/**
 * OPT-IN, LOCAL-ONLY: copy saved qualitative figures that contain real patient MRI slices from the research
 * artifacts into website/public/private/figures/ so the Failures page can show them.
 *
 * Nothing is uploaded. The destination is git-ignored. Read-only on ../data. File names are anonymised using
 * website/private/id_map.local.json (written by build-research-data.mjs); NOTE the pixels of the figures
 * (titles inside the images) may still contain the original identifiers.
 *
 *   npm run sync:patient-figures -- --yes
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(here, '..');
const dataRoot = path.resolve(siteRoot, '..', 'data');
const idMapFile = path.join(siteRoot, 'private', 'id_map.local.json');

if (!process.argv.includes('--yes')) {
  console.log('This copies real patient figure images into website/public/private/figures/ (local, git-ignored).\nRe-run with --yes to confirm you are authorised to display them locally:\n  npm run sync:patient-figures -- --yes');
  process.exit(0);
}
if (!fs.existsSync(idMapFile)) { console.error('Run `npm run prepare:data` first (creates private/id_map.local.json).'); process.exit(1); }
const idMap = JSON.parse(fs.readFileSync(idMapFile, 'utf8'));
const out = path.join(siteRoot, 'public', 'private', 'figures');
fs.mkdirSync(out, { recursive: true });

const wanted = [];
const add = (rel, template, title) => {
  const m = rel.match(/BraTS-MET-\d{5}-\d{3}/);
  const anon = m ? idMap[m[0]] : null;
  if (!anon) return;
  wanted.push({ rel, file: template.replace('{id}', anon), title: title.replace('{id}', anon) });
};
const groups = [
  ['final_eval_24/figures', /^validation_four_models_BraTS-MET-\d{5}-\d{3}\.png$/, 'four_models_{id}.png', 'Four-model qualitative comparison, validation case {id}'],
  ['optimization_29/figures', /^BraTS-MET-\d{5}-\d{3}_diagnostic\.png$/, 'nb29_diagnostic_{id}.png', 'NB29 diagnostic of a zero-Dice validation case, {id}'],
];
for (const [dir, pattern, template, title] of groups) {
  const folder = path.join(dataRoot, dir);
  if (!fs.existsSync(folder)) continue;
  for (const name of fs.readdirSync(folder).sort()) {
    if (pattern.test(name)) add(`${dir}/${name}`, template, title);
  }
}

const index = [];
for (const w of wanted) {
  const src = path.join(dataRoot, w.rel);
  if (!fs.existsSync(src)) { console.warn(`missing: ${w.rel}`); continue; }
  fs.copyFileSync(src, path.join(out, w.file));
  index.push({ file: w.file, title: w.title });
}
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index, null, 2));
console.log(`Copied ${index.length} figure(s) to ${path.relative(siteRoot, out)} (local only, git-ignored).`);
