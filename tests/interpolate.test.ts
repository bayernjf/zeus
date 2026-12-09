import { describe, expect, it } from 'vitest';
import { interpolate, interpolateDeep, parsePath } from '../src/core/orchestrator/interpolate.js';

/**
 * Ported from the source product's connector data channel tests
 * (connectors-engine.test.ts, 6 cases): the same payload must be addressable by
 * its shortcut name and by the producing node's namespace, arrays are 0-based,
 * and anything missing renders as a blank rather than a leftover placeholder.
 */

const filePayload = { name: 'doc-1.txt', content: '合同甲' };
const filesPayload = [
  { name: 'doc-1.txt', content: '合同甲' },
  { name: 'doc-2.txt', content: '合同乙' },
];
const rowsPayload = [
  { name: 'alpha', amount: 1.5 },
  { name: 'beta', amount: 2.5 },
];

describe('connector data channel', () => {
  it('addresses one document by shortcut and by array index', () => {
    const scope = { shortcuts: { file: filePayload, files: filesPayload } };
    expect(interpolate('[${file.name}][${files[1].content}]', scope)).toBe('[doc-1.txt][合同乙]');
  });

  it('addresses query rows the same way', () => {
    const scope = { shortcuts: { row: rowsPayload[0], rows: rowsPayload } };
    expect(interpolate('[${row.name}][${rows[1].amount}]', scope)).toBe('[alpha][2.5]');
  });

  it('reads a submitted form field by name, and renders a missing one blank', () => {
    const scope = { shortcuts: { form: { orderId: 'A-1' } } };
    expect(interpolate('[${form.orderId}][${form.note}]', scope)).toBe('[A-1][]');
  });

  it('reaches a node custom field through its namespace', () => {
    const scope = { nodes: { intake: { custom: { 来源文件: 'note.txt' } } } };
    expect(interpolate('[${intake.custom.来源文件}]', scope)).toBe('[note.txt]');
  });

  it('keeps the node namespace when the type shortcut is unavailable', () => {
    // Two sources of one type disable the shortcut; the node id still resolves.
    const scope = { nodes: { 'in2': { data: [{ name: 'twin.txt' }, { name: 'other.txt' }] } } };
    expect(interpolate('[${file.name}][${in2.data[0].name}]', scope)).toBe('[][twin.txt]');
  });

  it('leaves no placeholder behind when the whole scope is empty', () => {
    expect(interpolate('a ${unknown.path} b', {})).toBe('a  b');
  });
});

describe('path parsing', () => {
  it('splits keys and numeric indexes', () => {
    expect(parsePath('rows[1].amount')).toEqual([
      { kind: 'key', name: 'rows' },
      { kind: 'index', at: 1 },
      { kind: 'key', name: 'amount' },
    ]);
  });

  it('rejects malformed paths instead of guessing', () => {
    expect(parsePath('rows[]')).toBeNull();
    expect(parsePath('rows[1')).toBeNull();
    expect(parsePath('a.')).toBeNull();
    expect(parsePath('')).toBeNull();
  });
});

describe('deep interpolation', () => {
  it('walks objects and arrays but never rewrites keys', () => {
    const scope = { shortcuts: { file: filePayload } };
    const params = { prompt: '${file.content}', list: ['a-${file.name}', 2], '${file.name}': 'keep' };
    expect(interpolateDeep(params, scope)).toEqual({
      prompt: '合同甲',
      list: ['a-doc-1.txt', 2],
      '${file.name}': 'keep',
    });
  });

  it('serializes a structured value rather than rendering [object Object]', () => {
    const scope = { shortcuts: { form: { nested: { a: 1 } } } };
    expect(interpolate('${form.nested}', scope)).toBe('{"a":1}');
  });
});
