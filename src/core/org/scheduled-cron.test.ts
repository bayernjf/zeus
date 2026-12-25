import { describe, expect, it } from 'vitest';
import { cronDayMatches, parseCronExpression } from './scheduled-cron.js';

describe('scheduled cron parser (6.9)', () => {
  it('parses stars, lists, ranges and steps into allowed sets', () => {
    const weekdays = parseCronExpression('0 9 * * 1-5');
    expect(weekdays).not.toBeNull();
    expect([...(weekdays?.minutes ?? [])]).toEqual([0]);
    expect([...(weekdays?.hours ?? [])]).toEqual([9]);
    expect([...(weekdays?.dows ?? [])].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(weekdays?.domStar).toBe(true);
    expect(weekdays?.dowStar).toBe(false);

    const quarter = parseCronExpression('*/15 * * * *');
    expect([...(quarter?.minutes ?? [])].sort((a, b) => a - b)).toEqual([0, 15, 30, 45]);

    const twice = parseCronExpression('0 0 1,15 * *');
    expect([...(twice?.doms ?? [])].sort((a, b) => a - b)).toEqual([1, 15]);
  });

  it('rejects malformed expressions instead of guessing', () => {
    expect(parseCronExpression('not a cron')).toBeNull();
    expect(parseCronExpression('60 * * * *')).toBeNull();
    expect(parseCronExpression('* * * *')).toBeNull();
    expect(parseCronExpression('0 9 * * 8')).toBeNull();
  });

  it('matches local days in cron numbering (0=Sun) with an OR on dom/dow', () => {
    const weekdays = parseCronExpression('0 9 * * 1-5');
    // 2026-12-25 is a Friday (localParts weekday 5) -> cron dow 5.
    expect(cronDayMatches(weekdays!, '2026-12-25', 5)).toBe(true);
    // Saturday (6 -> cron 6) and Sunday (7 -> cron 0) do not match 1-5.
    expect(cronDayMatches(weekdays!, '2026-12-26', 6)).toBe(false);
    expect(cronDayMatches(weekdays!, '2026-12-27', 7)).toBe(false);

    // Both day fields constrained: 15th OR Monday.
    const either = parseCronExpression('0 9 15 * 1');
    expect(cronDayMatches(either!, '2026-12-15', 2)).toBe(true);
    expect(cronDayMatches(either!, '2026-12-21', 1)).toBe(true);
    expect(cronDayMatches(either!, '2026-12-22', 2)).toBe(false);

    // Month filter.
    const feb = parseCronExpression('0 0 1 2 *');
    expect(cronDayMatches(feb!, '2026-02-01', 7)).toBe(true);
    expect(cronDayMatches(feb!, '2026-03-01', 7)).toBe(false);
  });
});
