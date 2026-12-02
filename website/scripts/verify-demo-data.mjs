#!/usr/bin/env node
/**
 * Verify demo-data/ against its allowlist and, optionally, against the original (unoptimised) export.
 *
 *   node scripts/verify-demo-data.mjs [--against=<folder with the original .nii.gz files, same layout>]
 *
 * With --against, every published file is compared with its original: same dimensions, same voxel size, same header
 * (affine, orientation codes) apart from the storage type, and the same decoded values at every voxel (stored values with
 * the NIfTI slope and intercept applied), for the MRI volumes and for the label and prediction masks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { allowedPaths, DEMO_DIR, decoded, readNifti, verifyDemoData } from './demo-data.mjs';

const against = process.argv.find((a) => a.startsWith('--against='))?.slice(10);
const { problems, summary } = verifyDemoData();
console.log(`allowlist and file checks: ${summary.files} files, ${summary.cases} cases, ${(summary.bytes / 1048576).toFixed(1)} MiB, largest ${summary.largest.path} (${(summary.largest.bytes / 1048576).toFixed(2)} MiB)`);

let compared = 0, voxels = 0, changedType = 0;
if (against) {
  const dir = path.resolve(against);
  for (const rel of [...allowedPaths()].filter((p) => p.endsWith('.nii.gz')).sort()) {
    const original = path.join(dir, rel);
    if (!fs.existsSync(original)) { problems.push(`no original for ${rel} in ${dir}`); continue; }
    const a = readNifti(fs.readFileSync(original)), b = readNifti(fs.readFileSync(path.join(DEMO_DIR, rel)));
    compared++;
    if (a.info.dims.join() !== b.info.dims.join()) problems.push(`${rel}: dimensions differ`);
    if (a.info.pixdim.join() !== b.info.pixdim.join()) problems.push(`${rel}: voxel size differs`);
    const ha = Buffer.from(a.hdr), hb = Buffer.from(b.hdr);
    ha.fill(0, 70, 74); hb.fill(0, 70, 74); // datatype and bitpix are the only fields allowed to change
    if (!ha.equals(hb)) problems.push(`${rel}: header (affine, orientation, scaling) differs`);
    if (a.info.datatype !== b.info.datatype) changedType++;
    const va = decoded(a), vb = decoded(b);
    if (va.length !== vb.length) { problems.push(`${rel}: voxel count differs`); continue; }
    for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) { problems.push(`${rel}: voxel ${i} differs (${va[i]} vs ${vb[i]})`); break; }
    voxels += va.length;
  }
  console.log(`compared with the originals: ${compared} files, ${voxels.toLocaleString('en-US')} voxels, ${changedType} stored as a different type (int16 instead of float32)`);
}

if (problems.length) { console.error(`FAILED:\n  ${problems.join('\n  ')}`); process.exit(1); }
console.log('demo-data verified.');
