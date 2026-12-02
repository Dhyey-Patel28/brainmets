/**
 * Tiny User Timing helpers. They only add named entries to the browser's performance timeline (no data, no network), so
 * loading can be profiled in DevTools or read back with performance.getEntriesByType('measure').
 */
export const perfMark = (name: string): void => {
  try { performance.mark(name); } catch { /* not available */ }
};

/** Run `work`, record how long it took as a measure named `name`, and return its result (also when it rejects). */
export async function timed<T>(name: string, work: () => Promise<T>): Promise<T> {
  const start = typeof performance !== 'undefined' ? performance.now() : 0;
  try { return await work(); } finally {
    try { performance.measure(name, { start, end: performance.now() }); } catch { /* not available */ }
  }
}

/** Synchronous version of timed(): record how long `work` blocked the main thread. */
export function timedSync<T>(name: string, work: () => T): T {
  const start = typeof performance !== 'undefined' ? performance.now() : 0;
  try { return work(); } finally {
    try { performance.measure(name, { start, end: performance.now() }); } catch { /* not available */ }
  }
}
