import { isCnHoliday, isCnMakeupWorkday } from './cn-work-calendar.js';
import { cronDayMatches, parseCronExpression } from './scheduled-cron.js';
import {
  normalizeEventName,
  normalizeTriggerKind,
  type ScheduledTriggerKind,
} from './scheduled-triggers.js';

/**
 * Operator-defined recurring prompts.
 *
 * A scheduled prompt is a saved instruction plus a trigger. v1 knew one trigger
 * — the local wall clock — and this file still owns it. v2 adds the second one
 * (a domain event, see `scheduled-triggers.ts`); the time fields below are
 * meaningful for `schedule` prompts only, and an event prompt keeps them at 0/0
 * because the columns are NOT NULL.
 *
 * Nothing here talks to HTTP or to the dispatcher; the runner receives a `fire`
 * callback so the trigger logic stays unit-testable.
 *
 * Design: docs/design-scheduled-triggers.md
 */

export interface ScheduledPrompt {
  id: string;
  organizationId: string;
  /** Card title, also the operator-facing label in the list. */
  name: string;
  /** Instruction handed to the agent as the card description. */
  prompt: string;
  /**
   * Legacy card-assignee. Scheduled runs answer the prompt directly now, so the
   * field survives only for rows written before 0029 and is never read.
   */
  assignee: string;
  /** Legacy card repo, kept for the same reason as `assignee`. */
  repo?: string | undefined;
  /** Runtime id (auriga / doubao / codebuddy …). Absent means the server default. */
  runtime?: string | undefined;
  /**
   * What wakes this prompt up. `schedule` (default) keeps the v1 wall-clock
   * behaviour; `event` waits for the domain event named by `eventName`.
   */
  triggerKind: ScheduledTriggerKind;
  /** Registry event name; present only for `event` prompts. */
  eventName?: string | undefined;
  hourLocal: number;
  minuteLocal: number;
  /** IANA zone the hour/minute are expressed in. */
  timezone: string;
  /** 1=Monday … 7=Sunday. Absent or empty means every day. */
  weekdays?: number[] | undefined;
  /**
   * 1–31: run on that day of the month (6.7). Absent means the weekday rule
   * (`weekdays` empty = every day). Mutually exclusive with `weekdays`; a month
   * without that date (day 31 in February) is skipped silently.
   */
  dayOfMonth?: number | undefined;
  /**
   * Repeat every N minutes, aligned to local midnight in `timezone` (6.8).
   * Must divide a full day so windows line up across midnight. Mutually
   * exclusive with `weekdays` and `dayOfMonth`; calendar filters (weekday,
   * holiday) do not apply in interval mode.
   */
  intervalMinutes?: number | undefined;
  /**
   * 5-field cron expression evaluated on the local wall clock in `timezone`
   * (6.9): `minute hour day-of-month month day-of-week`. Mutually exclusive
   * with `weekdays`, `dayOfMonth` and `intervalMinutes`; the holiday calendar
   * does not apply in cron mode.
   */
  cronExpression?: string | undefined;
  /** Optional folder-like grouping label shown in the console list. */
  group?: string | undefined;
  /** Free-form labels for filtering: trimmed, de-duplicated, order kept. */
  tags?: string[] | undefined;
  /**
   * Evaluate the schedule against the China statutory calendar: holidays are
   * skipped and makeup workdays (调休补班, a weekend) count as working days.
   */
  skipHolidays?: boolean | undefined;
  enabled: boolean;
  /** Local window key of the last fire, e.g. `2026-12-15T20:00`. */
  lastFiredKey?: string | undefined;
  lastFiredAt?: string | undefined;
  lastCardId?: string | undefined;
  lastError?: string | undefined;
  /**
   * When this prompt's fire started and has not settled yet. The console says
   * "running" while it is set; it is cleared when the run finishes (or when
   * the boot reconcile finds a run the dead process left behind).
   */
  runningSince?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduledPromptInput {
  organizationId: string;
  name: string;
  prompt: string;
  /** Legacy; optional. A scheduled prompt is answered by a runtime, not a card. */
  assignee?: string | undefined;
  repo?: string | undefined;
  runtime?: string | undefined;
  /** Default `schedule`; `event` waits for the named domain event instead. */
  triggerKind?: ScheduledTriggerKind | undefined;
  /** Registry event name; required for `event`, forbidden for `schedule`. */
  eventName?: string | null | undefined;
  hourLocal?: number | undefined;
  minuteLocal?: number | undefined;
  timezone?: string | undefined;
  weekdays?: number[] | undefined;
  dayOfMonth?: number | undefined;
  intervalMinutes?: number | undefined;
  cronExpression?: string | undefined;
  group?: string | undefined;
  tags?: string[] | undefined;
  skipHolidays?: boolean | undefined;
  enabled?: boolean | undefined;
}

export interface UpdateScheduledPromptInput {
  name?: string | undefined;
  prompt?: string | undefined;
  assignee?: string | undefined;
  repo?: string | null | undefined;
  runtime?: string | null | undefined;
  /** Switch the trigger type; `eventName` follows the new kind. */
  triggerKind?: ScheduledTriggerKind | undefined;
  eventName?: string | null | undefined;
  hourLocal?: number | undefined;
  minuteLocal?: number | undefined;
  timezone?: string | undefined;
  weekdays?: number[] | null | undefined;
  dayOfMonth?: number | null | undefined;
  intervalMinutes?: number | null | undefined;
  cronExpression?: string | null | undefined;
  group?: string | null | undefined;
  tags?: string[] | null | undefined;
  skipHolidays?: boolean | undefined;
  enabled?: boolean | undefined;
}

export const DEFAULT_TIMEZONE = 'Asia/Shanghai';

const WEEKDAY_BY_NAME: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

export interface LocalParts {
  /** `YYYY-MM-DD` in the prompt's zone. */
  day: string;
  hour: number;
  minute: number;
  /** 1=Monday … 7=Sunday. */
  weekday: number;
}

/** Wall-clock parts of `now` inside `timezone`. Throws on an unknown zone. */
export function localParts(now: Date, timezone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const parts = formatter.formatToParts(now);
  const pick = (type: string): string => parts.find(part => part.type === type)?.value ?? '';
  const weekday = WEEKDAY_BY_NAME[pick('weekday')];
  if (!weekday) {
    throw new Error(`cannot resolve weekday for timezone ${timezone}`);
  }
  return {
    day: `${pick('year')}-${pick('month')}-${pick('day')}`,
    hour: Number(pick('hour')),
    minute: Number(pick('minute')),
    weekday,
  };
}

/** Idempotency key for the window that `now` falls into. */
export function fireKey(
  prompt: Pick<ScheduledPrompt, 'timezone' | 'hourLocal' | 'minuteLocal' | 'intervalMinutes' | 'cronExpression'>,
  now: Date,
): string {
  const local = localParts(now, prompt.timezone);
  // An interval or cron prompt has no fixed hour: its window is the local
  // minute now (the stored clock fields are meaningless for both).
  const dynamic = prompt.intervalMinutes !== undefined || prompt.cronExpression !== undefined;
  const hour = dynamic ? local.hour : prompt.hourLocal;
  const minute = dynamic ? local.minute : prompt.minuteLocal;
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return `${local.day}T${hh}:${mm}`;
}

/**
 * True when the prompt should fire at `now` and has not fired in this window.
 *
 * The window is the single minute `hourLocal:minuteLocal`, evaluated in the
 * prompt's own zone. A missed minute (process down, laptop asleep) is not
 * back-filled: the next real minute is one day away, which is the honest
 * behaviour for a local-first scheduler.
 */
/**
 * Whether the calendar day `day` (weekday 1=Mon … 7=Sun) is selected by the
 * prompt, taking `skipHolidays` into account.
 */
export function matchesLocalDay(
  prompt: Pick<ScheduledPrompt, 'weekdays' | 'skipHolidays' | 'dayOfMonth'>,
  day: string,
  weekday: number,
): boolean {
  if (prompt.dayOfMonth !== undefined) {
    // A monthly date is the rule itself, so a make-up workday (调休补班) does
    // not force an extra run; only `skipHolidays` can remove one.
    if (prompt.skipHolidays === true && isCnHoliday(day)) return false;
    return Number(day.slice(8, 10)) === prompt.dayOfMonth;
  }
  const days = prompt.weekdays ?? [];
  if (prompt.skipHolidays === true) {
    if (isCnHoliday(day)) return false;
    // 调休补班: a weekend that the State Council turns into a working day.
    if (isCnMakeupWorkday(day)) return true;
  }
  return days.length === 0 || days.includes(weekday);
}

export function isDue(prompt: ScheduledPrompt, now: Date = new Date()): boolean {
  if (!prompt.enabled) return false;
  // Event prompts are not due at a wall-clock time; the event dispatcher owns
  // them. Letting the runner pick them up would fire them at the wrong moment.
  if (prompt.triggerKind !== 'schedule') return false;
  const local = localParts(now, prompt.timezone);
  if (prompt.intervalMinutes !== undefined) {
    // Interval mode: any local minute on the N-minute grid, no calendar filter.
    if ((local.hour * 60 + local.minute) % prompt.intervalMinutes !== 0) return false;
    return prompt.lastFiredKey !== fireKey(prompt, now);
  }
  if (prompt.cronExpression !== undefined) {
    const fields = parseCronExpression(prompt.cronExpression);
    if (!fields) return false;
    if (!cronDayMatches(fields, local.day, local.weekday)) return false;
    if (!fields.hours.has(local.hour) || !fields.minutes.has(local.minute)) return false;
    return prompt.lastFiredKey !== fireKey(prompt, now);
  }
  if (local.hour !== prompt.hourLocal || local.minute !== prompt.minuteLocal) return false;
  if (!matchesLocalDay(prompt, local.day, local.weekday)) return false;
  return prompt.lastFiredKey !== fireKey(prompt, now);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * UTC instant of the wall-clock `day hour:minute` in `timezone`.
 *
 * Resolved by guessing the instant as if it were UTC, measuring how far the
 * zone's wall clock is from that guess, and correcting — twice, because a
 * single correction can still land on the far side of a DST edge.
 */
export function zonedInstant(day: string, hour: number, minute: number, timezone: string): Date {
  const guess = new Date(`${day}T${pad2(hour)}:${pad2(minute)}:00Z`);
  const wallOf = (instant: Date): number => {
    const parts = localParts(instant, timezone);
    return Date.parse(`${parts.day}T${pad2(parts.hour)}:${pad2(parts.minute)}:00Z`);
  };
  let candidate = new Date(guess.getTime() + (guess.getTime() - wallOf(guess)));
  const check = localParts(candidate, timezone);
  if (check.hour !== hour || check.minute !== minute) {
    candidate = new Date(candidate.getTime() + (candidate.getTime() - wallOf(candidate)));
  }
  return candidate;
}

/** Next instant this prompt would fire after `now`, or undefined when paused. */
export function nextRunAt(
  prompt: Pick<ScheduledPrompt, 'enabled' | 'weekdays' | 'skipHolidays' | 'dayOfMonth' | 'intervalMinutes' | 'cronExpression' | 'hourLocal' | 'minuteLocal' | 'timezone' | 'triggerKind'>,
  now: Date = new Date(),
): Date | undefined {
  if (!prompt.enabled) return undefined;
  // An event prompt has no next time — it waits for the next event.
  if (prompt.triggerKind !== 'schedule') return undefined;
  const today = localParts(now, prompt.timezone);
  // Walking the calendar in UTC keeps a DST shift from skipping or repeating a day.
  const base = Date.parse(`${today.day}T00:00:00Z`);
  if (prompt.intervalMinutes !== undefined) {
    // First grid minute strictly after `now`; two extra days cover DST edges.
    const step = prompt.intervalMinutes;
    for (let offset = 0; offset <= 2; offset += 1) {
      const day = new Date(base + offset * 86_400_000).toISOString().slice(0, 10);
      for (let minuteOfDay = 0; minuteOfDay < 1440; minuteOfDay += step) {
        const at = zonedInstant(day, Math.floor(minuteOfDay / 60), minuteOfDay % 60, prompt.timezone);
        if (at.getTime() > now.getTime()) return at;
      }
    }
    return undefined;
  }
  if (prompt.cronExpression !== undefined) {
    const fields = parseCronExpression(prompt.cronExpression);
    if (!fields) return undefined;
    const hours = [...fields.hours].sort((a, b) => a - b);
    const minutes = [...fields.minutes].sort((a, b) => a - b);
    // Four years covers the leap-day cycle ("0 0 29 2 *").
    for (let offset = 0; offset <= 1464; offset += 1) {
      const cursor = base + offset * 86_400_000;
      const day = new Date(cursor).toISOString().slice(0, 10);
      const weekday = ((new Date(cursor).getUTCDay() + 6) % 7) + 1;
      if (!cronDayMatches(fields, day, weekday)) continue;
      for (const hour of hours) {
        for (const minute of minutes) {
          const at = zonedInstant(day, hour, minute, prompt.timezone);
          if (at.getTime() > now.getTime()) return at;
        }
      }
    }
    return undefined;
  }
  // 32 days covers the longest holiday block (9 days) plus any weekday filter;
  // a monthly date can be up to 61 days out (day 31 after a 30-day month), so
  // walk two months' worth when dayOfMonth is set.
  const horizon = prompt.dayOfMonth !== undefined ? 62 : 32;
  for (let offset = 0; offset <= horizon; offset += 1) {
    const cursor = new Date(base + offset * 86_400_000);
    const day = cursor.toISOString().slice(0, 10);
    const weekday = ((cursor.getUTCDay() + 6) % 7) + 1;
    if (!matchesLocalDay(prompt, day, weekday)) continue;
    const at = zonedInstant(day, prompt.hourLocal, prompt.minuteLocal, prompt.timezone);
    if (at.getTime() > now.getTime()) return at;
  }
  return undefined;
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** `8` / `08` / `八` / `十` / `二十三` → number; undefined when unreadable. */
function readNumber(raw: string): number | undefined {
  if (/^\d+$/.test(raw)) return Number(raw);
  if (raw.includes('十')) {
    const [head = '', tail = ''] = raw.split('十');
    const tens = head === '' ? 1 : CN_DIGITS[head];
    const ones = tail === '' ? 0 : CN_DIGITS[tail];
    if (tens === undefined || ones === undefined) return undefined;
    return tens * 10 + ones;
  }
  return raw.length === 1 ? CN_DIGITS[raw] : undefined;
}

const NUM = '(\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})';
const WEEKDAY_CHARS: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
  七: 7,
};

export interface ParsedSchedule {
  hourLocal: number;
  minuteLocal: number;
  /** 1=Monday … 7=Sunday; undefined means every day. */
  weekdays?: number[] | undefined;
  /** 1–31 monthly date read from 每月 X 号 (6.7). */
  dayOfMonth?: number | undefined;
  /** Cadence in minutes read from 每隔 N 分钟 / 每 N 小时 (6.8). */
  intervalMinutes?: number | undefined;
  /** IANA zone read from the sentence (e.g. 纽约时间), when one was named. */
  timezone?: string | undefined;
  /** True when the sentence said 工作日: weekdays 1–5, excluding statutory holidays. */
  skipHolidays?: boolean | undefined;
  /** The fragment the time came from, so the console can echo it back. */
  matched: string;
}

/** Common zone phrases an operator might type instead of picking the select. */
const TIMEZONE_PHRASES: [RegExp, string][] = [
  [/北京时间|北京时区|中国时间|东八区|UTC\+0?8(?::00)?/i, 'Asia/Shanghai'],
  [/东京时间|日本时间|东京时区/, 'Asia/Tokyo'],
  [/新加坡时间/, 'Asia/Singapore'],
  [/伦敦时间|英国时间/, 'Europe/London'],
  [/纽约时间|美东时间/, 'America/New_York'],
  [/洛杉矶时间|太平洋时间|美西时间/, 'America/Los_Angeles'],
  [/(?:^|[^A-Za-z])(?:UTC|GMT)(?:[^A-Za-z]|$)/i, 'UTC'],
];

function readTimezonePhrase(text: string): string | undefined {
  for (const [pattern, zone] of TIMEZONE_PHRASES) {
    if (pattern.test(text)) return zone;
  }
  return undefined;
}

/**
 * Read a local time (and optionally a weekday set) out of one sentence.
 *
 * Deliberately rule-based, not model-backed: the operator types "每天晚上八点"
 * or "工作日早上 9:00" far more often than anything a parser has to be clever
 * about, and a wrong guess about *when* to run is worse than saying no.
 * Returns undefined when no time is recognisable — the form then keeps whatever
 * the operator picked by hand.
 */
/** True when `minutes` is a cadence that tiles a full day evenly (6.8). */
export function isValidIntervalMinutes(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 && 1440 % minutes === 0;
}

/** Read 每隔 N 分钟 / 每 N 小时 / 每半小时 out of a sentence (6.8). */
function readIntervalPhrase(text: string): { minutes: number; matched: string } | undefined {
  const half = /每(?:隔)?半(?:个)?小时/.exec(text);
  if (half) return { minutes: 30, matched: half[0] };
  const minutesHit = /每(?:隔)?(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})分钟/.exec(text);
  if (minutesHit) {
    const value = readNumber(minutesHit[1] ?? '');
    return value !== undefined && isValidIntervalMinutes(value)
      ? { minutes: value, matched: minutesHit[0] }
      : undefined;
  }
  const hoursHit = /每(?:隔)?(\d{1,3}|[零〇一二两三四五六七八九十]{1,3})?(?:个)?小时/.exec(text);
  if (hoursHit) {
    const raw = hoursHit[1];
    const hours = raw === undefined || raw === '' ? 1 : readNumber(raw);
    if (hours === undefined) return undefined;
    const total = hours * 60;
    return isValidIntervalMinutes(total) ? { minutes: total, matched: hoursHit[0] } : undefined;
  }
  return undefined;
}

export function parseScheduleText(input: string): ParsedSchedule | undefined {
  const text = String(input ?? '').replace(/\s+/g, '');
  if (!text) return undefined;

  // An interval phrase carries its own cadence and needs no clock; a clock in
  // the same sentence is ignored rather than mixed into the frequency.
  const interval = readIntervalPhrase(text);
  if (interval) {
    const timezone = readTimezonePhrase(text);
    return {
      hourLocal: 0,
      minuteLocal: 0,
      weekdays: undefined,
      intervalMinutes: interval.minutes,
      ...(timezone ? { timezone } : {}),
      matched: interval.matched,
    };
  }

  let hour: number | undefined;
  let minute = 0;
  let matched = '';

  const clock = new RegExp(`${NUM}[：:](\\d{1,2})`).exec(text);
  if (clock) {
    hour = readNumber(clock[1] ?? '');
    minute = Number(clock[2]);
    matched = clock[0];
  } else {
    const dot = new RegExp(`${NUM}[点时](半|一刻|三刻|(\\d{1,2})分?)?`).exec(text);
    if (dot) {
      hour = readNumber(dot[1] ?? '');
      const tail = dot[2];
      minute = tail === '半' ? 30 : tail === '一刻' ? 15 : tail === '三刻' ? 45 : Number(dot[3] ?? 0);
      matched = dot[0];
      if (!Number.isFinite(minute)) minute = 0;
    }
  }
  if (hour === undefined || !Number.isFinite(hour)) return undefined;

  // A period word in front of the number carries the 12-hour half of the clock.
  const at = matched ? text.indexOf(matched) : -1;
  const lead = at >= 0 ? text.slice(Math.max(0, at - 4), at) : '';
  if (hour < 12) {
    if (/下午|傍晚|晚上|晚间|夜间|夜里|晚/.test(lead)) hour += 12;
    else if (/中午/.test(lead)) hour = hour === 12 ? 12 : hour + 12;
  }
  if (/凌晨/.test(lead) && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return undefined;

  let weekdays: number[] | undefined;
  let skipHolidays: boolean | undefined;
  let dayOfMonth: number | undefined;
  const monthly = /每(?:个)?月(?:的)?(\d{1,2}|[零〇一二两三四五六七八九十]{1,3})[号日]/.exec(text);
  if (monthly) {
    const date = readNumber(monthly[1] ?? '');
    if (date !== undefined && date >= 1 && date <= 31) dayOfMonth = date;
  }
  if (dayOfMonth !== undefined) {
    // 每月 X 号 is a date rule; weekday words in the same sentence are noise.
  } else if (/工作日|weekday/i.test(text)) {
    weekdays = [1, 2, 3, 4, 5];
    // 工作日 in Chinese means the statutory working day, not just Mon–Fri.
    skipHolidays = true;
  } else if (/周末|weekend/i.test(text)) weekdays = [6, 7];
  else {
    const pick = new Set<number>();
    const groupRes = /(?:每周|每星期|每礼拜|周|星期|礼拜)([一二三四五六日天七]+)/g;
    let hit = groupRes.exec(text);
    while (hit) {
      for (const char of hit[1] ?? '') {
        const day = WEEKDAY_CHARS[char];
        if (day) pick.add(day);
      }
      hit = groupRes.exec(text);
    }
    if (pick.size > 0) weekdays = [...pick].sort((a, b) => a - b);
  }

  const timezone = readTimezonePhrase(text);
  return {
    hourLocal: hour,
    minuteLocal: minute,
    weekdays,
    ...(dayOfMonth !== undefined ? { dayOfMonth } : {}),
    ...(timezone ? { timezone } : {}),
    ...(skipHolidays ? { skipHolidays } : {}),
    matched,
  };
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}

function requireIntInRange(value: unknown, field: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${field} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

/** Runtime ids are registry keys: lowercase words joined by `-`. */
export function normalizeRuntime(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw new Error('runtime must be a lowercase runtime id such as auriga, doubao or codebuddy');
  }
  const text = value.trim();
  if (!text) return undefined;
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(text)) {
    throw new Error('runtime must be a lowercase runtime id such as auriga, doubao or codebuddy');
  }
  return text;
}

export function normalizeTimezone(value: unknown): string {
  const timezone = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new Error(`unknown timezone: ${timezone}`);
  }
  return timezone;
}

export function normalizeWeekdays(value: unknown): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error('weekdays must be an array of 1..7');
  if (value.length === 0) return undefined;
  const days = value.map(day => requireIntInRange(day, 'weekdays[]', 1, 7));
  return [...new Set<number>(days)].sort((a, b) => a - b);
}

/** Monthly date 1–31; null / empty clears it and restores the weekday rule. */
export function normalizeDayOfMonth(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requireIntInRange(value, 'dayOfMonth', 1, 31);
}

/**
 * Interval cadence in minutes: must tile a full day evenly so every window
 * lands on the same grid across midnight. Null / empty clears it.
 */
export function normalizeIntervalMinutes(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const minutes = requireIntInRange(value, 'intervalMinutes', 1, 1440);
  if (1440 % minutes !== 0) {
    throw new Error('intervalMinutes must divide a full day evenly (for example 5, 15, 30, 60, 120, 180, 360, 720)');
  }
  return minutes;
}

/**
 * 5-field cron expression on the local wall clock: trimmed, single-spaced, and
 * validated with the same parser `isDue` uses. Null / empty clears it.
 */
export function normalizeCronExpression(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('cronExpression must be a 5-field string');
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) return undefined;
  if (!parseCronExpression(text)) {
    throw new Error('cronExpression must be a valid 5-field cron expression (minute hour day-of-month month day-of-week)');
  }
  return text;
}

/** A schedule picks one repeat rule: weekday, monthly date, interval, or cron. */
export function assertDayRule(
  weekdays: number[] | undefined,
  dayOfMonth: number | undefined,
  intervalMinutes?: number | undefined,
  cronExpression?: string | undefined,
): void {
  if (weekdays !== undefined && dayOfMonth !== undefined) {
    throw new Error('dayOfMonth cannot be combined with weekdays');
  }
  if (intervalMinutes !== undefined && (weekdays !== undefined || dayOfMonth !== undefined)) {
    throw new Error('intervalMinutes cannot be combined with weekdays or dayOfMonth');
  }
  if (cronExpression !== undefined && (weekdays !== undefined || dayOfMonth !== undefined || intervalMinutes !== undefined)) {
    throw new Error('cronExpression cannot be combined with weekdays, dayOfMonth or intervalMinutes');
  }
}

export const SCHEDULED_GROUP_MAX_CHARS = 40;
export const SCHEDULED_TAG_MAX_CHARS = 24;
export const SCHEDULED_TAGS_MAX = 10;

/** Group label: trimmed; empty / null clears it. */
export function normalizeGroup(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('group must be a string');
  const text = value.trim();
  if (!text) return undefined;
  if (text.length > SCHEDULED_GROUP_MAX_CHARS) {
    throw new Error(`group must be at most ${SCHEDULED_GROUP_MAX_CHARS} characters`);
  }
  return text;
}

/** Tags: trimmed, non-empty, de-duplicated, bounded; empty list clears them. */
export function normalizeTags(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error('tags must be an array of strings');
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') throw new Error('tags must be an array of strings');
    const tag = raw.trim();
    if (!tag) continue;
    if (tag.length > SCHEDULED_TAG_MAX_CHARS) {
      throw new Error(`each tag must be at most ${SCHEDULED_TAG_MAX_CHARS} characters`);
    }
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  if (tags.length > SCHEDULED_TAGS_MAX) {
    throw new Error(`at most ${SCHEDULED_TAGS_MAX} tags are allowed`);
  }
  return tags.length > 0 ? tags : undefined;
}

export function normalizeCreateInput(input: CreateScheduledPromptInput): Omit<ScheduledPrompt, 'id' | 'createdAt' | 'updatedAt'> {
  const triggerKind = normalizeTriggerKind(input.triggerKind);
  const eventName = normalizeEventName(input.eventName, triggerKind);
  // Event prompts have no wall clock; the columns are NOT NULL, so they keep 0/0
  // and the console hides the time fields for them.
  const hourLocal = triggerKind !== 'schedule' ? 0 : requireIntInRange(input.hourLocal, 'hourLocal', 0, 23);
  const minuteLocal = triggerKind !== 'schedule' ? 0 : requireIntInRange(input.minuteLocal, 'minuteLocal', 0, 59);
  const weekdays = normalizeWeekdays(input.weekdays);
  const dayOfMonth = normalizeDayOfMonth(input.dayOfMonth);
  const intervalMinutes = normalizeIntervalMinutes(input.intervalMinutes);
  const cronExpression = normalizeCronExpression(input.cronExpression);
  assertDayRule(weekdays, dayOfMonth, intervalMinutes, cronExpression);
  return {
    organizationId: requireText(input.organizationId, 'organizationId'),
    name: requireText(input.name, 'name'),
    prompt: requireText(input.prompt, 'prompt'),
    assignee: typeof input.assignee === 'string' && input.assignee.trim() ? input.assignee.trim() : '',
    repo: typeof input.repo === 'string' && input.repo.trim() ? input.repo.trim() : undefined,
    runtime: normalizeRuntime(input.runtime),
    triggerKind,
    eventName,
    hourLocal,
    minuteLocal,
    timezone: normalizeTimezone(input.timezone),
    weekdays,
    dayOfMonth,
    intervalMinutes,
    cronExpression,
    group: normalizeGroup(input.group),
    tags: normalizeTags(input.tags),
    skipHolidays: input.skipHolidays === true ? true : undefined,
    enabled: input.enabled ?? true,
  };
}