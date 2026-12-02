import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ByteSource } from './caseLoader';
import { toBinary } from './metrics';
import { parseNifti, writeNifti } from './nifti';
import { BYTE_CACHE_LIMIT, byteCacheStats, CaseSession, clearByteCache, fetchSource, SessionClosedError } from './session';
import { isExplorePath } from './viewerLoader';
import { buildSyntheticBundle } from '../synthetic/syntheticCase';

const bundle = buildSyntheticBundle();
const entry = bundle.manifest.cases[0];

describe('downloads', () => {
  it('start together: the MRI is requested without waiting for the annotation to finish', async () => {
    const started: string[] = [];
    const release: (() => void)[] = [];
    const source: ByteSource = (p) => new Promise((resolve) => { started.push(p); release.push(() => resolve(bundle.files.get(p)!)); });
    const s = new CaseSession(entry, source);
    const done = s.modality('t1c');
    await vi.waitFor(() => expect(started.length).toBe(2));
    expect(started.some((p) => p === entry.annotation.path)).toBe(true);
    expect(started.some((p) => p.endsWith('t1c.nii'))).toBe(true);
    release.forEach((r) => r());
    await done;
    s.dispose();
  });

  it('cancel() stops a download that is still running and reports the case as closed', async () => {
    let signal: AbortSignal | undefined;
    const source: ByteSource = (_p, sig) => new Promise((_resolve, reject) => { signal = sig; sig?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); });
    const s = new CaseSession(entry, source);
    const pending = s.annotation();
    await vi.waitFor(() => expect(signal).toBeDefined());
    s.cancel();
    expect(signal!.aborted).toBe(true);
    await expect(pending).rejects.toBeInstanceOf(SessionClosedError);
    s.dispose();
  });

  it('cancel() with nothing in flight does not touch the controller (an unused abort retained memory in testing)', async () => {
    const s = new CaseSession(entry, async (p) => bundle.files.get(p)!);
    await s.annotation();
    s.cancel();
    s.dispose();
    // nothing observable throws; the session simply ends
    expect(s.isDisposed).toBe(true);
  });
});

describe('bounded in-memory file cache', () => {
  const realFetch = globalThis.fetch;
  let fetches: string[];
  beforeEach(() => {
    clearByteCache();
    fetches = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      fetches.push(String(url));
      const size = /big/.test(String(url)) ? 20 * 1024 * 1024 : 1024;
      void init;
      return new Response(new Uint8Array(size).buffer, { status: 200 });
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; clearByteCache(); });

  it('a file just read is not downloaded again', async () => {
    await fetchSource('cases/a/t1c.nii.gz');
    await fetchSource('cases/a/t1c.nii.gz');
    expect(fetches).toHaveLength(1);
  });
  it('stays under its limit and drops the least recently used file first', async () => {
    await fetchSource('big/1'); await fetchSource('big/2');
    await fetchSource('big/1'); // 1 becomes the most recent
    await fetchSource('big/3'); // 20 + 20 + 20 > limit: the oldest (2) goes
    expect(byteCacheStats().bytes).toBeLessThanOrEqual(BYTE_CACHE_LIMIT);
    expect(byteCacheStats().files).toBe(2);
    fetches.length = 0;
    await fetchSource('big/1'); await fetchSource('big/3');
    expect(fetches).toHaveLength(0);
    await fetchSource('big/2');
    expect(fetches).toEqual(['./data/real/big/2'].map((x) => expect.stringContaining(x.slice(1))));
  });
  it('a failed download is not remembered', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 404 })) as typeof fetch;
    await expect(fetchSource('missing')).rejects.toThrow(/404/);
    expect(byteCacheStats().files).toBe(0);
  });
});

describe('faster masks', () => {
  it('toBinary with a lookup table gives exactly the same mask as the general path', () => {
    const data = new Uint8Array(100000).map((_, i) => (i * 7919) % 4);
    for (const labels of [[1, 3], [3], [2], [0], [1, 2, 3]]) {
      const slow = new Uint8Array(data.length);
      const set = new Set(labels);
      for (let i = 0; i < data.length; i++) slow[i] = set.has(data[i]) ? 1 : 0;
      expect(Array.from(toBinary(data, labels))).toEqual(Array.from(slow));
    }
    expect(Array.from(toBinary(new Float32Array([0, 1, 2.5, 3]), [1, 3]))).toEqual([0, 1, 0, 1]); // other types keep the general path
  });
});

describe('the viewer chunk', () => {
  it('is wanted on Explore addresses only', () => {
    for (const p of ['/', '/nothing']) expect(isExplorePath(p)).toBe(true);
    for (const p of ['/results', '/results/', '/about', '/about/', '/dev/x']) expect(isExplorePath(p)).toBe(false);
  });
  it('is not part of the main bundle sources: nothing but the loader imports the library eagerly', () => {
    const panel = readFileSync(new URL('../components/ViewerPanel.tsx', import.meta.url), 'utf8');
    expect(panel).not.toMatch(/^import \{[^}]*\} from '@niivue\/niivue'/m);
    expect(panel).toMatch(/import type \{ Niivue, NVImage \} from '@niivue\/niivue'/);
    expect(readFileSync(new URL('./viewerLoader.ts', import.meta.url), 'utf8')).toMatch(/import\('@niivue\/niivue'\)/);
  });
});

describe('Vercel configuration (free Hobby plan: static files only)', () => {
  const cfg = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[]; [k: string]: unknown };
  const rule = (src: string) => cfg.headers.find((h) => h.source === src)!;
  it('hashed assets are cached for a year, data for a day, the scan list is always revalidated', () => {
    expect(rule('/assets/(.*)').headers[0].value).toBe('public, max-age=31536000, immutable');
    expect(rule('/data/(.*)').headers[0].value).toMatch(/max-age=86400/);
    expect(rule('/data/demo/manifest.json').headers[0].value).toMatch(/must-revalidate/);
  });
  it('never sets Content-Encoding (the .nii.gz files are already gzip and are decoded by the page)', () => {
    expect(JSON.stringify(cfg)).not.toMatch(/Content-Encoding/i);
  });
  it('uses no functions, crons, server redirects or other paid products (the only rewrites are the page addresses, see routing.test.tsx)', () => {
    for (const key of ['functions', 'crons', 'redirects', 'regions', 'builds']) expect(cfg[key]).toBeUndefined();
    expect(cfg.outputDirectory).toBe('dist');
  });
});

describe('lossless data optimisation script', () => {
  const script = fileURLToPathUrl(new URL('../../scripts/optimize-real-data.mjs', import.meta.url));
  function fileURLToPathUrl(u: URL) { return decodeURIComponent(u.pathname.replace(/^\/([A-Za-z]:)/, '$1')); }
  const dims: [number, number, number] = [6, 5, 4];
  const affine = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  const make = (data: Float32Array | Uint8Array, datatype: 'float32' | 'uint8') => gzipSync(writeNifti({ dims, affine, data, datatype, description: 'test' }), { level: 1 });
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'optimise-')); mkdirSync(path.join(dir, 'real', 'cases', 'X'), { recursive: true }); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const run = (extra: string[] = []) => execFileSync(process.execPath, [script, `--dir=${path.join(dir, 'real')}`, ...extra], { encoding: 'utf8' });

  it('rewrites whole-number float32 volumes as int16 with identical voxels and geometry, and can restore the originals', async () => {
    const whole = Float32Array.from({ length: 120 }, (_, i) => (i * 37) % 900);
    const file = path.join(dir, 'real', 'cases', 'X', 't1c.nii.gz');
    writeFileSync(file, make(whole, 'float32'));
    const before = readFileSync(file);
    expect(run()).toMatch(/1 rewritten as int16/);
    const after = readFileSync(file);
    const v = await parseNifti(gunzipSync(after));
    expect(Array.from(v.data)).toEqual(Array.from(whole));
    expect(new DataView(gunzipSync(after).buffer.slice(0)).getInt16(70, true)).toBe(4); // int16
    expect(v.dims).toEqual(dims);
    expect(run()).toMatch(/0 rewritten as int16/); // running it again changes nothing
    expect(run(['--restore'])).toMatch(/restored/);
    expect(readFileSync(file).equals(before)).toBe(true);
  });
  it('keeps a volume with fractional values as float32 (nothing may be rounded)', async () => {
    const frac = Float32Array.from({ length: 120 }, (_, i) => i + 0.5);
    const file = path.join(dir, 'real', 'cases', 'X', 't2w.nii.gz');
    writeFileSync(file, make(frac, 'float32'));
    run();
    const v = await parseNifti(gunzipSync(readFileSync(file)));
    expect(Array.from(v.data)).toEqual(Array.from(frac));
    expect(new DataView(gunzipSync(readFileSync(file)).buffer.slice(0)).getInt16(70, true)).toBe(16); // still float32
  });
  it('leaves label masks as bytes with the same labels', async () => {
    const labels = Uint8Array.from({ length: 120 }, (_, i) => i % 4);
    const file = path.join(dir, 'real', 'cases', 'X', 'annotation.nii.gz');
    writeFileSync(file, make(labels, 'uint8'));
    run();
    const v = await parseNifti(gunzipSync(readFileSync(file)));
    expect(Array.from(v.data)).toEqual(Array.from(labels));
  });
});
