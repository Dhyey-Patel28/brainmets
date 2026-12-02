import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Ajv from 'ajv/dist/2020.js';
import { validateManifest } from './manifest';
import { buildSyntheticBundle } from '../synthetic/syntheticCase';

const schema = JSON.parse(readFileSync(new URL('../../schema/case-manifest.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const good = () => clone(buildSyntheticBundle().manifest);

/** Each mutation is rejected by BOTH the published JSON Schema and the runtime validator. */
const mutations: [string, (m: ReturnType<typeof good>) => void][] = [
  ['absolute path', (m) => { m.cases[0].annotation.path = '/etc/annotation.nii'; }],
  ['url path', (m) => { m.cases[0].modalities[0].path = 'https://example.com/a.nii.gz'; }],
  ['parent traversal', (m) => { m.cases[0].modalities[0].path = 'a/../../b.nii'; }],
  ['wrong extension', (m) => { m.cases[0].annotation.path = 'a.png'; }],
  ['original patient id', (m) => { m.cases[0].id = 'BraTS-MET-99999-999'; }],
  ['unknown modality', (m) => { (m.cases[0].modalities[0] as { key: string }).key = 'dwi'; }],
  ['bad target', (m) => { (m.cases[0].models[0] as { target: string }).target = 'tumor'; }],
  ['bad grid', (m) => { (m.cases[0].models[0] as { scoreGrid: string }).scoreGrid = 'resized-999'; }],
  ['dice out of range', (m) => { m.cases[0].models[0].savedMetric = { dice: 1.5, source: 's' }; }],
  ['research origin on synthetic partition', (m) => { m.cases[0].origin = 'research'; }],
  ['synthetic model without note', (m) => { delete m.cases[0].models[0].note; }],
  ['wrong schemaVersion', (m) => { m.schemaVersion = 2; }],
  ['empty cases', (m) => { m.cases = []; }],
  ['affine of wrong length', (m) => { m.cases[0].affine = [1, 2, 3]; }],
];

describe('JSON Schema and runtime validator agree', () => {
  it('both accept the synthetic manifest', () => {
    expect(validate(good())).toBe(true);
    expect(validateManifest(good()).ok).toBe(true);
  });
  it('both accept a research case with a missing prediction path', () => {
    const m = good();
    const c = m.cases[0];
    c.origin = 'research'; c.partition = 'test'; c.id = 'DEMO-01';
    c.models = [{ id: 'proposed', name: 'Proposed ResNet50', notebook: '24', target: 'whole', scoreGrid: 'native', metricDefinition: 'whole-tumour Dice', threshold: 0.5, savedMetric: { dice: 0.5, iou: 0.33, source: 'x.csv' } }];
    expect(validate(m)).toBe(true);
    expect(validateManifest(m).errors).toEqual([]);
  });
  for (const [name, mutate] of mutations) {
    it(`both reject: ${name}`, () => {
      const m = good();
      mutate(m);
      expect(validate(m), `schema accepted "${name}"`).toBe(false);
      expect(validateManifest(m).ok, `validator accepted "${name}"`).toBe(false);
    });
  }
});
