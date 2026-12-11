import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
export const THEME_KEY = 'brainmets-theme';

/** The theme the page starts with: a saved choice, otherwise the operating system's preference. index.html runs the same rule before the first paint. */
export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage blocked: fall through to the system preference */ }
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function hasSavedTheme() {
  try { return localStorage.getItem(THEME_KEY) !== null; } catch { return false; }
}

/** A button that switches between the light (ivory) and dark (charcoal) themes and remembers the choice. Until the visitor chooses, the site follows the system setting. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => (typeof document !== 'undefined' ? document.documentElement.dataset.theme as Theme | undefined : undefined) ?? initialTheme());

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  useEffect(() => { // follow live changes of the system setting until the visitor picks a theme
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (!hasSavedTheme()) setTheme(mq.matches ? 'dark' : 'light'); };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  const toggle = () => {
    try { localStorage.setItem(THEME_KEY, next); } catch { /* the choice lasts for this visit only */ }
    setTheme(next);
  };

  return (
    <button type="button" className="theme-btn" onClick={toggle} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {theme === 'dark'
          ? <><circle cx="12" cy="12" r="4.5" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" /></>
          : <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />}
      </svg>
    </button>
  );
}
