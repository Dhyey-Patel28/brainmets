import { useEffect, useState } from 'react';
import { validateManifest, type CaseManifest } from './manifest';
import { DATA_BASE } from './session';

export type ManifestState =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'invalid'; errors: string[] }
  | { state: 'ready'; manifest: CaseManifest };

let cached: Promise<ManifestState> | null = null;

/** Reads only manifest.json (a few KB). Volumes are never touched here. */
export function loadManifest(): Promise<ManifestState> {
  cached ??= (async (): Promise<ManifestState> => {
    try {
      const res = await fetch(`${DATA_BASE}manifest.json`, { cache: 'no-store' });
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return { state: 'missing' };
      const v = validateManifest(await res.json());
      return v.ok ? { state: 'ready', manifest: v.manifest! } : { state: 'invalid', errors: v.errors };
    } catch { return { state: 'missing' }; }
  })();
  return cached;
}

/** Forget a failed read so the next call asks again (the Retry button). */
export function reloadManifest(): Promise<ManifestState> { cached = null; return loadManifest(); }

export function useManifest(): ManifestState & { retry: () => void } {
  const [s, setS] = useState<ManifestState>({ state: 'loading' });
  useEffect(() => { let on = true; void loadManifest().then((v) => { if (on) setS(v); }); return () => { on = false; }; }, []);
  const retry = () => { setS({ state: 'loading' }); void reloadManifest().then(setS); };
  return { ...s, retry };
}
