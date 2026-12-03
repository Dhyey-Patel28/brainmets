import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { ScrollRegion } from './components/ScrollRegion';
import { MENU_BREAKPOINT, SiteNav } from './components/SiteNav';

/**
 * Responsive layout. These are structural guards for the rules that keep the site usable on phones and tablets: the
 * navigation menu, the stylesheet rules that stop overflow and keep touch controls reachable, and the intentional
 * scroll regions. (Pixel-level behaviour is checked in a real browser; these fail if the rules are removed or weakened.)
 */
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(path.join(siteRoot, 'src', 'styles.css'), 'utf8');
const src = (...p: string[]) => readFileSync(path.join(siteRoot, 'src', ...p), 'utf8');
const nav = (url = '/') => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [url] }, createElement(SiteNav)));

/** The text of every rule block inside `@media (<query>) { … }` (balanced braces), concatenated. */
function mediaBlocks(query: string): string {
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const at = css.indexOf(`@media (${query})`, from);
    if (at < 0) break;
    const open = css.indexOf('{', at);
    let depth = 1, i = open + 1;
    while (i < css.length && depth) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
    out.push(css.slice(open + 1, i - 1));
    from = i;
  }
  return out.join('\n');
}

describe('navigation menu', () => {
  it('renders the three pages as real links and a labelled, collapsed menu button', () => {
    const html = nav();
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/results"');
    expect(html).toContain('href="/about"');
    for (const label of ['Explore', 'Results', 'About']) expect(html).toContain(`>${label}</a>`);
    expect(html).toMatch(/<button[^>]*class="menu-btn"[^>]*aria-expanded="false"[^>]*aria-controls="site-menu"/);
    expect(html).toContain('aria-label="Open menu"');
    expect(html).toContain('id="site-menu"');
    expect(html).toContain('aria-label="Primary"');
    expect(html).not.toContain('site-nav open'); // closed on first render
  });
  it('highlights the current page', () => {
    expect(nav('/results')).toMatch(/class="active"[^>]*>Results</);
    expect(nav('/about')).toMatch(/class="active"[^>]*>About</);
    expect(nav('/')).toMatch(/class="active"[^>]*>Explore</);
  });
  it('is part of the page header, next to the brand', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/about'] }, createElement(App)));
    expect(html).toContain('aria-label="BrainMets, home"');
    expect(html).toContain('class="menu-btn"');
  });
  it('keeps the dropdown hidden until opened, with enough specificity to beat the wide-bar rules', () => {
    expect(MENU_BREAKPOINT).toBe(600);
    const narrow = mediaBlocks(`max-width: ${MENU_BREAKPOINT}px`);
    // `.topbar nav` (0,1,1) must not out-rank the hiding rule, or the menu would always be open
    expect(narrow).toMatch(/\.topbar \.site-nav \{[^}]*display: none/);
    expect(narrow).toMatch(/\.topbar \.site-nav\.open \{[^}]*display: flex/);
    expect(narrow).toMatch(/\.menu-btn \{[^}]*display: inline-flex/);
    expect(css).toMatch(/\.menu-btn \{ display: none/); // hidden on wide screens
  });
  it('has touch-sized menu items and button', () => {
    expect(mediaBlocks('max-width: 600px')).toMatch(/\.topbar nav a \{[^}]*min-height: 48px/);
    expect(css).toMatch(/\.menu-btn \{[^}]*width: 44px; height: 44px/);
  });
  it('closes on Escape, outside press, link choice, page change and widening', () => {
    const code = src('components', 'SiteNav.tsx');
    expect(code).toContain("e.key !== 'Escape'");
    expect(code).toContain('pointerdown');
    expect(code).toContain('onClick={() => setOpen(false)}');
    expect(code).toContain('[pathname]');
    expect(code).toContain('matchMedia');
  });
});

describe('stylesheet guards against overflow and unreachable controls', () => {
  it('never hides overflow on the page itself', () => {
    expect(css).not.toMatch(/(^|\n)\s*(html|body)\s*(,[^{]*)?\{[^}]*overflow-x:\s*hidden/);
    expect(css).not.toMatch(/(^|\n)\s*\.app\s*\{[^}]*overflow-x:\s*hidden/);
  });
  it('stacks the two viewer panels and keeps the slice control reachable', () => {
    const stacked = mediaBlocks('max-width: 960px');
    expect(stacked).toMatch(/\.panels\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(stacked).toMatch(/\.slice\s*\{[^}]*position:\s*sticky/);
    expect(stacked).toContain('safe-area-inset-bottom');
  });
  it('lets touch scroll the page by default and only scans when asked', () => {
    expect(css).toMatch(/\.vp\[data-touch='page'\][^{]*\{[^}]*touch-action:\s*pan-y/);
    expect(css).toMatch(/\.vp\[data-touch='scan'\][^{]*\{[^}]*touch-action:\s*none/);
    const vp = src('components', 'ViewerPanel.tsx');
    expect(vp).toContain("'touchstart'");
    expect(vp).toContain('stopPropagation');
    expect(vp).toContain('ResizeObserver'); // canvases re-fit when the layout changes
  });
  it('re-frames both viewers when their size changes, keeping them in sync', () => {
    const explore = src('pages', 'Explore.tsx');
    expect(explore.match(/onResize=\{\(nv\) => applyTo\(nv\)\}/g)?.length).toBe(2);
    expect(explore.match(/touchPage=\{!touchScan\}/g)?.length).toBe(2);
    expect(explore).toContain('viewer-block');
  });
  it('wraps long unbroken text instead of widening the page', () => {
    expect(css).toMatch(/overflow-wrap:\s*(anywhere|break-word)/);
  });
  it('uses content-driven columns for wide groups', () => {
    expect(css).toMatch(/\.count-pair \{[^}]*auto-fit, minmax\(min\(100%, 330px\), 1fr\)/);
    expect(css).toMatch(/\.seg\.tabs button \{[^}]*white-space:\s*normal/);
  });
  it('keeps the desktop column width of the task switch, narrowing only below it', () => {
    expect(css).toMatch(/\.tasks \{ display: grid; grid-template-columns: minmax\(0, 360px\) minmax\(0, 1fr\)/);
    expect(mediaBlocks('max-width: 1100px')).toMatch(/\.tasks \{[^}]*minmax\(0, 300px\)/);
  });
});

describe('scroll regions for genuinely wide content', () => {
  it('is a labelled, keyboard-focusable region', () => {
    const html = renderToStaticMarkup(createElement(ScrollRegion, { label: 'All official metrics', className: 'wide-table', children: createElement('table') }));
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="All official metrics"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('class="scroll-box"');
    expect(html).not.toContain('Scroll sideways'); // the hint appears only once content really overflows
  });
  it('scrolls only the box, with an edge cue, never the page', () => {
    expect(css).toMatch(/\.scroll-box \{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/\.scroll-box:focus-visible/);
  });
  it('wraps the wide tables on Results and the architecture diagram on About', () => {
    const results = src('pages', 'Results.tsx');
    expect(results.match(/<ScrollRegion/g)?.length).toBeGreaterThanOrEqual(4);
    expect(src('pages', 'About.tsx')).toContain('<ScrollRegion className="arch-scroll"');
  });
});

describe('charts', () => {
  it('switch to a compact, real-size layout on narrow screens and keep the wide one otherwise', () => {
    const charts = src('components', 'ResultCharts.tsx');
    expect(charts).toContain('useWidth');
    expect(charts).toMatch(/interval-chart compact/);
    expect(charts).toMatch(/burden-chart compact/);
    expect(charts).toContain('chart-box');
    const hook = src('lib', 'useWidth.ts');
    expect(hook).toContain('ResizeObserver');
    expect(hook).toContain('fallback = 1000'); // server rendering and first paint use the wide layout
  });
});
