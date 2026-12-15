/**
 * Rate-limit detection for runtime output.
 *
 * Why this exists: every CLI adapter here treats exit code 0 as "the task ran".
 * That assumption breaks the moment a provider throttles the account — codebuddy
 * 2.191.0 answers a throttled request with HTTP 429 rendered as plain text,
 * exits 0, touches no file, and the org task walks straight into `review` with a
 * green gate report. On 2026-12-15 that is exactly what happened to b-040: the
 * card read "review · gate fast passed 1/1" while the worktree had no commit and
 * the only output line was "429 您的使用量已超出频率限制". A daily automation
 * that reports success for a week while doing nothing is worse than one that
 * fails loudly, so the throttle has to be recognised before the exit code is
 * trusted.
 *
 * Scope note: this is detection only. Callers decide what to do — the apollo
 * executor fails the run, the scheduled runner may retry on a fallback runtime.
 */

export type RateLimitVerdict = {
  limited: boolean;
  /** Provider-supplied reset time, verbatim from the output when present. */
  resetAt?: string | undefined;
  /** The offending line, trimmed, for the run record. */
  line?: string | undefined;
};

/** One throttling signal. Each pattern must be specific enough that a normal
 * task transcript cannot match it: "429" alone appears in file contents and
 * line counts, so it only counts next to a throttle word. */
const THROTTLE_PATTERNS: RegExp[] = [
  // codebuddy / 豆包系：`429 您的使用量已超出频率限制，将在 2026-12-15 14:07:01 UTC+8 重置`
  /使用量已超出|超出频率限制|请求过于频繁/,
  // 通用 429 文案，必须同时出现状态码与限流语境，避免误伤任务输出里的数字
  /(?:^|[^\d])429(?:[^\d]|$).{0,120}(?:频率|限流|限制|rate|too many)/i,
  /(?:rate limit|too many requests).{0,120}429/i,
  // 配额类（与限流分开判，但同样意味着"这次没跑"）
  /insufficient_quota|quota exceeded|额度已用尽|余额不足/i,
];

const RESET_PATTERNS: RegExp[] = [
  /将在\s*([0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}:[0-9]{2}\s*(?:UTC[+-][0-9]{1,2}|Z)?)\s*重置/,
  /reset(?:s)?\s+(?:at|in)\s+([0-9:\-T Z+.]{8,40})/i,
  /try again in\s+([0-9]+\s*(?:ms|s|seconds|minutes))/i,
];

/** Scan runtime output for a throttling signal. Cheap: output is capped at 64KB. */
export function detectRateLimit(output: string | null | undefined): RateLimitVerdict {
  const text = output ?? '';
  if (!text) return { limited: false };

  for (const pattern of THROTTLE_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const line = lineAround(text, match.index);
    const resetAt = RESET_PATTERNS.map((re) => re.exec(text)?.[1]?.trim()).find(Boolean);
    return { limited: true, resetAt, line: line.slice(0, 300) };
  }
  return { limited: false };
}

function lineAround(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index) + 1;
  const end = text.indexOf('\n', index);
  return text.slice(start, end === -1 ? text.length : end).trim();
}

/** Human sentence for the run record / card evidence. */
export function describeRateLimit(verdict: RateLimitVerdict, runtimeId: string): string {
  const reset = verdict.resetAt ? `，provider 重置时间 ${verdict.resetAt}` : '';
  return (
    `runtime "${runtimeId}" 被限流（429/quota），本次没有真正执行${reset}` +
    (verdict.line ? `：${verdict.line}` : '')
  );
}