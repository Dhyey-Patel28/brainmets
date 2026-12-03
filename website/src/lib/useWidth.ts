import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * The rendered width of an element, in CSS pixels, kept up to date as the layout changes. Charts use it to choose between a
 * wide and a compact layout, so their text stays at a readable size instead of being scaled down with the drawing.
 * `fallback` is used before the first measurement (and wherever there is no layout, as in server-side rendering).
 */
export function useWidth<T extends HTMLElement>(fallback = 1000): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => { const w = Math.round(el.getBoundingClientRect().width); if (w > 0) setWidth(w); };
    read();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => window.removeEventListener('resize', read); }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
