import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadCase, revokeCase, type ByteSource, type LoadedCase } from './caseLoader';
import { validateManifest, type CaseEntry, type CaseManifest } from './manifest';
import { buildSyntheticBundle, SYNTHETIC_CASE_ID } from '../synthetic/syntheticCase';

export type RealStatus =
  | { state: 'checking' }
  | { state: 'absent' }
  | { state: 'invalid'; errors: string[] }
  | { state: 'present'; manifest: CaseManifest };

interface CaseCtx {
  entries: CaseEntry[];
  realStatus: RealStatus;
  selectedId: string;
  select: (id: string) => void;
  loaded: LoadedCase | null;
  loading: boolean;
  error: string | null;
}

const Ctx = createContext<CaseCtx | null>(null);
export const useCases = (): CaseCtx => {
  const c = useContext(Ctx);
  if (!c) throw new Error('CaseProvider missing');
  return c;
};

const REAL_BASE = `${import.meta.env.BASE_URL}data/real/`;

async function fetchRealManifest(): Promise<RealStatus> {
  try {
    const res = await fetch(`${REAL_BASE}manifest.json`, { cache: 'no-store' });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.includes('json')) return { state: 'absent' }; // dev server answers unknown paths with index.html
    const parsed = validateManifest(await res.json());
    return parsed.ok ? { state: 'present', manifest: parsed.manifest! } : { state: 'invalid', errors: parsed.errors };
  } catch {
    return { state: 'absent' };
  }
}

const realSource: ByteSource = async (path) => {
  const res = await fetch(`${REAL_BASE}${path}`);
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
};

export function CaseProvider({ children }: { children: ReactNode }) {
  const synthetic = useMemo(() => buildSyntheticBundle(), []);
  const [realStatus, setRealStatus] = useState<RealStatus>({ state: 'checking' });
  const [selectedId, setSelectedId] = useState(SYNTHETIC_CASE_ID);
  const [loaded, setLoaded] = useState<LoadedCase | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<LoadedCase | null>(null);

  useEffect(() => { void fetchRealManifest().then(setRealStatus); }, []);

  const entries = useMemo(() => [
    ...synthetic.manifest.cases,
    ...(realStatus.state === 'present' ? realStatus.manifest.cases : []),
  ], [synthetic, realStatus]);

  useEffect(() => {
    const entry = entries.find((e) => e.id === selectedId) ?? entries[0];
    let cancelled = false;
    setLoading(true); setError(null);
    const source = entry.origin === 'synthetic' ? synthetic.source : realSource;
    loadCase(entry, source).then((lc) => {
      if (cancelled) { revokeCase(lc); return; }
      revokeCase(current.current);
      current.current = lc;
      setLoaded(lc); setLoading(false);
    }).catch((e: unknown) => {
      if (cancelled) return;
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [selectedId, entries, synthetic]);

  const select = useCallback((id: string) => setSelectedId(id), []);
  const value = useMemo(() => ({ entries, realStatus, selectedId, select, loaded, loading, error }), [entries, realStatus, selectedId, select, loaded, loading, error]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
