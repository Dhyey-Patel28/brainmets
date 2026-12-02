/**
 * The site used to keep its route after a # (https://host/#/results, https://host/#/?case=DEMO-02&view=coronal). Pages now
 * have clean addresses (/results, /?case=DEMO-02&view=coronal). This turns an old link into its clean equivalent so that
 * bookmarks and shared links keep working. Query parameters that were in the address itself (before the #) are kept.
 */
export function cleanUrlFromHash(loc: { search: string; hash: string }): string | null {
  const m = /^#(\/[^?#]*)(\?[^#]*)?$/.exec(loc.hash);
  if (!m) return null;
  const path = `/${m[1].replace(/^\/+/, '')}`;
  if (!/^\/[A-Za-z0-9\-._~/]*$/.test(path)) return null; // only plain paths, never anything that could leave this site
  const params = new URLSearchParams(loc.search);
  new URLSearchParams(m[2] ?? '').forEach((v, k) => params.set(k, v)); // the old route's parameters win
  const qs = params.toString();
  return `${path}${qs ? `?${qs}` : ''}`;
}
