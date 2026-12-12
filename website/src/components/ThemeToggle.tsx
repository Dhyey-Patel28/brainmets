import { useSyncExternalStore } from 'react';
import { nextPref, pageTheme, type ThemePref } from '../lib/theme';

const NAMES: Record<ThemePref, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' };
const noop = () => () => undefined;

/**
 * The theme button in the header. Each press steps Auto → Light → Dark → Auto. Auto follows the operating system's
 * setting and changes with it at once; Light and Dark are kept until the visitor changes them. The icon shows the
 * current choice (half-filled disc = Auto).
 */
export function ThemeToggle() {
  const ctl = pageTheme();
  const snap = useSyncExternalStore(ctl ? ctl.subscribe : noop, () => (ctl ? `${ctl.pref()}:${ctl.theme()}` : 'auto:light'), () => 'auto:light');
  const [pref, theme] = snap.split(':') as [ThemePref, string];
  const next = nextPref(pref);
  const label = `Theme: ${NAMES[pref]}${pref === 'auto' ? ` (${theme}, following your system)` : ''}. Switch to ${NAMES[next]}`;

  return (
    <button type="button" className="theme-btn" onClick={() => ctl?.setPref(next)} aria-label={label} title={label}>
      <span className="theme-btn-label">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          {pref === 'auto' && <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></>}
          {pref === 'light' && <><circle cx="12" cy="12" r="4.5" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" /></>}
          {pref === 'dark' && <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" />}
        </svg>
        <span className="theme-btn-text">{NAMES[pref]}</span>
      </span>
    </button>
  );
}
