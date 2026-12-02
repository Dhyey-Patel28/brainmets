import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { radioTarget } from '../lib/keys';

export interface SegOption<T extends string> { id: T; label: ReactNode; disabled?: boolean; title?: string }

/**
 * A single-choice control with the keyboard behaviour of a radio group: one tab stop (the selected option), arrow keys
 * move and select, Home/End jump to the first/last enabled option. Disabled options are skipped.
 */
export function Segmented<T extends string>({ value, options, onChange, label, className = '' }: {
  value: T | '';
  options: SegOption<T>[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const current = options.findIndex((o) => o.id === value);
  const tabStop = current >= 0 && !options[current].disabled ? current : enabled[0] ?? -1;

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = radioTarget(enabled, i, e.key);
    if (target === null) return;
    e.preventDefault();
    onChange(options[target].id);
    refs.current[target]?.focus();
  };

  return (
    <div className={`seg ${className}`} role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.id}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={i === tabStop ? 0 : -1}
          disabled={o.disabled}
          title={o.title}
          className={o.id === value ? 'on' : ''}
          onClick={() => onChange(o.id)}
          onKeyDown={(e) => onKey(e, i)}
        >{o.label}</button>
      ))}
    </div>
  );
}
