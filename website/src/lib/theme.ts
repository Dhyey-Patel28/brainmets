/**
 * Light/dark theme. The visitor's preference is 'auto' (follow the operating system), 'light' or 'dark'; the page
 * itself always carries the resolved theme as <html data-theme="light|dark">, which the stylesheet keys on.
 * 'auto' is stored as the absence of a saved value, so a fresh visit and a visitor who chose Auto behave the same.
 * index.html repeats readPref + resolve before the first paint so the page never flashes the wrong colours.
 */
export type Theme = 'light' | 'dark';
export type ThemePref = 'auto' | Theme;
export const THEME_KEY = 'brainmets-theme';
export const PREF_ORDER: ThemePref[] = ['auto', 'light', 'dark'];
const DARK_QUERY = '(prefers-color-scheme: dark)';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Query = Pick<MediaQueryList, 'matches'> & Partial<Pick<MediaQueryList, 'addEventListener' | 'addListener'>>;
export interface ThemeEnv {
  root: { dataset: DOMStringMap };
  storage: Store | null;
  query: Query | null;
  /** where to listen for focus/visibility, to re-check the system setting in browsers that miss a change event */
  events?: Pick<Window, 'addEventListener'> | null;
}

export function readPref(storage: Store | null): ThemePref {
  try {
    const saved = storage?.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch { /* storage blocked */ }
  return 'auto';
}

export function resolve(pref: ThemePref, systemDark: boolean): Theme {
  return pref === 'auto' ? (systemDark ? 'dark' : 'light') : pref;
}

export function nextPref(pref: ThemePref): ThemePref {
  return PREF_ORDER[(PREF_ORDER.indexOf(pref) + 1) % PREF_ORDER.length];
}

export interface ThemeController {
  pref(): ThemePref;
  theme(): Theme;
  setPref(p: ThemePref): void;
  subscribe(fn: () => void): () => void;
}

/** One controller for the page: keeps <html data-theme> in step with the preference and, on Auto, with the system setting. */
export function createThemeController(env: ThemeEnv): ThemeController {
  let pref = readPref(env.storage);
  const listeners = new Set<() => void>();
  const systemDark = () => !!env.query?.matches;
  const theme = () => resolve(pref, systemDark());
  let shown: Theme | undefined;
  const apply = () => {
    const t = theme();
    env.root.dataset.theme = t;
    env.root.dataset.themePref = pref;
    if (t !== shown) { shown = t; listeners.forEach((fn) => fn()); }
  };
  const onSystem = () => { if (pref === 'auto') apply(); };
  const onVisible = () => onSystem();
  // the controller lives as long as the page, so these listeners are never removed
  if (env.query?.addEventListener) env.query.addEventListener('change', onSystem);
  else env.query?.addListener?.(onSystem); // older Safari
  env.events?.addEventListener('focus', onVisible);
  env.events?.addEventListener('visibilitychange', onVisible);
  apply();

  return {
    pref: () => pref,
    theme,
    setPref(p) {
      pref = p;
      try {
        if (p === 'auto') env.storage?.removeItem(THEME_KEY);
        else env.storage?.setItem(THEME_KEY, p);
      } catch { /* the choice lasts for this visit only */ }
      shown = undefined; // the label changes even when the colours do not
      apply();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

function browserEnv(): ThemeEnv | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  let storage: Store | null = null;
  try { storage = window.localStorage; } catch { /* blocked */ }
  return {
    root: document.documentElement,
    storage,
    query: typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null,
    events: window,
  };
}

let page: ThemeController | null = null;
/** The page's controller, or null when rendering outside a browser. */
export function pageTheme(): ThemeController | null {
  if (!page) { const env = browserEnv(); if (env) page = createThemeController(env); }
  return page;
}
