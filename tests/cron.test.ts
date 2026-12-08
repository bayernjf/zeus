import { describe, expect, it } from 'vitest';
import { nextRunAfter } from '../src/core/orchestrator/cron.js';

/**
 * The source shipped this evaluator without its own test file; its behaviour
 * was only covered indirectly through nextRunMap. These cases pin the contract
 * that nextRunMap and any scheduler depend on.
 */

const from = new Date('2026-03-01T00:00:00.000Z'); // Sunday 00:00 UTC

describe('nextRunAfter', () => {
  it('is strictly after the given instant', () => {
    const next = nextRunAfter('0 * * * *', from);
    expect(next?.toISOString()).toBe('2026-03-01T01:00:00.000Z');
  });

  it('supports steps', () => {
    expect(nextRunAfter('*/15 * * * *', new Date('2026-03-01T10:07:00.000Z'))?.toISOString()).toBe(
      '2026-03-01T10:15:00.000Z',
    );
  });

  it('reads "0/15" as "only minute 0", not as a step over the whole field', () => {
    // The source parses `a/b` by taking `a` as the range when it is present, so
    // `0/15` collapses to minute 0. Kept identical rather than "fixed": an
    // expression already in use must not silently change meaning.
    expect(nextRunAfter('0/15 * * * *', new Date('2026-03-01T10:07:00.000Z'))?.toISOString()).toBe(
      '2026-03-01T11:00:00.000Z',
    );
  });

  it('supports lists and ranges', () => {
    expect(nextRunAfter('5,10,45 * * * *', from)?.toISOString()).toBe('2026-03-01T00:05:00.000Z');
    expect(nextRunAfter('30 9-17 * * *', new Date('2026-03-01T17:31:00.000Z'))?.toISOString()).toBe(
      '2026-03-02T09:30:00.000Z',
    );
  });

  it('treats day-of-month and day-of-week as OR when both are constrained', () => {
    // "1st of the month OR every Monday" — the next one after Tue 3 Mar 2026
    // 00:00 is Monday 9 Mar? No: 1 Mar is Sunday, so Monday 2 Mar comes first.
    expect(nextRunAfter('0 0 1 * 1', new Date('2026-03-01T00:00:01.000Z'))?.toISOString()).toBe(
      '2026-03-02T00:00:00.000Z',
    );
  });

  it('normalizes day-of-week 7 to Sunday', () => {
    const next = nextRunAfter('0 0 * * 7', new Date('2026-03-01T00:00:01.000Z'));
    expect(next?.getUTCDay()).toBe(0);
    expect(next?.toISOString()).toBe('2026-03-08T00:00:00.000Z');
  });

  it('accepts ? as any', () => {
    expect(nextRunAfter('0 0 ? * *', from)?.toISOString()).toBe('2026-03-02T00:00:00.000Z');
  });

  it('returns null for malformed expressions', () => {
    expect(nextRunAfter('', from)).toBe(null);
    expect(nextRunAfter('* * * *', from)).toBe(null);
    expect(nextRunAfter('61 * * * *', from)).toBe(null);
    expect(nextRunAfter('0 0 0 * *', from)).toBe(null);
    expect(nextRunAfter('0 0 * 13 *', from)).toBe(null);
    expect(nextRunAfter('0 0 * * 9', from)).toBe(null);
    expect(nextRunAfter('*/0 * * * *', from)).toBe(null);
    expect(nextRunAfter('0 0 5-1 * *', from)).toBe(null);
  });
});
