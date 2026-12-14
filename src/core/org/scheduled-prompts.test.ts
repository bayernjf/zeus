import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMEZONE,
  fireKey,
  isDue,
  localParts,
  nextRunAt,
  normalizeTimezone,
  normalizeWeekdays,
  type ScheduledPrompt,
} from './scheduled-prompts.js';

function prompt(overrides: Partial<ScheduledPrompt> = {}): ScheduledPrompt {
  return {
    id: 'sp-test',
    organizationId: 'org:test',
    name: '每日英语单词',
    prompt: '列出计算机行业职场常见的十个英语单词并给例句',
    assignee: 'agent:emp-test',
    hourLocal: 20,
    minuteLocal: 0,
    timezone: DEFAULT_TIMEZONE,
    enabled: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('localParts', () => {
  it('resolves wall-clock parts in the prompt zone, not the host zone', () => {
    // 12:00Z is 20:00 in Shanghai and 04:00 in Los Angeles.
    const shanghai = localParts(new Date('2026-12-15T12:00:00Z'), 'Asia/Shanghai');
    expect(shanghai).toEqual({ day: '2026-12-15', hour: 20, minute: 0, weekday: 2 });

    const losAngeles = localParts(new Date('2026-12-15T12:00:00Z'), 'America/Los_Angeles');
    expect(losAngeles).toEqual({ day: '2026-12-15', hour: 4, minute: 0, weekday: 2 });
  });

  it('uses h23 so midnight is 00, not 24', () => {
    // 16:00Z is 00:00 the next day in Shanghai.
    const midnight = localParts(new Date('2026-12-15T16:00:00Z'), 'Asia/Shanghai');
    expect(midnight.day).toBe('2026-12-16');
    expect(midnight.hour).toBe(0);
    expect(midnight.weekday).toBe(3);
  });

  it('rejects an unknown zone instead of silently falling back', () => {
    expect(() => normalizeTimezone('Mars/Olympus')).toThrow(/unknown timezone/);
    expect(normalizeTimezone(undefined)).toBe(DEFAULT_TIMEZONE);
  });
});

describe('isDue', () => {
  const at2000 = new Date('2026-12-15T12:00:00Z');

  it('fires inside its minute and ignores every other minute', () => {
    expect(isDue(prompt(), at2000)).toBe(true);
    expect(isDue(prompt(), new Date('2026-12-15T12:01:00Z'))).toBe(false);
    expect(isDue(prompt(), new Date('2026-12-15T11:59:00Z'))).toBe(false);
  });

  it('respects the enabled flag', () => {
    expect(isDue(prompt({ enabled: false }), at2000)).toBe(false);
  });

  it('fires once per local window', () => {
    const key = fireKey(prompt(), at2000);
    expect(key).toBe('2026-12-15T20:00');
    expect(isDue(prompt({ lastFiredKey: key }), at2000)).toBe(false);
    // The next day is a new window.
    expect(isDue(prompt({ lastFiredKey: key }), new Date('2026-12-16T12:00:00Z'))).toBe(true);
  });

  it('only fires on selected weekdays', () => {
    const tuesdayOnly = prompt({ weekdays: [2] });
    expect(isDue(tuesdayOnly, at2000)).toBe(true);
    expect(isDue(prompt({ weekdays: [1, 3] }), at2000)).toBe(false);
    // Empty list means every day.
    expect(isDue(prompt({ weekdays: undefined }), at2000)).toBe(true);
  });

  it('normalizes weekday lists by de-duplicating and sorting', () => {
    expect(normalizeWeekdays([3, 1, 3])).toEqual([1, 3]);
    expect(normalizeWeekdays([])).toBeUndefined();
    expect(() => normalizeWeekdays([0])).toThrow(/weekdays/);
  });
});
describe('nextRunAt', () => {
  const at2000 = new Date('2026-12-15T12:00:00Z'); // 20:00 Shanghai, Tuesday

  it('points at tomorrow once today’s window has passed', () => {
    const next = nextRunAt(prompt(), at2000);
    expect(next?.toISOString()).toBe('2026-12-16T12:00:00.000Z');
  });

  it('points at today while the window is still ahead', () => {
    const next = nextRunAt(prompt(), new Date('2026-12-15T01:00:00Z')); // 09:00 Shanghai
    expect(next?.toISOString()).toBe('2026-12-15T12:00:00.000Z');
  });

  it('skips to the next selected weekday', () => {
    // Wednesday-only: from Tuesday 20:00 the next run is Wednesday.
    const next = nextRunAt(prompt({ weekdays: [3] }), at2000);
    expect(next?.toISOString()).toBe('2026-12-16T12:00:00.000Z');
    // Friday-only: from Tuesday it is Friday.
    expect(nextRunAt(prompt({ weekdays: [5] }), at2000)?.toISOString()).toBe('2026-12-18T12:00:00.000Z');
  });

  it('follows the zone offset, not the host clock', () => {
    const next = nextRunAt(prompt({ timezone: 'America/Los_Angeles' }), at2000);
    // 20:00 PST on 2026-12-15 is 04:00Z on 2026-12-16.
    expect(next?.toISOString()).toBe('2026-12-16T04:00:00.000Z');
  });

  it('has no next run while paused', () => {
    expect(nextRunAt(prompt({ enabled: false }), at2000)).toBeUndefined();
  });
});
