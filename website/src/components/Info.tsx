import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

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
  const pop = useRef<HTMLDivElement>(null);
  // keep the explanation inside the screen: on a narrow viewport it is shifted sideways just enough to fit
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    el.style.transform = '';
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, m = 8;
    let dx = 0;
    if (r.right > vw - m) dx = vw - m - r.right;
    if (r.left + dx < m) dx = m - r.left;
    if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    const startWidth = window.innerWidth;
    const onResize = () => { if (window.innerWidth !== startWidth) setOpen(false); }; // a width change (rotation) closes it; the address bar sliding does not
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', onResize); };
  }, [open]);
  return (
    <span className="info" ref={root}>
      <button ref={button} type="button" className="info-btn" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`About ${label}`} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">i</span>
      </button>
      {open && <div ref={pop} id={id} role="group" aria-label={label} className={`info-pop ${align}`}>{children}</div>}
    </span>
  );
}
