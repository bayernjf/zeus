/**
 * Operator-defined recurring prompts.
 *
 * A scheduled prompt is a saved instruction plus a local-time trigger. When its
 * window comes due the runner creates one board card and dispatches it through
 * the normal card path, so the answer lands somewhere reviewable instead of a
 * side channel. Nothing here talks to HTTP or to the dispatcher; the runner
 * receives a `fire` callback so the trigger logic stays unit-testable.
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
  hourLocal: number;
  minuteLocal: number;
  /** IANA zone the hour/minute are expressed in. */
  timezone: string;
  /** 1=Monday … 7=Sunday. Absent or empty means every day. */
  weekdays?: number[] | undefined;
  enabled: boolean;
  /** Local window key of the last fire, e.g. `2026-12-15T20:00`. */
  lastFiredKey?: string | undefined;
  lastFiredAt?: string | undefined;
  lastCardId?: string | undefined;
  lastError?: string | undefined;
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
  hourLocal: number;
  minuteLocal: number;
  timezone?: string | undefined;
  weekdays?: number[] | undefined;
  enabled?: boolean | undefined;
}

export interface UpdateScheduledPromptInput {
  name?: string | undefined;
  prompt?: string | undefined;
  assignee?: string | undefined;
  repo?: string | null | undefined;
  runtime?: string | null | undefined;
  hourLocal?: number | undefined;
  minuteLocal?: number | undefined;
  timezone?: string | undefined;
  weekdays?: number[] | null | undefined;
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
export function fireKey(prompt: Pick<ScheduledPrompt, 'timezone' | 'hourLocal' | 'minuteLocal'>, now: Date): string {
  const local = localParts(now, prompt.timezone);
  const hh = String(prompt.hourLocal).padStart(2, '0');
  const mm = String(prompt.minuteLocal).padStart(2, '0');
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
export function isDue(prompt: ScheduledPrompt, now: Date = new Date()): boolean {
  if (!prompt.enabled) return false;
  const local = localParts(now, prompt.timezone);
  if (local.hour !== prompt.hourLocal || local.minute !== prompt.minuteLocal) return false;
  const days = prompt.weekdays ?? [];
  if (days.length > 0 && !days.includes(local.weekday)) return false;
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
  prompt: Pick<ScheduledPrompt, 'enabled' | 'weekdays' | 'hourLocal' | 'minuteLocal' | 'timezone'>,
  now: Date = new Date(),
): Date | undefined {
  if (!prompt.enabled) return undefined;
  const days = prompt.weekdays ?? [];
  const today = localParts(now, prompt.timezone);
  // Walking the calendar in UTC keeps a DST shift from skipping or repeating a day.
  const base = Date.parse(`${today.day}T00:00:00Z`);
  for (let offset = 0; offset <= 8; offset += 1) {
    const cursor = new Date(base + offset * 86_400_000);
    const weekday = ((cursor.getUTCDay() + 6) % 7) + 1;
    if (days.length > 0 && !days.includes(weekday)) continue;
    const at = zonedInstant(cursor.toISOString().slice(0, 10), prompt.hourLocal, prompt.minuteLocal, prompt.timezone);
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
  /** The fragment the time came from, so the console can echo it back. */
  matched: string;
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
export function parseScheduleText(input: string): ParsedSchedule | undefined {
  const text = String(input ?? '').replace(/\s+/g, '');
  if (!text) return undefined;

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
  if (/工作日|weekday/i.test(text)) weekdays = [1, 2, 3, 4, 5];
  else if (/周末|weekend/i.test(text)) weekdays = [6, 7];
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

  return { hourLocal: hour, minuteLocal: minute, weekdays, matched };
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
  const text = String(value).trim();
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

export function normalizeCreateInput(input: CreateScheduledPromptInput): Omit<ScheduledPrompt, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    organizationId: requireText(input.organizationId, 'organizationId'),
    name: requireText(input.name, 'name'),
    prompt: requireText(input.prompt, 'prompt'),
    assignee: typeof input.assignee === 'string' && input.assignee.trim() ? input.assignee.trim() : '',
    repo: typeof input.repo === 'string' && input.repo.trim() ? input.repo.trim() : undefined,
    runtime: normalizeRuntime(input.runtime),
    hourLocal: requireIntInRange(input.hourLocal, 'hourLocal', 0, 23),
    minuteLocal: requireIntInRange(input.minuteLocal, 'minuteLocal', 0, 59),
    timezone: normalizeTimezone(input.timezone),
    weekdays: normalizeWeekdays(input.weekdays),
    enabled: input.enabled ?? true,
  };
}