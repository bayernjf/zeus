import { describe, expect, it } from 'vitest';
import { unknownText } from './unknown-text.js';

describe('unknownText', () => {
  it('keeps primitive stringification', () => {
    expect(unknownText('value')).toBe('value');
    expect(unknownText(42)).toBe('42');
    expect(unknownText(true)).toBe('true');
    expect(unknownText(null)).toBe('null');
    expect(unknownText(undefined)).toBe('undefined');
  });

  it('serializes structured values instead of rendering [object Object]', () => {
    expect(unknownText({ ok: false })).toBe('{"ok":false}');
    expect(unknownText(['a', 1])).toBe('["a",1]');
  });

  it('falls back to a tag for cyclic values and functions', () => {
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    expect(unknownText(cycle)).toBe('[object Object]');
    expect(unknownText(() => undefined)).toBe('[function]');
  });
});
