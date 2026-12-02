#!/usr/bin/env node
/**
 * Lossless size reduction of the local patient export (public/data/real, never committed or deployed by default).
 *
 * The exporter writes every MRI as float32, but the sequences hold whole numbers (0 to a few thousand), so the same values fit
 * exactly in int16: half the bytes to decompress, parse and upload to the GPU, and a smaller download. This script
 *   1. rewrites a float32 volume as int16 ONLY if every voxel is a whole number inside the int16 range (otherwise it is kept),
 *   2. recompresses every .nii.gz at gzip level 9,
 *   3. checks, voxel by voxel, that the new file holds exactly the same numbers and the same geometry, and refuses to
 *      replace the original if anything differs,
 *   4. keeps the first original of each file in private/originals/ (git-ignored) so the step can be undone.
 * Nothing is resampled, cropped, thresholded or rescaled. Run it again at any time: files already optimised are left alone.
 *
 *   node scripts/optimize-real-data.mjs [--dry-run] [--restore] [--dir=<export folder>]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const argDir = process.argv.find((a) => a.startsWith('--dir='))?.slice(6);
const DATA = argDir ? path.resolve(argDir) : path.join(root, 'public', 'data', 'real');
const BACKUP = argDir ? path.join(DATA, '..', 'originals-backup') : path.join(root, 'private', 'originals');
const dry = process.argv.includes('--dry-run');
const restore = process.argv.includes('--restore');

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/** Typed view of the voxel data of a NIfTI-1 byte array. */
function voxels(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (dv.getInt32(0, true) !== 348) throw new Error('not a little-endian NIfTI-1 file');
  const datatype = dv.getInt16(70, true);
  const off = dv.getFloat32(108, true);
  const slope = dv.getFloat32(112, true), inter = dv.getFloat32(116, true);
  const Ctor = { 2: Uint8Array, 4: Int16Array, 16: Float32Array, 512: Uint16Array }[datatype];
  if (!Ctor) throw new Error(`unsupported datatype ${datatype}`);
  const data = new Ctor(raw.buffer.slice(raw.byteOffset + off, raw.byteOffset + raw.byteLength));
  return { datatype, off, slope, inter, data };
}

function convert(raw) {
  const v = voxels(raw);
  const header = Buffer.from(raw.subarray(0, v.off));
  if (v.datatype !== 16) return { out: raw, changed: false }; // masks (uint8) and anything else keep their type
  if (!(v.slope === 1 || v.slope === 0) || v.inter !== 0) return { out: raw, changed: false }; // scaling present: keep as is
  const n = v.data.length;
  const i16 = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const x = v.data[i];
    if (x !== Math.round(x) || x < -32768 || x > 32767) return { out: raw, changed: false }; // not exactly representable
    i16[i] = x;
  }
  header.writeInt16LE(4, 70); // datatype int16
  header.writeInt16LE(16, 72); // bitpix
  return { out: Buffer.concat([header, Buffer.from(i16.buffer)]), changed: true };
}

/** The new file must hold the same numbers in the same grid. Throws if it does not. */
function verify(original, candidate, label) {
  const a = voxels(original), b = voxels(candidate);
  if (a.data.length !== b.data.length) throw new Error(`${label}: voxel count differs`);
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) throw new Error(`${label}: voxel ${i} differs (${a.data[i]} vs ${b.data[i]})`);
  // geometry and everything else in the 348-byte header, except datatype (70) and bitpix (72), must be identical
  const ha = Buffer.from(original.subarray(0, 348)), hb = Buffer.from(candidate.subarray(0, 348));
  ha.fill(0, 70, 74); hb.fill(0, 70, 74);
  if (!ha.equals(hb)) throw new Error(`${label}: header differs`);
  if (a.off !== b.off) throw new Error(`${label}: voxel offset differs`);
}

if (!fs.existsSync(DATA)) { console.log('No local export at public/data/real: nothing to do.'); process.exit(0); }

if (restore) {
  if (!fs.existsSync(BACKUP)) { console.log('No backup found in private/originals.'); process.exit(0); }
  for (const f of files(BACKUP)) { const rel = path.relative(BACKUP, f); fs.copyFileSync(f, path.join(DATA, rel)); console.log('restored', rel); }
  process.exit(0);
}

let before = 0, after = 0, converted = 0, kept = 0;
for (const file of files(DATA).filter((f) => f.endsWith('.nii.gz')).sort()) {
  const rel = path.relative(DATA, file).split(path.sep).join('/');
  const gz = fs.readFileSync(file);
  const raw = zlib.gunzipSync(gz);
  const { out, changed } = convert(raw);
  const packed = zlib.gzipSync(out, { level: 9 });
  before += gz.length;
  if (packed.length >= gz.length) { after += gz.length; kept++; continue; } // already as small: leave the file untouched
  verify(raw, zlib.gunzipSync(packed), rel);
  after += packed.length; if (changed) converted++;
  if (dry) continue;
  const backup = path.join(BACKUP, rel);
  if (!fs.existsSync(backup)) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(file, backup); }
  fs.writeFileSync(file + '.tmp', packed);
  fs.renameSync(file + '.tmp', file);
}
const mb = (x) => (x / 1048576).toFixed(1);
console.log(`${dry ? '[dry run] ' : ''}${files(DATA).filter((f) => f.endsWith('.nii.gz')).length} volumes: ${mb(before)} MB -> ${mb(after)} MB (${converted} rewritten as int16, ${kept} already optimal); every voxel and the geometry verified identical.`);
