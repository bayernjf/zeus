import { describe, expect, it } from 'vitest';
import { DEFAULT_MAX_SHIFT, parseArgs, repinText } from '../scripts/repin-doc-anchors.mjs';

/** An in-memory source tree: path -> file text. */
function tree(files: Record<string, string>) {
  const names = Object.keys(files);
  return {
    read: (path: string) => (files[path] ?? '').split('\n'),
    exists: (path: string) => names.includes(path),
    sources: names,
  };
}

/** `count` comment lines, with the verification word on line `wordLine` (1-based). */
function source(count: number, wordLine?: number): string {
  return Array.from({ length: count }, (_, index) => (index + 1 === wordLine ? 'export function target() {}' : `// line ${index + 1}`)).join(
    '\n',
  );
}

describe('repin-doc-anchors', () => {
  it('leaves an anchor whose range still holds the word untouched', () => {
    const text = 'see `src/a.ts:3-3 #target` here';
    const result = repinText(text, { ...tree({ 'src/a.ts': source(10, 3) }) });
    expect(result.text).toBe(text);
    expect(result.repins).toEqual([]);
    expect(result.stuck).toEqual([]);
    expect(result.anchors).toBe(1);
    expect(result.singleLine).toBe(1);
  });

  it('moves a single-line anchor to the word and keeps the single-line spelling', () => {
    // Two lines were inserted above the word: 3 -> 5.
    const result = repinText('`src/a.ts:3 #target`', { ...tree({ 'src/a.ts': source(10, 5) }) });
    expect(result.text).toBe('`src/a.ts:5 #target`');
    expect(result.repins).toEqual([
      expect.objectContaining({ written: 'src/a.ts', token: 'target', from: 3, to: 3, nextFrom: 5, nextTo: 5, shift: 2, line: 1 }),
    ]);
  });

  it('keeps the range length of a multi-line anchor that started on the word', () => {
    // The range used to be lines 4-7 with the word on its first line; the block
    // moved down 5, far enough that the word left the old range entirely.
    const result = repinText('`src/a.ts:4-7 #target`', { ...tree({ 'src/a.ts': source(20, 9) }) });
    expect(result.text).toBe('`src/a.ts:9-12 #target`');
  });

  it('leaves a range alone while the word is still inside it, as the gate does', () => {
    // Moved down 3 inside a 4-line range: the word is no longer on the first
    // line, but the cited range still holds it, so nothing is red.
    const text = '`src/a.ts:4-7 #target`';
    expect(repinText(text, { ...tree({ 'src/a.ts': source(20, 7) }) }).text).toBe(text);
  });

  it('clamps a range that would run past the end of the file', () => {
    const result = repinText('`src/a.ts:3-6 #target`', { ...tree({ 'src/a.ts': source(10, 10) }) });
    expect(result.text).toBe('`src/a.ts:10-10 #target`');
  });

  it('repins an anchor whose range already runs past the end of a shortened file', () => {
    const result = repinText('`src/a.ts:30-30 #target`', { ...tree({ 'src/a.ts': source(10, 5) }) });
    expect(result.text).toBe('`src/a.ts:5-5 #target`');
    expect(result.repins[0]?.shift).toBe(-25);
  });

  it('picks the nearest line when the word occurs more than once', () => {
    const lines = source(60).split('\n');
    lines[14] = 'export function target() {}';
    lines[49] = 'export function target() {}';
    const result = repinText('`src/a.ts:12-12 #target`', { ...tree({ 'src/a.ts': lines.join('\n') }) });
    expect(result.text).toBe('`src/a.ts:15-15 #target`');
  });

  it('leaves the anchor alone when the file no longer contains the word', () => {
    const text = '`src/a.ts:3-3 #target`';
    const result = repinText(text, { ...tree({ 'src/a.ts': source(10) }) });
    expect(result.text).toBe(text);
    expect(result.repins).toEqual([]);
    expect(result.stuck).toEqual([expect.objectContaining({ line: 1, token: 'target', reason: expect.stringContaining('no longer contains') })]);
  });

  it('leaves the anchor alone when the word only survives beyond the shift limit', () => {
    const files = { 'src/a.ts': source(60, 45) };
    const text = '`src/a.ts:3-3 #target`';
    expect(repinText(text, { ...tree(files), maxShift: 10 }).text).toBe(text);
    expect(repinText(text, { ...tree(files), maxShift: 10 }).stuck[0]?.reason).toContain('42 lines away (limit 10)');
    expect(repinText(text, { ...tree(files) }).text).toBe('`src/a.ts:45-45 #target`');
  });

  it('resolves a short path that matches exactly one source and keeps the short spelling', () => {
    const result = repinText('`dataDomain/store.ts:2-4 #isInsideRoot`', {
      ...tree({ 'src/dataDomain/store.ts': source(12, 6).replaceAll('target', 'isInsideRoot') }),
    });
    expect(result.text).toBe('`dataDomain/store.ts:6-8 #isInsideRoot`');
  });

  it('refuses a short path shared by several files', () => {
    const text = '`org/store.ts:2-2 #isInsideRoot`';
    const result = repinText(text, {
      ...tree({ 'src/core/org/store.ts': source(5), 'src/board/org/store.ts': source(5) }),
    });
    expect(result.text).toBe(text);
    expect(result.stuck).toEqual([expect.objectContaining({ reason: 'short path has 2 candidates' })]);
    expect(result.anchors).toBe(0);
  });

  it('skips a bare file name, which the gate leaves out of scope as well', () => {
    const text = 'see `store.ts:3-3 #scan` and `src/a.ts:2-2 #target`';
    const result = repinText(text, { ...tree({ 'src/a.ts': source(10, 4) }) });
    expect(result.text).toBe('see `store.ts:3-3 #scan` and `src/a.ts:4-4 #target`');
    expect(result.stuck).toEqual([]);
    expect(result.bareName).toBe(1);
    expect(result.anchors).toBe(1);
  });

  it('does not touch a citation that carries no verification word', () => {
    const text = '`src/a.ts:3-6`';
    const result = repinText(text, { ...tree({ 'src/a.ts': source(10, 9) }) });
    expect(result.text).toBe(text);
    expect(result.anchors).toBe(0);
  });

  it('repins several anchors on one line and reports each with that line', () => {
    const lines = source(10).split('\n');
    lines[3] = 'export const alpha = 1;';
    lines[7] = 'export const beta = 2;';
    const result = repinText('first `src/a.ts:1-1 #alpha`, then `src/a.ts:2-2 #beta`', { ...tree({ 'src/a.ts': lines.join('\n') }) });
    expect(result.text).toBe('first `src/a.ts:4-4 #alpha`, then `src/a.ts:8-8 #beta`');
    expect(result.repins.map(repin => repin.line)).toEqual([1, 1]);
  });

  it('parses the command line', () => {
    expect(parseArgs([])).toEqual({ write: false, maxShift: DEFAULT_MAX_SHIFT });
    expect(parseArgs(['--write', '--max-shift', '25'])).toEqual({ write: true, maxShift: 25 });
    expect(() => parseArgs(['--max-shift', 'abc'])).toThrow('non-negative integer');
    expect(() => parseArgs(['--max-shift', '-1'])).toThrow('non-negative integer');
    expect(() => parseArgs(['--fix'])).toThrow('unknown option: --fix');
  });
});
