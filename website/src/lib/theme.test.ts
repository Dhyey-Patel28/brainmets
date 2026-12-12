import { describe, expect, it } from 'vitest';
import { createThemeController, nextPref, readPref, THEME_KEY } from './theme';

function fakeEnv(systemDark: boolean, saved?: string) {
  const store = new Map<string, string>(saved ? [[THEME_KEY, saved]] : []);
  const changeFns = new Set<() => void>();
  const query = {
    matches: systemDark,
    addEventListener: (_: string, fn: () => void) => { changeFns.add(fn); },
    removeEventListener: (_: string, fn: () => void) => { changeFns.delete(fn); },
  };
  const env = {
    root: { dataset: {} as DOMStringMap },
    storage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
    query: query as never,
  };
  const flipSystem = (dark: boolean) => { query.matches = dark; changeFns.forEach((fn) => fn()); };
  return { env, store, flipSystem };
}

describe('theme preference', () => {
  it('starts on Auto and follows the system setting', () => {
    const { env } = fakeEnv(true);
    const c = createThemeController(env);
    expect(c.pref()).toBe('auto');
    expect(env.root.dataset.theme).toBe('dark');
  });

  it('on Auto, a change of the system setting changes the page at once and the preference stays Auto', () => {
    const { env, store, flipSystem } = fakeEnv(false);
    const c = createThemeController(env);
    let notified = 0;
    c.subscribe(() => { notified++; });
    flipSystem(true);
    expect(env.root.dataset.theme).toBe('dark');
    flipSystem(false);
    expect(env.root.dataset.theme).toBe('light');
    expect(c.pref()).toBe('auto');
    expect(store.has(THEME_KEY)).toBe(false);
    expect(notified).toBe(2);
  });

  it('a manual choice is kept when the system setting changes', () => {
    const { env, flipSystem } = fakeEnv(false);
    const c = createThemeController(env);
    c.setPref('light');
    flipSystem(true);
    expect(env.root.dataset.theme).toBe('light');
    c.setPref('dark');
    flipSystem(false);
    expect(env.root.dataset.theme).toBe('dark');
  });

  it('choosing Auto again forgets the saved choice and follows the system immediately', () => {
    const { env, store, flipSystem } = fakeEnv(true, 'light');
    const c = createThemeController(env);
    expect(env.root.dataset.theme).toBe('light');
    c.setPref('auto');
    expect(store.has(THEME_KEY)).toBe(false);
    expect(env.root.dataset.theme).toBe('dark');
    flipSystem(false);
    expect(env.root.dataset.theme).toBe('light');
    expect(readPref(env.storage)).toBe('auto');
  });

  it('the button cycles Auto, Light, Dark, Auto', () => {
    expect([nextPref('auto'), nextPref('light'), nextPref('dark')]).toEqual(['light', 'dark', 'auto']);
  });

  it('ignores an unknown saved value and blocked storage', () => {
    expect(readPref({ getItem: () => 'purple', setItem: () => undefined, removeItem: () => undefined })).toBe('auto');
    expect(readPref({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined, removeItem: () => undefined })).toBe('auto');
  });
});
