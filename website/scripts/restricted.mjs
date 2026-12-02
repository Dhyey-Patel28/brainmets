/**
 * What may never be copied into a distributable build (dist/). One definition shared by:
 *   - vite.config.ts   : the public-folder copy step (nothing restricted is ever written to dist/),
 *   - scripts/check-dist.mjs : the final audit of the finished build,
 *   - the build-safety tests.
 * Paths are relative to the folder being copied or audited, with forward slashes.
 */

/** Folders (relative to public/ or dist/) that hold the authorized local viewer's data. */
export const RESTRICTED_DIRS = ['data/real', 'data/demo', 'private', 'cases'];

/** Patient imaging, archives, model weights, and private manifests/maps, wherever they are. */
export const RESTRICTED_FILE = /\.(nii|nii\.gz|dcm|zip|npy|npz|pt|pth|h5|ckpt)$/i;
export const RESTRICTED_NAME = /^(manifest\.json|id_map.*|research\.generated\.json)$/i;

/**
 * `allowed` is an optional set of exact paths that are permitted although they would be restricted (the verified files of the
 * public-demo build, see scripts/demo-data.mjs). Nothing else is ever excepted: no folder, no pattern.
 */
export function isRestricted(relPath, allowed) {
  const rel = String(relPath).replace(/\\/g, '/').replace(/^\.?\//, '');
  if (allowed instanceof Set && allowed.has(rel)) return false;
  const lower = rel.toLowerCase();
  for (const d of RESTRICTED_DIRS) if (lower === d || lower.startsWith(`${d}/`)) return true;
  const name = lower.split('/').pop() ?? '';
  return RESTRICTED_FILE.test(name) || RESTRICTED_NAME.test(name);
}

/** True if a folder is a parent of an allowed path (it may exist even though the folder itself is restricted). */
export function isAllowedParent(relPath, allowed) {
  const rel = String(relPath).replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/$/, '');
  if (!(allowed instanceof Set)) return false;
  for (const p of allowed) if (p.startsWith(`${rel}/`)) return true;
  return false;
}

/** True if a directory itself is restricted (so its contents need not be listed). */
export function isRestrictedDir(relPath) {
  const rel = String(relPath).replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/$/, '').toLowerCase();
  return RESTRICTED_DIRS.some((d) => rel === d);
}

/** Text that must not appear in any shipped JS/HTML/CSS/JSON: original identifiers, pseudonymous patient rows, synthetic fixtures. */
export const FORBIDDEN_TEXT = [
  { re: /BraTS-MET-\d{5}/, why: 'original patient identifier' },
  { re: /["']?patient["']?\s*:\s*["'][TV]\d{2}["']/, why: 'pseudonymous patient-level record' },
  { re: /Synthetic A \(over-segments\)|SYNTHETIC DATA/, why: 'synthetic development fixture' },
];
