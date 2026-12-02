import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NB52, NB53 } from './notebooks';
import { research } from '../lib/research';

describe('NB52 component-aware fine-tuning', () => {
  const by = Object.fromEntries(NB52.arms.map((a) => [a.id, a]));
  it('records the reported validation scores', () => {
    expect(by.parent.dice).toBe(0.606391); expect(by.parent.smallRecall).toBe(0.1867);
    expect(by.control.dice).toBe(0.598963); expect(by.control.smallRecall).toBe(0.16);
    expect(by.component.dice).toBe(0.596915); expect(by.component.smallRecall).toBe(0.2);
    expect(NB52.extraEpochs).toBe(6);
  });
  it('neither arm beats the parent on Dice, and component-aware training has the best small-region recall', () => {
    expect(by.control.dice).toBeLessThan(by.parent.dice);
    expect(by.component.dice).toBeLessThan(by.parent.dice);
    expect(by.component.smallRecall).toBeGreaterThan(Math.max(by.parent.smallRecall, by.control.smallRecall));
  });
  it('does not touch the official results or the exploratory snapshot', () => {
    expect(research.official.find((o) => o.model === 'proposed')!.meanDice).toBeCloseTo(0.6366638500328927, 12);
    expect(research.exploratory.some((e) => /nb5[23]/.test(e.id))).toBe(false);
  });
});

describe('NB53 nnU-Net v2 ResEnc M', () => {
  it('has no scores: no numbers appear in its text', () => {
    expect(JSON.stringify(NB53)).not.toMatch(/\d+\.\d+|\d+%/);
    expect(NB53.outcome).toMatch(/No native-grid validation results/);
    expect(NB53.outcome).toMatch(/never accessed/);
  });
  it('the page leaves its pseudo Dice out of every chart', () => {
    const results = readFileSync(new URL('../pages/Results.tsx', import.meta.url), 'utf8');
    expect(results).toMatch(/pseudo Dice is therefore left out/);
    expect(readFileSync(new URL('../components/ResultCharts.tsx', import.meta.url), 'utf8')).not.toMatch(/NB53|nnU-?Net/i);
  });
});
