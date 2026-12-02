/** Where the project lives. One place for the address used in page metadata, About and the documentation. */
export const SITE = {
  name: 'BrainMets',
  url: 'https://brainmets.vercel.app',
  repository: 'https://github.com/Dhyey-Patel28/brainmets',
  tagline: 'Brain metastasis segmentation on MRI',
  description: 'An interactive exhibit for a brain metastasis segmentation project: compare expert annotations with model predictions on eight demonstration MRI cases, and read the held-out results.',
} as const;

/** The page titles of the three pages. */
export const PAGE_TITLES: Record<string, string> = {
  '/': `${SITE.name}: brain metastasis segmentation on MRI`,
  '/results': `Results · ${SITE.name}`,
  '/about': `About · ${SITE.name}`,
};

/** Path of the three pages with trailing slashes removed (`/about/` is the About page too). */
export const pageKey = (pathname: string): string => (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname) || '/';

/** Title and canonical address of a page. The canonical address never carries the viewer's query parameters. */
export function pageMeta(pathname: string): { title: string; canonical: string } {
  const key = pageKey(pathname);
  return { title: PAGE_TITLES[key] ?? PAGE_TITLES['/'], canonical: `${SITE.url}${key === '/' ? '/' : key}` };
}
