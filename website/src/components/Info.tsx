import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * A small information button that opens a short explanation next to the control it belongs to.
 * Keyboard: Enter / Space toggles, Escape closes and returns focus to the button. A click elsewhere closes it.
 * Nothing opens by itself and nothing blocks the page.
 */
export function Info({ label, children, align = 'start' }: { label: string; children: ReactNode; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <span className="info" ref={root}>
      <button ref={button} type="button" className="info-btn" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`About ${label}`} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">i</span>
      </button>
      {open && <div id={id} role="group" aria-label={label} className={`info-pop ${align}`}>{children}</div>}
    </span>
  );
}
