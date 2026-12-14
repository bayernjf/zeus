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
  /** `agent:<employeeId>`; resolved against the roster on every fire. */
  assignee: string;
  /** Workspace repo. Required by the executor; defaults to the org default. */
  repo?: string | undefined;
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
  assignee: string;
  repo?: string | undefined;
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
    assignee: requireText(input.assignee, 'assignee'),
    repo: typeof input.repo === 'string' && input.repo.trim() ? input.repo.trim() : undefined,
    hourLocal: requireIntInRange(input.hourLocal, 'hourLocal', 0, 23),
    minuteLocal: requireIntInRange(input.minuteLocal, 'minuteLocal', 0, 59),
    timezone: normalizeTimezone(input.timezone),
    weekdays: normalizeWeekdays(input.weekdays),
    enabled: input.enabled ?? true,
  };
}