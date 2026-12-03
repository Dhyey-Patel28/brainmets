import { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';

/** Width at which the three links no longer fit beside the wordmark (see the `.menu-btn` rules in styles.css). */
export const MENU_BREAKPOINT = 600;

const LINKS: { to: string; label: string; end?: boolean }[] = [
  { to: '/', label: 'Explore', end: true },
  { to: '/results', label: 'Results' },
  { to: '/about', label: 'About' },
];

/**
 * The primary navigation. Wide screens show the three links in the bar. Below MENU_BREAKPOINT the links move into a
 * disclosure menu opened by a button: Escape, a click or tap outside, a chosen link, a page change and a layout change
 * back to the wide bar all close it, and focus never gets lost (Escape returns it to the button).
 */
export function SiteNav() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia(`(min-width: ${MENU_BREAKPOINT + 1}px)`);
    const onChange = () => { if (wide.matches) setOpen(false); };
    wide.addEventListener('change', onChange);
    return () => wide.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="site-nav-root" ref={root} onBlur={(e) => { if (open && !e.currentTarget.contains(e.relatedTarget as Node | null) && e.relatedTarget) setOpen(false); }}>
      <button ref={button} type="button" className="menu-btn" aria-expanded={open} aria-controls="site-menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
          {open ? <path d="M5 5l12 12M17 5L5 17" /> : <path d="M3.5 6h15M3.5 11h15M3.5 16h15" />}
        </svg>
      </button>
      <nav id="site-menu" className={`site-nav ${open ? 'open' : ''}`} aria-label="Primary">
        {LINKS.map((l) => <NavLink key={l.to} to={l.to} end={l.end} onClick={() => setOpen(false)}>{l.label}</NavLink>)}
      </nav>
    </div>
  );
}
