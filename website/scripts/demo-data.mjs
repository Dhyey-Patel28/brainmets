/**
 * The public demonstration data: eight pseudonymous cases that are allowed to ship in the public-demo build.
 *
 * Everything under demo-data/ is listed in demo-data/ALLOWLIST.json with its size and SHA-256. The public-demo build copies
 * exactly those files and nothing else, and the build audit (scripts/check-dist.mjs --demo) fails if the output differs from
 * the list. Changing a demonstration file therefore always means regenerating the list (`npm run demo:build`) and reviewing
 * the change; it cannot happen by accident.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEMO_DIR = path.join(siteRoot, 'demo-data');
export const ALLOWLIST_NAME = 'ALLOWLIST.json';
/** Where the public build serves the demonstration data from, relative to the site root. */
export const DEMO_URL_PREFIX = 'data/demo';
/** The text shipped with the data (licence, citation, changes). */
export const NOTICE_PATH = 'licenses/demo-data-notice.txt';

/** The only file names a demonstration folder may hold. */
export const PATH_RULE = /^(manifest\.json|cases\/DEMO-\d{2}\/(t1n|t1c|t2w|t2f|annotation|pred_[a-z0-9_]+)\.nii\.gz)$/;
export const EXPORT_DESCRIPTION = 'BrainMets Explorer export';
// The model-output redistribution terms for these three overlays are unresolved.
export const withheldOverlays = new Set([
  'cases/DEMO-07/pred_metseg.nii.gz',
  'cases/DEMO-07/pred_m2ftrans.nii.gz',
  'cases/DEMO-08/pred_metseg.nii.gz',
]);
const MRI_KEYS = new Set(['t1n', 't1c', 't2w', 't2f']);

export const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
export const posix = (p) => p.split(path.sep).join('/');

export function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [posix(path.relative(base, p))];
  });
}

export function readAllowlist(dir = DEMO_DIR) {
  const file = path.join(dir, ALLOWLIST_NAME);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Set of paths (relative to demo-data/) that may be published, or an empty set when there is no allowlist. */
export function allowedPaths(dir = DEMO_DIR) {
  const list = readAllowlist(dir);
  return new Set(list ? list.files.map((f) => f.path) : []);
}

/** Header and voxel data of a (possibly gzip) NIfTI-1 file, read without any dependency. */
export function readNifti(bytes) {
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? zlib.gunzipSync(bytes) : Buffer.from(bytes);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const datatype = dv.getInt16(70, true);
  const Ctor = { 2: Uint8Array, 4: Int16Array, 16: Float32Array }[datatype];
  const nx = dv.getInt16(42, true), ny = dv.getInt16(44, true), nz = dv.getInt16(46, true);
  const off = dv.getFloat32(108, true);
  const hdr = Buffer.from(raw.subarray(0, 348));
  const text = (a, b) => { const s = raw.subarray(a, b); const i = s.indexOf(0); return s.subarray(0, i < 0 ? s.length : i).toString('latin1'); };
  const info = {
    sizeofHdr: dv.getInt32(0, true), magic: text(344, 348), datatype, bitpix: dv.getInt16(72, true), dims: [nx, ny, nz], ndim: dv.getInt16(40, true),
    pixdim: [1, 2, 3].map((i) => dv.getFloat32(76 + 4 * i, true)), voxOffset: off, slope: dv.getFloat32(112, true), inter: dv.getFloat32(116, true),
    description: text(148, 228), auxFile: text(228, 252), intentName: text(328, 344), dbName: text(14, 32), extension: [...raw.subarray(348, 352)],
    qformCode: dv.getInt16(252, true), sformCode: dv.getInt16(254, true), rawLength: raw.length,
  };
  const data = Ctor ? new Ctor(raw.buffer.slice(raw.byteOffset + off, raw.byteOffset + raw.byteLength)) : null;
  return { info, hdr, data };
}

/** The numbers a viewer displays: stored values with the NIfTI scaling (slope 0 means "no scaling") applied. */
export const decoded = (n) => {
  const slope = n.info.slope === 0 ? 1 : n.info.slope;
  if (slope === 1 && n.info.inter === 0) return n.data;
  return Float64Array.from(n.data, (v) => v * slope + n.info.inter);
};

/**
 * Check a demonstration folder. Returns { problems, summary }; an empty problem list means the folder is exactly what
 * its allowlist says and every file is well formed (see the checks below).
 */
export function verifyDemoData(dir = DEMO_DIR) {
  const problems = [];
  const summary = { files: 0, bytes: 0, cases: 0, largest: { path: '', bytes: 0 } };
  const list = readAllowlist(dir);
  if (!list) return { problems: [`${ALLOWLIST_NAME} is missing in ${dir}`], summary };
  const listed = new Map();
  for (const f of list.files) {
    if (withheldOverlays.has(f.path)) problems.push(`overlay is excluded from publication: ${f.path}`);
    if (!PATH_RULE.test(f.path)) problems.push(`allowlist entry with an unexpected name: ${f.path}`);
    if (listed.has(f.path)) problems.push(`allowlist lists ${f.path} twice`);
    listed.set(f.path, f);
  }
  const present = new Set(listFiles(dir).filter((p) => p !== ALLOWLIST_NAME));
  for (const p of present) if (!listed.has(p)) problems.push(`file not in the allowlist: ${p}`);
  for (const p of listed.keys()) if (!present.has(p)) problems.push(`allowlisted file is missing: ${p}`);

  const loaded = new Map();
  for (const [p, f] of listed) {
    if (!present.has(p)) continue;
    const bytes = fs.readFileSync(path.join(dir, p));
    if (bytes.length !== f.bytes) problems.push(`size differs from the allowlist: ${p}`);
    if (sha256(bytes) !== f.sha256) problems.push(`SHA-256 differs from the allowlist: ${p}`);
    summary.files++; summary.bytes += bytes.length;
    if (bytes.length > summary.largest.bytes) summary.largest = { path: p, bytes: bytes.length };
    loaded.set(p, bytes);
  }

  // manifest: only what the viewer needs, nothing identifying
  const manifestBytes = loaded.get('manifest.json');
  let manifest = null;
  if (manifestBytes) {
    const text = manifestBytes.toString('utf8');
    try { manifest = JSON.parse(text); } catch { problems.push('manifest.json is not valid JSON'); }
    if (/BraTS-MET-\d{5}|optimization_\d+|id_map|\\\\Users|C:\\\\|\/Users\//i.test(text)) problems.push('manifest.json contains an original identifier or a local or internal path');
  }
  const referenced = new Set();
  if (manifest) {
    summary.cases = manifest.cases.length;
    for (const c of manifest.cases) {
      if (!/^DEMO-\d{2}$/.test(c.id)) problems.push(`case id is not a pseudonym: ${c.id}`);
      if (c.origin !== 'research') problems.push(`${c.id}: unexpected origin ${c.origin}`);
      const files = [...c.modalities.map((m) => m.path), c.annotation.path, ...c.models.filter((m) => m.path).map((m) => m.path)];
      for (const f of files) { referenced.add(f); if (!listed.has(f)) problems.push(`${c.id}: ${f} is referenced but not allowlisted`); }
      const ann = loaded.get(c.annotation.path) && readNifti(loaded.get(c.annotation.path));
      for (const f of files) {
        const bytes = loaded.get(f); if (!bytes) continue;
        let n;
        try { n = readNifti(bytes); } catch (e) { problems.push(`${f}: cannot be read (${e.message})`); continue; }
        const { info } = n;
        const isMri = MRI_KEYS.has(path.basename(f).replace('.nii.gz', ''));
        const label = f;
        if (info.sizeofHdr !== 348 || info.magic !== 'n+1') problems.push(`${label}: not a single-file NIfTI-1`);
        if (info.extension.some((b) => b !== 0)) problems.push(`${label}: has header extension data`);
        if (info.description !== EXPORT_DESCRIPTION) problems.push(`${label}: description is "${info.description}"`);
        if (info.auxFile || info.intentName || info.dbName) problems.push(`${label}: has aux_file, intent_name or db_name text`);
        if (info.datatype !== (isMri ? 4 : 2)) problems.push(`${label}: datatype ${info.datatype} (expected ${isMri ? 'int16' : 'uint8'})`);
        if (info.dims.join() !== c.shape.join()) problems.push(`${label}: dimensions ${info.dims} differ from the manifest`);
        if (info.pixdim.some((v) => v !== 1)) problems.push(`${label}: voxel size is not 1 mm`);
        if (info.voxOffset !== 352 || info.rawLength !== 352 + info.dims[0] * info.dims[1] * info.dims[2] * (info.bitpix / 8)) problems.push(`${label}: unexpected layout`);
        if (!(info.slope === 1 || info.slope === 0) || info.inter !== 0) problems.push(`${label}: has intensity scaling`);
        if (ann && !n.hdr.subarray(252, 344).equals(ann.hdr.subarray(252, 344))) problems.push(`${label}: affine differs from the annotation of ${c.id}`);
        if (f === c.annotation.path) { for (let i = 0; i < n.data.length; i++) if (n.data[i] > 3) { problems.push(`${label}: label ${n.data[i]}`); break; } }
        else if (!isMri) { for (let i = 0; i < n.data.length; i++) if (n.data[i] > 1) { problems.push(`${label}: prediction value ${n.data[i]}`); break; } }
      }
    }
  }
  for (const p of listed.keys()) if (p !== 'manifest.json' && !referenced.has(p)) problems.push(`allowlisted file is not used by any case: ${p}`);
  return { problems, summary, manifest };
}
