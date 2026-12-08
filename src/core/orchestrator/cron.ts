/**
 * Minimal 5-field cron evaluator (UTC).
 *
 * Supports `*`, `?`, lists (`a,b`), ranges (`a-b`) and steps (`0/15`,
 * `a-b/n`). Returns the next fire time strictly after `from`, or `null` when the
 * expression is invalid or nothing matches within a ~10-year horizon.
 *
 * Evaluated in UTC on purpose: the same expression must fire at the same instant
 * regardless of the host's timezone. Migrated verbatim from the source product
 * (server/src/cron.ts, 117 lines) so a schedule already written for the old
 * system keeps the same meaning here.
 */
export function nextRunAfter(expr: string, from: Date): Date | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;

  const minutes = parseField(parts[0] ?? '', 0, 59);
  const hours = parseField(parts[1] ?? '', 0, 23);
  const doms = parseField(parts[2] ?? '', 1, 31);
  const months = parseField(parts[3] ?? '', 1, 12);
  const dows = parseField(parts[4] ?? '', 0, 7); // 7 normalizes to 0 (Sunday)
  if (!minutes || !hours || !doms || !months || !dows) return null;

  const domStar = isStar(parts[2] ?? '');
  const dowStar = isStar(parts[4] ?? '');

  const next = new Date(from.getTime());
  next.setUTCMilliseconds(0);
  next.setUTCSeconds(0);
  next.setUTCMinutes(next.getUTCMinutes() + 1); // strictly after `from`

  const limit = from.getTime() + 10 * 366 * 24 * 60 * 60 * 1000;

  while (next.getTime() < limit) {
    if (!months.has(next.getUTCMonth() + 1)) {
      next.setUTCDate(1);
      next.setUTCHours(0, 0, 0, 0);
      next.setUTCMonth(next.getUTCMonth() + 1);
      continue;
    }

    const date = next.getUTCDate();
    const dow = next.getUTCDay();
    let dayOk: boolean;
    if (domStar && dowStar) dayOk = true;
    else if (domStar) dayOk = dows.has(dow);
    else if (dowStar) dayOk = doms.has(date);
    // Both fields constrained: the source treats them as OR, which is what
    // operators expect from a hand-written crontab.
    else dayOk = doms.has(date) || dows.has(dow);
    if (!dayOk) {
      next.setUTCDate(next.getUTCDate() + 1);
      next.setUTCHours(0, 0, 0, 0);
      continue;
    }

    if (!hours.has(next.getUTCHours())) {
      next.setUTCMinutes(0, 0, 0);
      next.setUTCHours(next.getUTCHours() + 1);
      continue;
    }
    if (!minutes.has(next.getUTCMinutes())) {
      next.setUTCSeconds(0, 0);
      next.setUTCMinutes(next.getUTCMinutes() + 1);
      continue;
    }

    return new Date(next);
  }
  return null;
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
