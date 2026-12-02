import type { ReactNode } from 'react';
import { ERROR_COLORS, LABEL_COLORS, PREDICTION_COLOR } from '../lib/colors';

export function Callout({ kind = 'info', title, children }: { kind?: 'info' | 'warn' | 'flag' | 'ok'; title?: string; children: ReactNode }) {
  return (
    <aside className={`callout callout-${kind}`} role={kind === 'warn' || kind === 'flag' ? 'note' : undefined}>
      {title && <strong>{title}</strong>}
      <div>{children}</div>
    </aside>
  );
}

export type Provenance = 'official-test' | 'validation' | 'exploratory' | 'synthetic' | 'training' | 'document';
const PROV: Record<Provenance, { label: string; hint: string }> = {
  'official-test': { label: 'Independent test · n=30', hint: 'One-time untouched held-out patient-level test (Notebook 24). Never used for tuning.' },
  validation: { label: 'Validation', hint: 'Validation partition (30 patients). Used for model/threshold selection, so not independent.' },
  exploratory: { label: 'Exploratory · validation only', hint: 'Selected on repeatedly reused validation data. No independent test claim.' },
  synthetic: { label: 'Synthetic', hint: 'Procedurally generated; not patient data and not model output.' },
  training: { label: 'Training partition', hint: 'Training-partition comparison; in-sample for some components.' },
  document: { label: 'From handoff document', hint: 'Taken from the handoff document; not independently verifiable here.' },
};
export function ProvBadge({ kind }: { kind: Provenance }) {
  return <span className={`prov prov-${kind}`} title={PROV[kind].hint}>{PROV[kind].label}</span>;
}

export function Stat({ value, label, sub, prov }: { value: ReactNode; label: string; sub?: ReactNode; prov?: Provenance }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {sub && <div className="stat-sub">{sub}</div>}
      {prov && <ProvBadge kind={prov} />}
    </div>
  );
}

export function PageHeader({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      <h1>{title}</h1>
      {lead && <p className="lead">{lead}</p>}
      {children}
    </header>
  );
}

export function Swatch({ hex, label }: { hex: string; label: string }) {
  return <span className="swatch"><i style={{ background: hex }} />{label}</span>;
}

export function Legend({ mode }: { mode: 'annotation' | 'error' | 'all' }) {
  return (
    <div className="legend" aria-label="Colour legend">
      {(mode === 'annotation' || mode === 'all') && (
        <>
          <Swatch hex={LABEL_COLORS[1].hex} label="Core (1)" />
          <Swatch hex={LABEL_COLORS[2].hex} label="Edema (2)" />
          <Swatch hex={LABEL_COLORS[3].hex} label="Enhancing (3)" />
          <Swatch hex={PREDICTION_COLOR} label="Prediction" />
        </>
      )}
      {(mode === 'error' || mode === 'all') && (
        <>
          <Swatch hex={ERROR_COLORS[1].hex} label="TP" />
          <Swatch hex={ERROR_COLORS[2].hex} label="FP" />
          <Swatch hex={ERROR_COLORS[3].hex} label="FN" />
        </>
      )}
    </div>
  );
}

export function SyntheticBanner() {
  return (
    <div className="syn-banner" role="note">
      <b>SYNTHETIC DATA</b> — procedurally generated phantom, not a patient. Scripted “predictions” are perturbations of the synthetic annotation, not outputs of any trained model, and carry no research scores.
    </div>
  );
}

export function Money({ children }: { children: ReactNode }) { return <span className="mono">{children}</span>; }
