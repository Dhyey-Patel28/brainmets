import { useCases } from '../lib/CaseContext';

export function CaseSelector() {
  const { entries, selectedId, select, realStatus } = useCases();
  return (
    <div className="case-bar">
      <label className="field inline"><span>Case</span>
        <select value={selectedId} onChange={(e) => select(e.target.value)} aria-label="Case">
          {entries.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.origin === 'synthetic' ? 'synthetic' : `research (${e.partition})`}</option>)}
        </select>
      </label>
      <span className="muted small">
        {realStatus.state === 'checking' && 'Checking for a local research export…'}
        {realStatus.state === 'absent' && 'No real export found — using the synthetic phantom only (see Data & export).'}
        {realStatus.state === 'invalid' && <span className="flag-text">Real export manifest is invalid ({realStatus.errors.length} errors) — see Data &amp; export.</span>}
        {realStatus.state === 'present' && `Local research export loaded: ${realStatus.manifest.cases.length} case(s).`}
      </span>
    </div>
  );
}
