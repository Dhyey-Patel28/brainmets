import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { pageKey, pageMeta, SITE } from './content/site';
import { exploreLink } from './lib/examples';
import { cleanUrlFromHash } from './lib/legacyUrl';

/**
 * Routing. The site uses browser-history routing with clean addresses (/, /results, /about); viewer state is in the query
 * string. Old hash links are migrated, and the host rewrites exactly the page addresses (never a missing file) to index.html.
 */
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(siteRoot, '..');
const text = (...p: string[]) => readFileSync(path.join(...p), 'utf8');
const render = (url: string) => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] }, createElement(App)));

describe('old hash links become clean addresses', () => {
  const clean = (hash: string, search = '') => cleanUrlFromHash({ hash, search });
  it('maps each page', () => {
    expect(clean('#/')).toBe('/');
    expect(clean('#/results')).toBe('/results');
    expect(clean('#/about')).toBe('/about');
    expect(clean('#/results/')).toBe('/results/');
  });
  it('keeps every viewer parameter of a shared link, in order', () => {
    expect(clean('#/?case=DEMO-02&mri=t2f&model=proposed&view=coronal&err=1&at=104,76,40&zoom=4&guide=compare'))
      .toBe('/?case=DEMO-02&mri=t2f&model=proposed&view=coronal&err=1&at=104%2C76%2C40&zoom=4&guide=compare');
    expect(clean('#/about?x=1')).toBe('/about?x=1');
  });
  it('keeps parameters that were in the address before the #, and lets the route’s own parameters win', () => {
    expect(clean('#/', '?perf')).toBe('/?perf=');
    expect(clean('#/?case=DEMO-03', '?case=DEMO-01&perf=1')).toBe('/?case=DEMO-03&perf=1');
  });
  it('leaves everything else alone', () => {
    for (const h of ['', '#', '#top', '#results', '#about']) expect(clean(h), h).toBeNull();
  });
  it('never produces an address that could leave the site', () => {
    for (const h of ['#//evil.example/x', '#///evil.example', '#/\\evil.example', '#/%2e%2e/x', '#/a b', '#/..%2f']) {
      const out = clean(h);
      if (out !== null) expect(out.startsWith('/') && !out.startsWith('//'), h).toBe(true);
    }
    expect(clean('#//evil.example/x')).toBe('/evil.example/x'); // collapsed to a path on this site, never a host
  });
  it('is applied once before the router starts, with replaceState', () => {
    const main = text(siteRoot, 'src', 'main.tsx');
    expect(main).toMatch(/cleanUrlFromHash\(window\.location\)/);
    expect(main).toMatch(/history\.replaceState\(null, '', clean\)/);
    expect(main.indexOf('replaceState')).toBeLessThan(main.indexOf('createRoot('));
    expect(main).toMatch(/<BrowserRouter>/);
  });
});

describe('the pages have clean addresses', () => {
  it('navigation links carry no #', () => {
    for (const url of ['/', '/results', '/about']) {
      const html = render(url);
      for (const href of ['/', '/results', '/about']) expect(html, `${url}: link to ${href}`).toContain(`href="${href}"`);
      expect(html, url).not.toMatch(/href="#\//);
    }
  });
  it('each page renders its own content from its own address', () => {
    expect(render('/')).toMatch(/Loading|scans are not included|Same brain|explore/i);
    expect(render('/results')).toContain('A multitask ResNet50 reaches a mean Dice of');
    expect(render('/results/')).toContain('A multitask ResNet50 reaches a mean Dice of');
    const about = render('/about');
    expect(about).toContain('Data source, licence and changes');
    expect(about).toContain('github.com/Dhyey-Patel28/brainmets');
    expect(about).toContain('href="https://brainmets.vercel.app/"');
    expect(about).toContain('href="/licenses/demo-data-notice.txt"'); // root-relative, so it also works from /about/
  });
  it('guided examples on Results link to clean Explore addresses with the viewer state in the query', () => {
    const link = exploreLink({ caseId: 'DEMO-02', mri: 't1c', focus: [104, 76, 40], zoom: 4 } as never, 'proposed', { view: 'coronal' });
    expect(link).toBe('/?case=DEMO-02&model=proposed&mri=t1c&at=104%2C76%2C40&zoom=4&view=coronal');
    expect(link).not.toContain('#');
    const results = render('/results');
    expect(results).not.toMatch(/href="#\//);
  });
  it('titles and canonical addresses follow the page, without viewer parameters', () => {
    expect(pageMeta('/')).toEqual({ title: 'BrainMets: brain metastasis segmentation on MRI', canonical: 'https://brainmets.vercel.app/' });
    expect(pageMeta('/results')).toEqual({ title: 'Results · BrainMets', canonical: 'https://brainmets.vercel.app/results' });
    expect(pageMeta('/about/')).toEqual({ title: 'About · BrainMets', canonical: 'https://brainmets.vercel.app/about' });
    expect(pageKey('/')).toBe('/');
  });
  it('there is no hash router anywhere in the source, and no code reads location.hash except the migration', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : []; });
    for (const f of walk(path.join(siteRoot, 'src')).filter((p) => !/\.test\.tsx?$/.test(p))) {
      const code = readFileSync(f, 'utf8');
      expect(code, f).not.toMatch(/HashRouter|createHashRouter/);
      if (!/legacyUrl\.ts$/.test(f)) expect(code, f).not.toMatch(/location\.hash/);
    }
  });
});

describe('Vercel rewrites: pages only, never missing files', () => {
  const cfg = JSON.parse(text(siteRoot, 'vercel.json')) as { rewrites: { source: string; destination: string }[]; headers: { source: string }[] };
  /** The sources are plain addresses; a source matches exactly that path. */
  const rewritten = (url: string) => cfg.rewrites.some((r) => r.source === url.split('?')[0]);
  it('rewrites exactly the page addresses to index.html', () => {
    expect(cfg.rewrites.map((r) => r.source).sort()).toEqual(['/about', '/about/', '/results', '/results/']);
    for (const r of cfg.rewrites) expect(r.destination).toBe('/index.html');
  });
  it('uses no pattern or catch-all that could swallow a missing file', () => {
    for (const r of cfg.rewrites) expect(r.source, r.source).toMatch(/^\/[a-z]+\/?$/);
    for (const r of cfg.rewrites) expect(r.source + r.destination, r.source).not.toMatch(/[()*:]/);
  });
  it('missing scans, private paths and missing assets are not rewritten (they stay 404)', () => {
    for (const url of ['/data/demo/cases/DEMO-02/missing.nii.gz', '/data/demo/manifest.json.bak', '/data/real/manifest.json', '/private/id_map.local.json', '/demo-data/ALLOWLIST.json', '/assets/missing.js', '/licenses/missing.txt', '/favicon.ico', '/results.html', '/resultsx', '/about/x', '/index.html.map'])
      expect(rewritten(url), url).toBe(false);
    for (const url of ['/results', '/results/', '/about', '/about/', '/about?x=1']) expect(rewritten(url), url).toBe(true);
  });
  it('caching and security headers are unchanged: assets immutable, data cached, a security rule for every path', () => {
    const sources = cfg.headers.map((h) => h.source);
    for (const s of ['/assets/(.*)', '/data/(.*)', '/data/demo/manifest.json', '/(.*)']) expect(sources).toContain(s);
    expect(text(siteRoot, 'vercel.json')).toMatch(/public, max-age=31536000, immutable/);
    expect(text(siteRoot, 'vercel.json')).toMatch(/X-Frame-Options/);
  });
  it('the app is served from the domain root, so pages one level down still find their files', () => {
    expect(text(siteRoot, 'vite.config.ts')).toMatch(/base: '\/'/);
    expect(text(siteRoot, 'index.html')).toMatch(/href="\/favicon\.svg"/);
    expect(text(siteRoot, 'src', 'lib', 'session.ts')).toMatch(/import\.meta\.env\.BASE_URL/);
  });
});

describe('project identity and links', () => {
  const html = text(siteRoot, 'index.html');
  it('page metadata uses the live address', () => {
    expect(html).toContain('<link rel="canonical" href="https://brainmets.vercel.app/" />');
    expect(html).toContain('<meta property="og:url" content="https://brainmets.vercel.app/" />');
    expect(html).toMatch(/<meta name="description" content="[^"]{40,}"/);
    expect(html).toContain('<meta property="og:site_name" content="BrainMets" />');
    expect(html).toContain('<meta name="twitter:card" content="summary" />');
    expect(html).toContain('<title>BrainMets: brain metastasis segmentation on MRI</title>');
  });
  it('the constants name the live site and the public repository', () => {
    expect(SITE.url).toBe('https://brainmets.vercel.app');
    expect(SITE.repository).toBe('https://github.com/Dhyey-Patel28/brainmets');
    expect(SITE.name).toBe('BrainMets');
  });
  it('both READMEs link the live website prominently, at the top', () => {
    for (const f of [path.join(repoRoot, 'README.md'), path.join(siteRoot, 'README.md')]) {
      if (!existsSync(f)) continue;
      const top = text(f).split('\n').slice(0, 8).join('\n');
      expect(top, f).toContain('https://brainmets.vercel.app/');
      expect(top, f).toContain('https://github.com/Dhyey-Patel28/brainmets');
    }
  });
  it('no maintained file still names the old repository, the old website address or the old package name; source files use no hash addresses', () => {
    const stale = [['BrainMets', 'Segmentation'].join(''), ['brain-mets', 'segmentation.vercel.app'].join('-'), ['brainmets', 'explorer'].join('-')];
    const docs = [path.join(repoRoot, 'README.md'), path.join(siteRoot, 'README.md'), path.join(siteRoot, 'docs', 'DEPLOYMENT.md'), path.join(siteRoot, 'docs', 'DEVELOPER.md')];
    const source = [path.join(siteRoot, 'index.html'), path.join(siteRoot, 'package.json'), path.join(siteRoot, 'vite.config.ts'), path.join(siteRoot, 'src', 'pages', 'About.tsx'), path.join(siteRoot, 'src', 'main.tsx'), path.join(siteRoot, 'src', 'App.tsx')];
    for (const f of [...docs, ...source].filter(existsSync)) for (const x of stale) expect(text(f), `${path.basename(f)} contains ${x}`).not.toContain(x);
    for (const f of source) expect(text(f), `${path.basename(f)} uses a hash address`).not.toContain('/#/');
  });
});
