/** Keyboard behaviour as pure functions, so it can be tested without a browser. */

/** Which option a radio-group style control moves to for a key (null: the key is not handled). Disabled options are skipped. */
export function radioTarget(enabled: number[], from: number, key: string): number | null {
  if (!enabled.length) return null;
  const pos = enabled.indexOf(from);
  const n = enabled.length;
  switch (key) {
    case 'ArrowRight': case 'ArrowDown': return enabled[(pos + 1) % n];
    case 'ArrowLeft': case 'ArrowUp': return enabled[(pos < 0 ? 0 : pos - 1 + n) % n];
    case 'Home': return enabled[0];
    case 'End': return enabled[n - 1];
    default: return null;
  }
}

export type ViewerKeyAction =
  | { kind: 'step'; delta: number }
  | { kind: 'edge'; to: 'first' | 'last' }
  | { kind: 'region'; dir: 1 | -1 }
  | null;

interface KeyLike { key: string; shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }

/**
 * What a key press does while a viewer has focus. Slice keys are ignored in the 3D view (where they do not apply) and
 * whenever a modifier other than Shift is held, so browser and system shortcuts keep working.
 */
export function viewerKeyAction(e: KeyLike, canSlice: boolean): ViewerKeyAction {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  if (e.key === '[') return { kind: 'region', dir: -1 };
  if (e.key === ']') return { kind: 'region', dir: 1 };
  if (!canSlice) return null;
  const step = e.shiftKey ? 5 : 1;
  switch (e.key) {
    case 'ArrowUp': case 'ArrowRight': case 'PageUp': return { kind: 'step', delta: step };
    case 'ArrowDown': case 'ArrowLeft': case 'PageDown': return { kind: 'step', delta: -step };
    case 'Home': return { kind: 'edge', to: 'first' };
    case 'End': return { kind: 'edge', to: 'last' };
    default: return null;
  }
}

/** Next index in a list of `len` items, wrapping; with nothing selected, forward starts at the first and back at the last. */
export function cycleIndex(len: number, current: number, dir: 1 | -1): number {
  if (len <= 0) return -1;
  if (current < 0) return dir === 1 ? 0 : len - 1;
  return (current + dir + len) % len;
}
