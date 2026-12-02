/**
 * Lazy, per-case loading. Nothing is read until it is needed:
 *   - opening a case reads the annotation (the geometry reference),
 *   - a modality is read, validated and decompressed only when selected,
 *   - a prediction is read, validated and scored only when chosen,
 *   - error maps are derived only when enabled.
 * Every file is checked against the annotation's shape and affine (as brainmets.data.load_aligned does); a mismatch
 * rejects that file. Nothing is resampled and nothing leaves this browser tab.
 */
import { checkAligned, type AlignmentIssue } from './alignment';
import type { ByteSource } from './caseLoader';
import { TARGET_LABELS } from './caseLoader';
import { buildRegionMap, coverageFromRegionMap, regionRepresentatives, type RegionMap } from './components';
import type { CaseEntry, ModelEntry, TargetKind } from './manifest';
import { edgeVoxels, errorMap, segmentationMetrics, toBinary } from './metrics';
import { gunzip, isGzip, parseNifti, parseNiftiHeader, writeNifti } from './nifti';
import { timed, timedSync } from './perf';
import type { Affine, CoverageResult, Dims, SegmentationMetrics, Volume } from './types';

const tick = () => new Promise<void>((r) => setTimeout(r, 0)); // let the UI paint between heavy steps

export type AnnotationMode = 'multi' | 'whole' | 'core';

export interface Lesion {
  label: number;
  size: number;
  small: boolean;
  voxel: [number, number, number];
}

export interface AnnotationBundle {
  dims: Dims;
  affine: Affine;
  labels: Uint8Array;
  counts: Record<number, number>;
  targets: Record<TargetKind, Uint8Array>;
}

export interface ModalityBundle {
  key: string;
  label: string;
  /** blob URL of the uncompressed volume (decompressed once, shared by both viewer panels) */
  url: string;
  fileName: string;
}

export interface ModelBundle {
  entry: ModelEntry;
  status: 'ok' | 'unavailable' | 'rejected';
  reason?: string;
  mask?: Uint8Array;
  truth?: Uint8Array;
  metrics?: SegmentationMetrics;
  coverage?: CoverageResult;
}

/** Thrown by work that finishes after the case was closed; callers that were cancelled simply ignore it. */
export class SessionClosedError extends Error {
  constructor() { super('This case was closed before the request finished.'); this.name = 'SessionClosedError'; }
}

export interface SessionOptions {
  /** how long a replaced blob URL stays valid so a viewer that is still fetching it can finish (default 2000 ms) */
  revokeDelayMs?: number;
}

export class CaseSession {
  readonly urls: string[] = [];
  private disposed = false;
  private activeModality = '';
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly revokeDelayMs: number;
  private readonly abort = new AbortController();
  /** downloads of this case that have started and not yet finished; only these are worth cancelling */
  private inflight = 0;
  private annP?: Promise<AnnotationBundle>;
  private annGeom?: Pick<Volume, 'dims' | 'affine' | 'affineSource'>;
  private mods = new Map<string, Promise<ModalityBundle>>();
  private modelsP = new Map<string, Promise<ModelBundle>>();
  private regionMaps = new Map<TargetKind, RegionMap>();
  private annUrls = new Map<string, string>();
  private errUrls = new Map<string, string>();
  private predUrls = new Map<string, string>();
  private modBytes = new Map<string, Uint8Array>();

  constructor(readonly entry: CaseEntry, private readonly source: ByteSource, opts: SessionOptions = {}) {
    this.revokeDelayMs = opts.revokeDelayMs ?? 2000;
  }

  /** Read one file, cancellable. A read that was cancelled because the case was closed is reported as a closed case. */
  private async read(path: string, name: string): Promise<Uint8Array> {
    this.inflight++;
    try {
      return await timed(`fetch:${name}`, () => this.source(path, this.abort.signal));
    } catch (e) {
      if (this.abort.signal.aborted) throw new SessionClosedError();
      throw e;
    } finally {
      this.inflight--;
    }
  }

  /** Stop every download of this case that is still running (the visitor has moved on). Decoded data and blob URLs stay valid until dispose(). */
  cancel(): void { if (this.inflight > 0) this.abort.abort(); }

  /** Work that resumes after dispose() must not allocate anything (object URLs, scores) for a case that is gone. */
  private assertOpen(): void {
    if (this.disposed) throw new SessionClosedError();
  }

  private url(bytes: Uint8Array): string {
    this.assertOpen();
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
    this.urls.push(u);
    return u;
  }

  /** Annotation: geometry reference, labels, derived targets. Cached. */
  annotation(): Promise<AnnotationBundle> {
    if (this.annP) return this.annP;
    const p: Promise<AnnotationBundle> = (async () => {
      const bytes = await this.read(this.entry.annotation.path, 'annotation');
      this.assertOpen();
      const vol = await timed('parse:annotation', () => parseNifti(bytes));
      this.assertOpen();
      const issues: AlignmentIssue[] = checkAligned([{ name: 'annotation', volume: vol }]);
      if (this.entry.shape && !this.entry.shape.every((n, i) => n === vol.dims[i])) issues.push({ code: 'shape', message: `Manifest shape ${this.entry.shape.join('x')} differs from the annotation header` });
      if (issues.length) throw new Error(issues.map((i) => i.message).join('; '));
      const { labels, counts, targets } = timedSync('process:annotation', () => {
        const labels = new Uint8Array(vol.data.length);
        const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
        for (let i = 0; i < labels.length; i++) {
          const x = vol.data[i];
          if (!(x === 0 || x === 1 || x === 2 || x === 3)) throw new Error(`Unexpected annotation label ${x}; allowed labels are 0, 1, 2, 3`);
          labels[i] = x; counts[x]++;
        }
        // the four derived masks are built the first time each is used, not all up front (most views need one or two)
        const targets = {} as Record<TargetKind, Uint8Array>;
        (Object.keys(TARGET_LABELS) as TargetKind[]).forEach((t) => {
          let mask: Uint8Array | undefined;
          Object.defineProperty(targets, t, { enumerable: true, get: () => (mask ??= toBinary(labels, TARGET_LABELS[t])) });
        });
        return { labels, counts, targets };
      });
      this.annGeom = { dims: vol.dims, affine: vol.affine, affineSource: vol.affineSource };
      return { dims: vol.dims, affine: vol.affine, labels, counts, targets };
    })();
    this.annP = p;
    // a failed read must not be cached for ever: the next request tries again
    p.catch(() => { if (this.annP === p) this.annP = undefined; });
    return p;
  }

  /** URL of the annotation as a viewer overlay: classes (0-3), whole-tumor mask or tumor-core mask. */
  async annotationUrl(mode: AnnotationMode, contour = false): Promise<string> {
    const a = await this.annotation();
    const k = contour ? `${mode}:edge` : mode;
    let u = this.annUrls.get(k);
    if (!u) {
      let data = mode === 'multi' ? a.labels : mode === 'whole' ? a.targets.whole : a.targets.core;
      if (contour) data = edgeVoxels(data, a.dims);
      u = this.url(writeNifti({ dims: a.dims, affine: a.affine, data, datatype: 'uint8', description: `annotation ${k}` }));
      this.annUrls.set(k, u);
    }
    return u;
  }

  /** One MRI sequence, validated against the annotation grid and decompressed once. */
  modality(key: string): Promise<ModalityBundle> {
    let p = this.mods.get(key);
    if (!p) {
      p = (async () => {
        const m = this.entry.modalities.find((x) => x.key === key);
        if (!m) throw new Error(`Modality ${key} is not available for this case`);
        // the download starts at once, in parallel with the annotation; the two are only compared afterwards
        const prepared = (async () => {
          let b = await this.read(m.path, key);
          this.assertOpen();
          // decompression runs off the main thread while the annotation is still being processed on it
          if (isGzip(b)) { const gz = b; b = await timed(`gunzip:${key}`, () => gunzip(gz)); }
          return b;
        })();
        prepared.catch(() => undefined);
        await this.annotation();
        const bytes = await prepared;
        this.assertOpen();
        const geo = parseNiftiHeader(bytes);
        const issues = checkAligned([{ name: 'annotation', volume: this.annGeom! }, { name: `${key} image`, volume: geo }]);
        if (issues.length) throw new Error(issues.map((i) => i.message).join('; '));
        this.modBytes.set(key, bytes);
        return { key, label: m.label, url: this.url(bytes), fileName: `${key}.nii` };
      })();
      this.mods.set(key, p);
      p.catch(() => { if (this.mods.get(key) === p) this.mods.delete(key); });
    }
    return p;
  }

  /**
   * The user's current choice of MRI sequence. The newest call wins: a request that was overtaken by a later one never
   * releases anything, and only the newest request frees the other sequences, so a slow earlier request can no longer
   * revoke the volume a newer selection needs.
   */
  async selectModality(key: string): Promise<ModalityBundle> {
    this.activeModality = key;
    const bundle = await this.modality(key);
    this.assertOpen();
    if (this.activeModality === key) this.releaseModalitiesExcept([key]);
    return bundle;
  }

  /** Full voxel data of a modality (only for static thumbnails). */
  async modalityVolume(key: string): Promise<Volume> {
    await this.modality(key);
    const bytes = this.modBytes.get(key);
    if (!bytes) throw new Error(`Modality ${key} was released`);
    return parseNifti(bytes);
  }

  /** Reference regions (26-connected) for a target, with in-region jump voxels. Cached. */
  async regionMap(target: TargetKind): Promise<RegionMap> {
    const a = await this.annotation();
    let m = this.regionMaps.get(target);
    if (!m) {
      await tick();
      this.assertOpen();
      m = buildRegionMap({ data: a.targets[target], dims: a.dims }, 26);
      this.regionMaps.set(target, m);
    }
    return m;
  }

  async lesions(target: TargetKind): Promise<Lesion[]> {
    const map = await this.regionMap(target);
    return regionRepresentatives(map).map((r) => ({ label: r.label, size: r.size, small: r.size < 100, voxel: r.voxel })).sort((a, b) => b.size - a.size);
  }

  /** One prediction: validated, binary-checked, scored against the matching reference target. Cached. */
  model(id: string): Promise<ModelBundle> {
    let p = this.modelsP.get(id);
    if (!p) {
      const q = this.loadModel(id);
      p = q;
      this.modelsP.set(id, q);
      // a failed read (network, closed case) is not cached; a prediction that was read but is invalid stays 'rejected'
      q.catch(() => { if (this.modelsP.get(id) === q) this.modelsP.delete(id); });
    }
    return p;
  }

  private async loadModel(id: string): Promise<ModelBundle> {
    const entry = this.entry.models.find((m) => m.id === id);
    if (!entry) throw new Error(`Unknown model ${id}`);
    if (!entry.path) return { entry, status: 'unavailable', reason: 'No prediction was exported for this case. It is shown as unavailable, never as a zero score.' };
    const download = this.read(entry.path, id); // starts at once, in parallel with the annotation
    download.catch(() => undefined);
    const ann = await this.annotation();
    const bytes = await download; // a read failure rejects (and can be retried) instead of becoming a verdict
    this.assertOpen();
    try {
      const vol = await parseNifti(bytes);
      const issues = checkAligned([{ name: 'annotation', volume: this.annGeom! }, { name: `${entry.id} prediction`, volume: vol }]);
      if (issues.length) return { entry, status: 'rejected', reason: issues.map((i) => i.message).join('; ') };
      const mask = new Uint8Array(vol.data.length);
      for (let i = 0; i < mask.length; i++) {
        const x = vol.data[i];
        if (x === 0) continue;
        if (x === 1) mask[i] = 1;
        else return { entry, status: 'rejected', reason: `Prediction must be a binary 0/1 mask; found value ${x}.` };
      }
      await tick();
      this.assertOpen();
      const truth = ann.targets[entry.target];
      const metrics = segmentationMetrics({ dims: vol.dims, affine: vol.affine, data: mask }, { dims: ann.dims, affine: ann.affine, data: truth });
      const map = await this.regionMap(entry.target);
      const coverage = coverageFromRegionMap(mask, map);
      return { entry, status: 'ok', mask, truth, metrics, coverage };
    } catch (e) {
      if (e instanceof SessionClosedError) throw e;
      return { entry, status: 'rejected', reason: e instanceof Error ? e.message : String(e) };
    }
  }

  async predictionUrl(id: string, contour = false): Promise<string> {
    const m = await this.model(id);
    if (m.status !== 'ok') throw new Error('Prediction unavailable');
    const k = contour ? `${id}:edge` : id;
    let u = this.predUrls.get(k);
    if (!u) {
      const a = await this.annotation();
      u = this.url(writeNifti({ dims: a.dims, affine: a.affine, data: contour ? edgeVoxels(m.mask!, a.dims) : m.mask!, datatype: 'uint8', description: `prediction ${k}` }));
      this.predUrls.set(k, u);
    }
    return u;
  }

  /** TP=1, FP=2, FN=3 map for the model's own target. Only built when the error view is switched on. */
  async errorUrl(id: string): Promise<string> {
    const m = await this.model(id);
    if (m.status !== 'ok') throw new Error('Prediction unavailable');
    let u = this.errUrls.get(id);
    if (!u) {
      await tick();
      this.assertOpen();
      const a = await this.annotation();
      u = this.url(writeNifti({ dims: a.dims, affine: a.affine, data: errorMap(m.mask!, m.truth!), datatype: 'uint8', description: `error map ${id}` }));
      this.errUrls.set(id, u);
    }
    return u;
  }

  /** Free decompressed volumes that are not in `keep`. Blob URLs stay valid for a short grace period (see revokeDelayMs). */
  releaseModalitiesExcept(keep: string[]): void {
    for (const [k, p] of [...this.mods]) {
      if (keep.includes(k)) continue;
      this.mods.delete(k);
      // pending requests are released once they settle, so nothing they create is leaked
      void p.then((b) => { if (!this.mods.has(k)) this.modBytes.delete(k); this.revokeLater(b.url); }).catch(() => undefined);
    }
  }

  private revokeLater(url: string): void {
    if (this.disposed) return;
    if (this.revokeDelayMs <= 0) { URL.revokeObjectURL(url); return; }
    const t = setTimeout(() => { this.timers.delete(t); URL.revokeObjectURL(url); }, this.revokeDelayMs);
    this.timers.add(t);
  }

  dispose(): void {
    this.disposed = true;
    if (this.inflight > 0) this.abort.abort();
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls.length = 0;
  }

  get isDisposed() { return this.disposed; }
}

/** Fetch bytes of an exported file from this origin only. */
/** The public-demo build reads the verified demonstration files; every other build reads the local export. */
export const DATA_BASE = `${import.meta.env.BASE_URL}${import.meta.env.MODE === 'demo' ? 'data/demo/' : 'data/real/'}`;

/**
 * Recently downloaded files stay in memory (never written anywhere), so going back to a patient or sequence just seen does not
 * download it again. The cache is bounded: the oldest files are dropped once the total passes the limit.
 */
export const BYTE_CACHE_LIMIT = 48 * 1024 * 1024;
const byteCache = new Map<string, Uint8Array>();
let byteCacheSize = 0;
export const byteCacheStats = () => ({ files: byteCache.size, bytes: byteCacheSize });
export function clearByteCache(): void { byteCache.clear(); byteCacheSize = 0; }
function remember(path: string, bytes: Uint8Array): void {
  if (bytes.byteLength > BYTE_CACHE_LIMIT) return;
  const old = byteCache.get(path);
  if (old) { byteCache.delete(path); byteCacheSize -= old.byteLength; }
  byteCache.set(path, bytes);
  byteCacheSize += bytes.byteLength;
  for (const [k, v] of byteCache) { // oldest first
    if (byteCacheSize <= BYTE_CACHE_LIMIT) break;
    byteCache.delete(k); byteCacheSize -= v.byteLength;
  }
}

export const fetchSource: ByteSource = async (path, signal) => {
  const hit = byteCache.get(path);
  if (hit) { byteCache.delete(path); byteCache.set(path, hit); return hit; } // most recently used goes last
  const res = await fetch(`${DATA_BASE}${path}`, { signal });
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  remember(path, bytes);
  return bytes;
};
