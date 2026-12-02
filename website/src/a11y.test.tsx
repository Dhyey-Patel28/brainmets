import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BurdenChart, CountBars, IntervalChart } from './components/ResultCharts';
import { ArchitectureDiagram, ARCHITECTURE_TEXT, FusionSimulator, SplitDiagram, TaskExplorer } from './components/AboutVisuals';
import { research } from './lib/research';

/** Source-level accessibility checks that need no browser: text alternatives for charts and a floor for text size. */
describe('charts carry a text alternative with their values', () => {
  const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
  it('score chart: every model with its Dice and IoU', () => {
    const out = html(createElement(IntervalChart, { rows: research.official, selected: 'proposed', onSelect: () => undefined }));
    expect(out).toMatch(/role="img"/);
    for (const r of research.official) {
      expect(out).toContain(`Dice ${r.meanDice.toFixed(3)} (interval ${r.dice95[0].toFixed(3)} to ${r.dice95[1].toFixed(3)}), IoU ${r.meanIou.toFixed(3)}`);
    }
  });
  it('burden chart: every group and model value', () => {
    const out = html(createElement(BurdenChart, { groups: research.sizeGroups }));
    expect(out).toMatch(/role="img"/);
    for (const g of research.sizeGroups) { expect(out).toContain(g.label); expect(out).toContain(`${g.nPatients} patients`); }
    expect(out).toContain(research.sizeGroups[0].meanDice.proposed.toFixed(3));
  });
  it('count bars: plain text counts that do not depend on colour', () => {
    const p = research.official.find((r) => r.model === 'proposed')!;
    const out = html(createElement(CountBars, { title: 'Small regions only', note: 'n', rows: research.official, total: p.smallRegions, valueOf: (r) => r.smallCovered }));
    expect(out).toContain(`Multitask ResNet50 ${p.smallCovered} of ${p.smallRegions}`);
    expect(out).toContain(`${p.smallCovered}<small> of ${p.smallRegions}</small>`);
  });
  it('architecture diagram: the description lists every stage the diagram draws', () => {
    const out = html(createElement(ArchitectureDiagram));
    expect(out).toMatch(/role="img"/);
    for (const t of ARCHITECTURE_TEXT) expect(out).toContain(t.replace(/&/g, '&amp;'));
    for (const word of ['FLAIR', 'T1c', 'T2', 'ResNet50', 'Whole tumor', 'Tumor core', 'Edema', 'Fusion', 'Threshold']) expect(out).toContain(word);
    expect(out).not.toMatch(/attention|activation map|saliency|confidence map/i); // nothing invented
  });
  it('partition diagram and schematics are described in text', () => {
    expect(html(createElement(SplitDiagram, { train: 140, validation: 30, test: 30 }))).toMatch(/200 patients: 140 for training, 30 for validation and 30 for testing/);
    expect(html(createElement(TaskExplorer))).toMatch(/not patient data/);
    expect(html(createElement(FusionSimulator))).toMatch(/made-up probabilities/);
  });
});

describe('text size floor', () => {
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  it('no CSS text is set below 12 px (0.75rem)', () => {
    const small: string[] = [];
    for (const m of css.matchAll(/font-size:\s*([\d.]+)(rem|px)/g)) {
      const px = m[2] === 'rem' ? parseFloat(m[1]) * 16 : parseFloat(m[1]);
      if (px < 12 - 1e-9) small.push(m[0]);
    }
    expect(small).toEqual([]);
  });
  it('no shorthand font declaration is below 12 px', () => {
    const small: string[] = [];
    for (const m of css.matchAll(/font:\s*(?:italic |\d{3} )?([\d.]+)px/g)) if (parseFloat(m[1]) < 12) small.push(m[0]);
    expect(small).toEqual([]);
  });
});
