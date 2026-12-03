import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A deliberately scrollable box for content that is genuinely wider than a phone (wide tables, the architecture diagram).
 * Only this box scrolls sideways, never the page. It is a named, focusable region, so keyboard and screen-reader users can
 * reach and scroll it; when its content really overflows, a short note tells touch users that it moves.
 */
export function ScrollRegion({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => setOverflowing(el.scrollWidth > el.clientWidth + 1);
    read();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => window.removeEventListener('resize', read); }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={`scroll-region ${overflowing ? 'is-scrollable' : ''} ${className}`}>
      <div className="scroll-box" ref={box} role="region" aria-label={label} tabIndex={0}>{children}</div>
      {overflowing && <p className="scroll-hint" aria-hidden="true">Scroll sideways to see all of it</p>}
    </div>
  );
}
