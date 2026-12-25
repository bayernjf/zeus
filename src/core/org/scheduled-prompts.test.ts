import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMEZONE,
  fireKey,
  isDue,
  localParts,
  nextRunAt,
  normalizeGroup,
  normalizeCreateInput,
  normalizeRuntime,
  normalizeTags,
  normalizeTimezone,
  normalizeWeekdays,
  parseScheduleText,
  type ScheduledPrompt,
} from './scheduled-prompts.js';

function prompt(overrides: Partial<ScheduledPrompt> = {}): ScheduledPrompt {
  return {
    id: 'sp-test',
    organizationId: 'org:test',
    name: '每日英语单词',
    prompt: '列出计算机行业职场常见的十个英语单词并给例句',
    assignee: 'agent:emp-test',
    triggerKind: 'schedule',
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

describe('parseScheduleText', () => {
  it('reads a bare evening hour', () => {
    expect(parseScheduleText('每天晚上八点列出十个职场英语单词')).toMatchObject({ hourLocal: 20, minuteLocal: 0, weekdays: undefined });
    expect(parseScheduleText('每晚8点')).toMatchObject({ hourLocal: 20, minuteLocal: 0 });
  });

  it('reads 24-hour clock notation and half hours', () => {
    expect(parseScheduleText('每天 20:00 跑一次')).toMatchObject({ hourLocal: 20, minuteLocal: 0 });
    expect(parseScheduleText('每天 7:30')).toMatchObject({ hourLocal: 7, minuteLocal: 30 });
    expect(parseScheduleText('早上七点半')).toMatchObject({ hourLocal: 7, minuteLocal: 30 });
  });

  it('applies the period word in front of the number', () => {
    expect(parseScheduleText('下午三点')?.hourLocal).toBe(15);
    expect(parseScheduleText('中午十二点')?.hourLocal).toBe(12);
    expect(parseScheduleText('凌晨十二点')?.hourLocal).toBe(0);
    expect(parseScheduleText('上午十点')?.hourLocal).toBe(10);
  });

  it('reads weekday sets', () => {
    expect(parseScheduleText('工作日早上 9:00')?.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(parseScheduleText('周末上午十点')?.weekdays).toEqual([6, 7]);
    expect(parseScheduleText('每周一三五 9点')?.weekdays).toEqual([1, 3, 5]);
    expect(parseScheduleText('每周日晚上八点')?.weekdays).toEqual([7]);
    expect(parseScheduleText('每星期三下午三点半')).toMatchObject({ hourLocal: 15, minuteLocal: 30, weekdays: [3] });
  });

  it('does not invent a time when the sentence has none', () => {
    expect(parseScheduleText('列出十个职场英语单词')).toBeUndefined();
    expect(parseScheduleText('')).toBeUndefined();
    expect(parseScheduleText('25:00')).toBeUndefined();
  });
});


describe('statutory holiday calendar (P4-05 ⑤)', () => {
  const shanghai2000 = (day: string) => new Date(`${day}T20:00:00+08:00`);

  it('skips statutory holidays and fires on makeup workdays', () => {
    const workdays = prompt({ weekdays: [1, 2, 3, 4, 5], skipHolidays: true });
    // 2026-10-01 Thu is National Day; 2026-09-30 Wed is a normal workday.
    expect(isDue(workdays, shanghai2000('2026-10-01'))).toBe(false);
    expect(isDue(workdays, shanghai2000('2026-09-30'))).toBe(true);
    // 2026-10-10 Sat is a makeup workday; 2026-10-11 Sun is an ordinary weekend.
    expect(isDue(workdays, shanghai2000('2026-10-10'))).toBe(true);
    expect(isDue(workdays, shanghai2000('2026-10-11'))).toBe(false);
    // Without the flag the old Mon–Fri rule is unchanged.
    expect(isDue(prompt({ weekdays: [1, 2, 3, 4, 5] }), shanghai2000('2026-10-01'))).toBe(true);
  });

  it('nextRunAt jumps over the whole holiday block', () => {
    const workdays = prompt({ weekdays: [1, 2, 3, 4, 5], skipHolidays: true });
    // Wed 2026-09-30 21:00 Shanghai → next is Thu 2026-10-08 20:00 (after 10/1–10/7).
    const next = nextRunAt(workdays, new Date('2026-09-30T13:00:00Z'));
    expect(next?.toISOString()).toBe('2026-10-08T12:00:00.000Z');
  });

  it('nextRunAt lands on a makeup Sunday when Mon–Fri is selected', () => {
    const workdays = prompt({ weekdays: [1, 2, 3, 4, 5], skipHolidays: true });
    // 2027 Spring Festival runs 2/5–2/13; Sun 2027-02-14 is a makeup workday.
    const next = nextRunAt(workdays, new Date('2027-02-13T13:00:00Z'));
    expect(next?.toISOString()).toBe('2027-02-14T12:00:00.000Z');
  });
});

describe('parseScheduleText timezone + holiday awareness', () => {
  it('reads a zone phrase out of the sentence', () => {
    expect(parseScheduleText('纽约时间每天早上9点')).toMatchObject({ hourLocal: 9, timezone: 'America/New_York' });
    expect(parseScheduleText('东京时间 20:00')?.timezone).toBe('Asia/Tokyo');
    expect(parseScheduleText('每天 20:00 UTC')?.timezone).toBe('UTC');
    expect(parseScheduleText('每天20:00')?.timezone).toBeUndefined();
  });

  it('marks 工作日 as holiday-aware while other weekday phrases stay plain', () => {
    expect(parseScheduleText('工作日早上9:00')).toMatchObject({ weekdays: [1, 2, 3, 4, 5], skipHolidays: true });
    expect(parseScheduleText('每周一三五20:00')?.skipHolidays).toBeUndefined();
    expect(parseScheduleText('周末上午十点')?.skipHolidays).toBeUndefined();
  });
});

describe('group and tag normalization (P4-05 ③)', () => {
  it('trims the group, clears blanks and rejects overlong labels', () => {
    expect(normalizeGroup('  学习  ')).toBe('学习');
    expect(normalizeGroup('')).toBeUndefined();
    expect(normalizeGroup(null)).toBeUndefined();
    expect(() => normalizeGroup('x'.repeat(41))).toThrow(/group/);
    expect(() => normalizeGroup({ label: '学习' })).toThrow(/group must be a string/);
  });

  it('rejects a non-string runtime instead of stringifying it', () => {
    expect(normalizeRuntime(' codebuddy ')).toBe('codebuddy');
    expect(normalizeRuntime(undefined)).toBeUndefined();
    expect(() => normalizeRuntime({ id: 'codebuddy' })).toThrow(/runtime must be a lowercase runtime id/);
  });

  it('trims, drops empties and de-dupes tags while keeping order', () => {
    expect(normalizeTags([' 英语 ', '每日', '', '英语', '  学习'])).toEqual(['英语', '每日', '学习']);
    expect(normalizeTags([])).toBeUndefined();
    expect(normalizeTags(null)).toBeUndefined();
    expect(() => normalizeTags(['x'.repeat(25)])).toThrow(/tag/);
    expect(() => normalizeTags(Array.from({ length: 11 }, (_, i) => `t${i}`))).toThrow(/at most 10/);
  });
});

describe('trigger model v2: schedule vs event', () => {
  it('defaults to the wall clock', () => {
    const normalized = normalizeCreateInput({
      organizationId: 'org:test',
      name: '每日单词',
      prompt: '列出十个单词',
      hourLocal: 20,
      minuteLocal: 0,
    });
    expect(normalized.triggerKind).toBe('schedule');
    expect(normalized.eventName).toBeUndefined();
  });

  it('accepts an event prompt without any time', () => {
    const normalized = normalizeCreateInput({
      organizationId: 'org:test',
      name: '评审要点',
      prompt: '写一份评审要点',
      triggerKind: 'event',
      eventName: 'board.task.review',
    });
    expect(normalized.triggerKind).toBe('event');
    expect(normalized.eventName).toBe('board.task.review');
    // The columns are NOT NULL, so the time stays 0/0 and is simply unused.
    expect(normalized.hourLocal).toBe(0);
    expect(normalized.minuteLocal).toBe(0);
  });

  it('refuses an unknown event name and an event name on a clock prompt', () => {
    expect(() =>
      normalizeCreateInput({
        organizationId: 'org:test',
        name: '评审要点',
        prompt: '写一份评审要点',
        triggerKind: 'event',
        eventName: 'board.task.deleted',
      }),
    ).toThrow(/unknown scheduled event/);
    expect(() =>
      normalizeCreateInput({
        organizationId: 'org:test',
        name: '每日单词',
        prompt: '列出十个单词',
        hourLocal: 20,
        minuteLocal: 0,
        triggerKind: 'schedule',
        eventName: 'board.task.review',
      }),
    ).toThrow(/only valid for event/);
  });

  it('still demands a time for a clock prompt', () => {
    expect(() =>
      normalizeCreateInput({
        organizationId: 'org:test',
        name: '每日单词',
        prompt: '列出十个单词',
      }),
    ).toThrow(/hourLocal/);
  });

  it('never makes an event prompt due and never gives it a next time', () => {
    const eventPrompt = prompt({ triggerKind: 'event', eventName: 'board.task.review' });
    const at = new Date('2026-12-15T12:00:00.000Z'); // 20:00 in Asia/Shanghai
    expect(isDue(eventPrompt, at)).toBe(false);
    expect(nextRunAt(eventPrompt, at)).toBeUndefined();
    // The clock prompt in the same slot is still due.
    expect(isDue(prompt(), at)).toBe(true);
  });
});

describe('monthly schedule: dayOfMonth (6.7)', () => {
  it('fires only on the chosen day of the month', () => {
    const monthly = prompt({ dayOfMonth: 15, hourLocal: 9, minuteLocal: 0 });
    // 2026-12-15 09:00 in Shanghai is 01:00Z.
    expect(isDue(monthly, new Date('2026-12-15T01:00:00Z'))).toBe(true);
    expect(isDue(monthly, new Date('2026-12-14T01:00:00Z'))).toBe(false);
    expect(isDue(monthly, new Date('2026-12-16T01:00:00Z'))).toBe(false);
    // Window dedupe still applies once the date fired.
    expect(isDue({ ...monthly, lastFiredKey: '2026-12-15T09:00' }, new Date('2026-12-15T01:00:00Z'))).toBe(false);
  });

  it('nextRunAt rolls over to next month once today’s window passed', () => {
    const monthly = prompt({ dayOfMonth: 15, hourLocal: 9, minuteLocal: 0 });
    expect(nextRunAt(monthly, new Date('2026-12-15T00:30:00Z'))?.toISOString()).toBe('2026-12-15T01:00:00.000Z');
    expect(nextRunAt(monthly, new Date('2026-12-16T01:00:00Z'))?.toISOString()).toBe('2027-01-15T01:00:00.000Z');
  });

  it('skips months that have no such date and walks far enough for day 31', () => {
    const monthly = prompt({ dayOfMonth: 31, hourLocal: 9, minuteLocal: 0 });
    // Feb 2026 has no 31st -> 31 March.
    expect(nextRunAt(monthly, new Date('2026-02-01T00:00:00Z'))?.toISOString()).toBe('2026-03-31T01:00:00.000Z');
    // After 31 March the next one is 31 May (April has 30 days) — 61 days out.
    expect(nextRunAt(monthly, new Date('2026-03-31T02:00:00Z'))?.toISOString()).toBe('2026-05-31T01:00:00.000Z');
  });

  it('keeps the holiday skip on a monthly date without firing on make-up workdays', () => {
    const monthly = prompt({ dayOfMonth: 1, hourLocal: 9, minuteLocal: 0, skipHolidays: true });
    // 2026-10-01 is a statutory holiday -> skipped.
    expect(isDue(monthly, new Date('2026-10-01T01:00:00Z'))).toBe(false);
    // 2026-10-10 is a make-up workday (Saturday) but not the 1st: no extra run.
    expect(isDue(monthly, new Date('2026-10-10T01:00:00Z'))).toBe(false);
    // 2026-11-01 is a plain Sunday: the monthly date fires.
    expect(isDue(monthly, new Date('2026-11-01T01:00:00Z'))).toBe(true);
  });

  it('reads 每月 X 号 from one sentence', () => {
    expect(parseScheduleText('每月 1 号 09:00')).toMatchObject({ hourLocal: 9, minuteLocal: 0, dayOfMonth: 1 });
    expect(parseScheduleText('每个月15号晚上8点')).toMatchObject({ hourLocal: 20, minuteLocal: 0, dayOfMonth: 15 });
    expect(parseScheduleText('每月31日 8:30')).toMatchObject({ hourLocal: 8, minuteLocal: 30, dayOfMonth: 31 });
    // A monthly sentence must not also read weekday words out of it.
    expect(parseScheduleText('每月 1 号 09:00')?.weekdays).toBeUndefined();
  });

  it('validates dayOfMonth and keeps it exclusive with weekdays', () => {
    const base = { organizationId: 'org:test', name: '月报', prompt: '写月报', hourLocal: 9, minuteLocal: 0 };
    const created = normalizeCreateInput({ ...base, dayOfMonth: 15 });
    expect(created.dayOfMonth).toBe(15);
    expect(created.weekdays).toBeUndefined();
    expect(() => normalizeCreateInput({ ...base, dayOfMonth: 0 })).toThrow(/dayOfMonth/);
    expect(() => normalizeCreateInput({ ...base, dayOfMonth: 32 })).toThrow(/dayOfMonth/);
    expect(() => normalizeCreateInput({ ...base, dayOfMonth: 1.5 })).toThrow(/dayOfMonth/);
    expect(() => normalizeCreateInput({ ...base, dayOfMonth: 15, weekdays: [1] })).toThrow(/cannot be combined/);
  });
});

describe('interval schedule: intervalMinutes (6.8)', () => {
  it('fires on every N-minute grid minute in the prompt zone', () => {
    const every15 = prompt({ intervalMinutes: 15, hourLocal: 0, minuteLocal: 0 });
    // 2026-12-15 20:00 in Shanghai is 12:00Z -> minute-of-day 1200, divisible by 15.
    expect(isDue(every15, new Date('2026-12-15T12:00:00Z'))).toBe(true);
    expect(isDue(every15, new Date('2026-12-15T12:15:00Z'))).toBe(true);
    expect(isDue(every15, new Date('2026-12-15T12:07:00Z'))).toBe(false);
    // Window dedupe: once this minute fired it does not fire again.
    expect(isDue({ ...every15, lastFiredKey: '2026-12-15T20:00' }, new Date('2026-12-15T12:00:00Z'))).toBe(false);
  });

  it('ignores weekday and holiday filters in interval mode', () => {
    // 2026-10-01 09:00 in Shanghai (National Day) with skipHolidays on.
    const beat = prompt({ intervalMinutes: 60, skipHolidays: true, hourLocal: 0, minuteLocal: 0 });
    expect(isDue(beat, new Date('2026-10-01T01:00:00Z'))).toBe(true);
  });

  it('keys each interval window by the local minute, not the stored clock', () => {
    const every30 = prompt({ intervalMinutes: 30, hourLocal: 0, minuteLocal: 0 });
    // 2026-12-15 09:45 in Shanghai -> the 09:45 window.
    expect(fireKey(every30, new Date('2026-12-15T01:45:00Z'))).toBe('2026-12-15T09:45');
    // A clock prompt keeps its configured window.
    expect(fireKey(prompt({ hourLocal: 20, minuteLocal: 0 }), new Date('2026-12-15T12:00:00Z'))).toBe('2026-12-15T20:00');
  });

  it('nextRunAt points at the next grid minute, across midnight too', () => {
    const every30 = prompt({ intervalMinutes: 30, hourLocal: 0, minuteLocal: 0 });
    // 09:10 in Shanghai -> 09:30.
    expect(nextRunAt(every30, new Date('2026-12-15T01:10:00Z'))?.toISOString()).toBe('2026-12-15T01:30:00.000Z');
    // Right on the grid minute the next one is 30 minutes later.
    expect(nextRunAt(every30, new Date('2026-12-15T01:30:00Z'))?.toISOString()).toBe('2026-12-15T02:00:00.000Z');
    // 23:50 in Shanghai -> 00:00 next day.
    expect(nextRunAt(every30, new Date('2026-12-15T15:50:00Z'))?.toISOString()).toBe('2026-12-15T16:00:00.000Z');
  });

  it('reads 每隔 N 分钟 / 每 N 小时 / 每半小时 from one sentence', () => {
    expect(parseScheduleText('每隔 30 分钟')).toMatchObject({ intervalMinutes: 30 });
    expect(parseScheduleText('每2小时')).toMatchObject({ intervalMinutes: 120 });
    expect(parseScheduleText('每隔两小时')).toMatchObject({ intervalMinutes: 120 });
    expect(parseScheduleText('每小时')).toMatchObject({ intervalMinutes: 60 });
    expect(parseScheduleText('每半小时')).toMatchObject({ intervalMinutes: 30 });
    // A cadence that does not tile a day is refused, not rounded.
    expect(parseScheduleText('每7分钟')).toBeUndefined();
  });

  it('validates intervalMinutes and keeps it exclusive with the day rules', () => {
    const base = { organizationId: 'org:test', name: '心跳', prompt: '看一眼', hourLocal: 0, minuteLocal: 0 };
    const created = normalizeCreateInput({ ...base, intervalMinutes: 30 });
    expect(created.intervalMinutes).toBe(30);
    expect(() => normalizeCreateInput({ ...base, intervalMinutes: 7 })).toThrow(/divide a full day/);
    expect(() => normalizeCreateInput({ ...base, intervalMinutes: 0 })).toThrow(/intervalMinutes/);
    expect(() => normalizeCreateInput({ ...base, intervalMinutes: 30, weekdays: [1] })).toThrow(/cannot be combined/);
    expect(() => normalizeCreateInput({ ...base, intervalMinutes: 30, dayOfMonth: 1 })).toThrow(/cannot be combined/);
  });
});

describe('cron schedule: cronExpression (6.9)', () => {
  it('fires only on minutes the expression names', () => {
    const weekdayMorning = prompt({ cronExpression: '0 9 * * 1-5', hourLocal: 0, minuteLocal: 0 });
    // 2026-12-25 is a Friday; 09:00 in Shanghai is 01:00Z.
    expect(isDue(weekdayMorning, new Date('2026-12-25T01:00:00Z'))).toBe(true);
    expect(isDue(weekdayMorning, new Date('2026-12-25T01:01:00Z'))).toBe(false);
    // Saturday 09:00 is not matched by 1-5.
    expect(isDue(weekdayMorning, new Date('2026-12-26T01:00:00Z'))).toBe(false);
    // Window dedupe uses the local minute as the key.
    expect(isDue({ ...weekdayMorning, lastFiredKey: '2026-12-25T09:00' }, new Date('2026-12-25T01:00:00Z'))).toBe(false);
  });

  it('keys each cron window by the local minute', () => {
    const quarter = prompt({ cronExpression: '*/15 * * * *', hourLocal: 0, minuteLocal: 0 });
    expect(fireKey(quarter, new Date('2026-12-15T01:45:00Z'))).toBe('2026-12-15T09:45');
  });

  it('nextRunAt walks to the next matching weekday and month', () => {
    const weekdayMorning = prompt({ cronExpression: '30 8 * * 1-5', timezone: 'Asia/Shanghai' });
    // Friday 10:00 in Shanghai: the 08:30 window already passed -> Monday 08:30.
    expect(nextRunAt(weekdayMorning, new Date('2026-12-25T02:00:00Z'))?.toISOString()).toBe('2026-12-28T00:30:00.000Z');

    // Leap day: next 29 February is 2028 (the walk must cover the leap cycle).
    const leap = prompt({ cronExpression: '0 0 29 2 *', timezone: 'UTC' });
    expect(nextRunAt(leap, new Date('2026-12-25T00:00:00Z'))?.toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });

  it('normalizes the expression and keeps it exclusive with the other day rules', () => {
    const base = { organizationId: 'org:test', name: '早报', prompt: '总结昨天', hourLocal: 0, minuteLocal: 0 };
    const created = normalizeCreateInput({ ...base, cronExpression: '  0   9 * * 1-5 ' });
    expect(created.cronExpression).toBe('0 9 * * 1-5');
    expect(() => normalizeCreateInput({ ...base, cronExpression: 'not a cron' })).toThrow(/cronExpression/);
    expect(() => normalizeCreateInput({ ...base, cronExpression: '0 9 * * 1-5', weekdays: [1] })).toThrow(/cannot be combined/);
    expect(() => normalizeCreateInput({ ...base, cronExpression: '0 9 * * 1-5', dayOfMonth: 1 })).toThrow(/cannot be combined/);
    expect(() => normalizeCreateInput({ ...base, cronExpression: '0 9 * * 1-5', intervalMinutes: 30 })).toThrow(/cannot be combined/);
  });
});
