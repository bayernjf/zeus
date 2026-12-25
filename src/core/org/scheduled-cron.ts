/**
 * Timezone-aware 5-field cron support for scheduled prompts (6.9).
 *
 * Same grammar as the orchestrator's UTC evaluator (`*`, `?`, lists, ranges,
 * steps; 7 = Sunday) so a hand-written expression means what crontab users
 * expect, but evaluated on the prompt's local wall clock: `0 9 * * 1-5` runs at
 * 09:00 in the prompt's own timezone, not in UTC.
 *
 * Nothing here reads the host clock or the database: the caller passes the
 * local day / weekday from `localParts()` and builds instants with
 * `zonedInstant()`, which keeps `scheduled-prompts.ts` the single owner of
 * timezone math.
 */

export interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  doms: Set<number>;
  months: Set<number>;
  /** 0=Sunday … 6=Saturday. */
  dows: Set<number>;
  domStar: boolean;
  dowStar: boolean;
}

/** Parse a 5-field expression into allowed-value sets, or null when invalid. */
export function parseCronExpression(expr: string): CronFields | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minutes = parseField(parts[0] ?? '', 0, 59);
  const hours = parseField(parts[1] ?? '', 0, 23);
  const doms = parseField(parts[2] ?? '', 1, 31);
  const months = parseField(parts[3] ?? '', 1, 12);
  const dows = parseField(parts[4] ?? '', 0, 7); // 7 normalizes to 0 (Sunday)
  if (!minutes || !hours || !doms || !months || !dows) return null;
  return {
    minutes,
    hours,
    doms,
    months,
    dows,
    domStar: isStar(parts[2] ?? ''),
    dowStar: isStar(parts[4] ?? ''),
  };
}

/**
 * True when the local calendar day matches the day / month fields.
 *
 * `weekday` is 1=Mon … 7=Sun (localParts); cron numbers days 0=Sun … 6=Sat.
 * When both day-of-month and day-of-week are constrained the match is an OR,
 * the same semantics as a hand-written crontab.
 */
export function cronDayMatches(fields: CronFields, day: string, weekday: number): boolean {
  const month = Number(day.slice(5, 7));
  if (!fields.months.has(month)) return false;
  const dom = Number(day.slice(8, 10));
  const dow = weekday % 7;
  if (fields.domStar && fields.dowStar) return true;
  if (fields.domStar) return fields.dows.has(dow);
  if (fields.dowStar) return fields.doms.has(dom);
  return fields.doms.has(dom) || fields.dows.has(dow);
}

/** True for the "any" tokens in a field. */
function isStar(field: string): boolean {
  return field === '*' || field === '?';
}

/** Parses one cron field into the set of allowed values, or null if invalid. */
function parseField(field: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  if (isStar(field)) {
    for (let value = min; value <= max; value += 1) out.add(value);
    return out;
  }
  for (const part of field.split(',')) {
    if (part === '') return null;
    let step = 1;
    let range = part;
    if (part.includes('/')) {
      const segments = part.split('/');
      const parsedStep = toInt(segments[1]);
      if (parsedStep === null || parsedStep <= 0) return null;
      step = parsedStep;
      const rawRange = segments[0] ?? '';
      range = rawRange === '' || rawRange === '*' || rawRange === '?' ? `${String(min)}-${String(max)}` : rawRange;
    }
    let low: number;
    let high: number;
    if (range.includes('-')) {
      const segments = range.split('-');
      const lowValue = toInt(segments[0]);
      const highValue = toInt(segments[1]);
      if (lowValue === null || highValue === null || lowValue > highValue) return null;
      low = lowValue;
      high = highValue;
    } else {
      const single = toInt(range);
      if (single === null) return null;
      low = single;
      high = single;
    }
    for (let value = low; value <= high; value += step) {
      // 7 is a valid Sunday spelling; the rest of the evaluator only sees 0.
      const normalized = value === 7 ? 0 : value;
      if (normalized < min || normalized > max) return null;
      out.add(normalized);
    }
  }
  return out;
}

function toInt(text: string | undefined): number | null {
  if (text === undefined || !/^\d+$/.test(text)) return null;
  return Number(text);
}