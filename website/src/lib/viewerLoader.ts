type NiivueModule = typeof import('@niivue/niivue');
let niivueModule: Promise<NiivueModule> | null = null;

/**
 * The viewer library (about 0.9 MB of JavaScript) is its own chunk. It is requested when the Explore page opens, in parallel
 * with the scan list, so the page, its text and its controls never wait for it, and Results and About never download it.
 */
export const preloadViewer = (): Promise<NiivueModule> =>
  (niivueModule ??= import('@niivue/niivue').catch((e: unknown) => { niivueModule = null; throw e; }));

/** Whether an address (the part after #) opens the Explore page, the only page with viewers. */
export const isExploreHash = (hash: string): boolean => !/^#?\/(results|about|dev)(\/|\?|$)/.test(hash);
