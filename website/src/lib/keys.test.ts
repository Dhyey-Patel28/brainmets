import { describe, expect, it } from 'vitest';
import { cycleIndex, radioTarget, viewerKeyAction } from './keys';

describe('radio-group keyboard behaviour (segmented controls)', () => {
  const enabled = [0, 1, 3]; // option 2 is disabled
  it('arrow keys move to the next / previous enabled option and wrap', () => {
    expect(radioTarget(enabled, 0, 'ArrowRight')).toBe(1);
    expect(radioTarget(enabled, 1, 'ArrowDown')).toBe(3); // skips the disabled option
    expect(radioTarget(enabled, 3, 'ArrowRight')).toBe(0); // wraps
    expect(radioTarget(enabled, 0, 'ArrowLeft')).toBe(3);
    expect(radioTarget(enabled, 3, 'ArrowUp')).toBe(1);
  });
  it('Home and End jump to the first and last enabled option', () => {
    expect(radioTarget(enabled, 1, 'Home')).toBe(0);
    expect(radioTarget(enabled, 1, 'End')).toBe(3);
  });
  it('leaves other keys alone, so Tab and typing keep their normal meaning', () => {
    for (const k of ['Tab', 'Enter', ' ', 'a', 'PageUp', 'Escape']) expect(radioTarget(enabled, 0, k)).toBeNull();
    expect(radioTarget([], 0, 'ArrowRight')).toBeNull();
  });
  it('copes with a selection that is not enabled', () => {
    expect(radioTarget(enabled, 2, 'ArrowRight')).toBe(0);
    expect(radioTarget(enabled, 2, 'ArrowLeft')).toBe(0);
  });
});

describe('slice and region keys while a viewer has focus', () => {
  const k = (key: string, extra: object = {}) => viewerKeyAction({ key, ...extra }, true);
  it('steps by one, Shift by five', () => {
    expect(k('ArrowUp')).toEqual({ kind: 'step', delta: 1 });
    expect(k('PageDown')).toEqual({ kind: 'step', delta: -1 });
    expect(k('ArrowRight', { shiftKey: true })).toEqual({ kind: 'step', delta: 5 });
    expect(k('ArrowLeft', { shiftKey: true })).toEqual({ kind: 'step', delta: -5 });
  });
  it('Home and End jump to the first and last slice; brackets move between regions', () => {
    expect(k('Home')).toEqual({ kind: 'edge', to: 'first' });
    expect(k('End')).toEqual({ kind: 'edge', to: 'last' });
    expect(k(']')).toEqual({ kind: 'region', dir: 1 });
    expect(k('[')).toEqual({ kind: 'region', dir: -1 });
  });
  it('slice keys do nothing in the 3D view, but region keys still work', () => {
    expect(viewerKeyAction({ key: 'ArrowUp' }, false)).toBeNull();
    expect(viewerKeyAction({ key: ']' }, false)).toEqual({ kind: 'region', dir: 1 });
  });
  it('never takes browser or system shortcuts', () => {
    for (const mod of ['ctrlKey', 'altKey', 'metaKey']) {
      expect(k('ArrowUp', { [mod]: true })).toBeNull();
      expect(k(']', { [mod]: true })).toBeNull();
    }
  });
  it('ignores unrelated keys such as letters and Tab', () => {
    for (const key of ['a', 'Tab', 'Enter', ' ', 'Escape']) expect(k(key)).toBeNull();
  });
});

describe('cycling through regions', () => {
  it('wraps in both directions and starts sensibly from nothing selected', () => {
    expect(cycleIndex(3, -1, 1)).toBe(0);
    expect(cycleIndex(3, -1, -1)).toBe(2);
    expect(cycleIndex(3, 2, 1)).toBe(0);
    expect(cycleIndex(3, 0, -1)).toBe(2);
    expect(cycleIndex(0, -1, 1)).toBe(-1);
  });
});
