import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { githubUrl, PROJECT, PROJECT_DESCRIPTION, TEAM } from './team';
import { SplitDiagram } from '../components/AboutVisuals';
import { BrainMark } from '../components/BrainMark';

describe('team', () => {
  it('lists the three authors in report order, equally, with their profile links', () => {
    expect(TEAM.map((t) => [t.name, githubUrl(t)])).toEqual([
      ['Isaac Mullison', 'https://github.com/im117'],
      ['Dhyey Patel', 'https://github.com/Dhyey-Patel28'],
      ['Nadin Agour', 'https://github.com/nagour'],
    ]);
    expect(new Set(TEAM.map((t) => t.role))).toEqual(new Set(['Project author']));
    expect(Object.keys(TEAM[0]).sort()).toEqual(['github', 'name', 'role']); // no contribution shares, no extra links
    expect(PROJECT.institution).toBe('Eastern Michigan University');
  });
  it('uses the shared project description verbatim', () => {
    expect(PROJECT_DESCRIPTION).toBe('BrainMets is a graduate computer vision group project exploring multimodal MRI, neural network segmentation, experimental evaluation and interactive scientific visualization.');
  });
  it('loads nothing from GitHub: the page only links to profiles', () => {
    const about = readFileSync(new URL('../pages/About.tsx', import.meta.url), 'utf8');
    expect(about).not.toMatch(/avatars\.githubusercontent|api\.github\.com|fetch\(/);
    expect(about).toMatch(/rel="noopener noreferrer"/);
  });
});

describe('split visual', () => {
  it('shows counts and percentages, one square per patient', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SplitDiagram, { train: 140, validation: 30, test: 30 })));
    expect(html).toMatch(/140 patients · 70%/);
    expect(html.match(/30 patients · 15%/g)).toHaveLength(2);
    expect((html.match(/<i class="(train|val|test)"><\/i>/g) ?? []).length).toBe(200);
    expect(html).toMatch(/Held-out test/);
  });
});

describe('logo', () => {
  it('is an unlabelled mark drawn without gradients and matches the favicon drawing', () => {
    const svg = renderToStaticMarkup(createElement(BrainMark));
    const favicon = readFileSync(new URL('../../public/favicon.svg', import.meta.url), 'utf8');
    expect(svg).not.toMatch(/<text|gradient/i);
    expect(favicon).not.toMatch(/<text|gradient/i);
    const hemi = svg.match(/d="(M30 13[^"]*)"/)![1];
    expect(favicon).toContain(hemi);
    expect(readFileSync(new URL('../../index.html', import.meta.url), 'utf8')).toMatch(/rel="icon"[^>]*href="\/favicon\.svg"/);
  });
});
