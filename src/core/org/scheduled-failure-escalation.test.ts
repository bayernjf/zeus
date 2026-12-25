/**
 * 6.13 / P4-47: scheduled consecutive-failure escalation.
 *
 * Pins the streak rule (newest-first, only leading `failed` rows count) and
 * the one-alert-per-outage contract (built only at the exact threshold
 * crossing, keyed by the streak's first failed run id).
 */
import { describe, expect, it } from 'vitest';
import type { ScheduledPromptRun } from '../persistence/sqlite-scheduled-prompt-store.js';
import {
  SCHEDULED_FAILURE_ERROR_MAX_CHARS,
  SCHEDULED_FAILURE_ESCALATION_THRESHOLD,
  SCHEDULED_FAILURE_ESCALATION_TYPE,
  consecutiveFailureStreak,
  scheduledFailureDeliveryId,
  scheduledFailureEscalation,
} from './scheduled-failure-escalation.js';

const prompt = { id: 'sp_1', name: '每日英语单词', organizationId: 'org:test' };

function run(id: string, overrides: Partial<ScheduledPromptRun> = {}): ScheduledPromptRun {
  return {
    id,
    promptId: 'sp_1',
    firedAt: `2026-12-2${id.slice(-1)}T12:00:00.000Z`,
    trigger: 'schedule',
    status: 'failed',
    ...overrides,
  };
}

describe('consecutiveFailureStreak', () => {
  it('returns undefined when there is no history or the newest run did not fail', () => {
    expect(consecutiveFailureStreak([])).toBeUndefined();
    expect(consecutiveFailureStreak([run('f1', { status: 'done' })])).toBeUndefined();
    expect(consecutiveFailureStreak([run('r1', { status: 'running' })])).toBeUndefined();
  });

  it('counts only the leading failed runs (newest-first) and stops at any other status', () => {
    const runs = [
      run('f3'),
      run('f2'),
      run('f1'),
      run('ok', { status: 'done' }),
      run('old', { status: 'failed' }),
    ];
    const streak = consecutiveFailureStreak(runs);
    expect(streak).toMatchObject({
      length: 3,
      firstFailedRunId: 'f1',
      firstFailedAt: '2026-12-21T12:00:00.000Z',
      lastFailedRunId: 'f3',
      lastFiredAt: '2026-12-23T12:00:00.000Z',
    });
  });

  it('a running row ends the streak instead of extending it', () => {
    const streak = consecutiveFailureStreak([run('r', { status: 'running' }), run('f1')]);
    expect(streak).toBeUndefined();
  });

  it('carries the newest failure kind, a capped error and the runtime', () => {
    const streak = consecutiveFailureStreak([
      run('f2', {
        error: `quota exhausted: ${'e'.repeat(SCHEDULED_FAILURE_ERROR_MAX_CHARS)}`,
        failureKind: 'rate_limit',
        runtime: 'codebuddy',
      }),
      run('f1', { error: 'old error', failureKind: 'timeout' }),
    ]);
    expect(streak?.failureKind).toBe('rate_limit');
    expect(streak?.error).toHaveLength(SCHEDULED_FAILURE_ERROR_MAX_CHARS);
    expect(streak?.runtime).toBe('codebuddy');
  });

  it('omits an empty error string', () => {
    expect('error' in (consecutiveFailureStreak([run('f1', { error: '' })]) ?? {})).toBe(false);
  });
});

describe('scheduledFailureEscalation', () => {
  const runs = [run('f3'), run('f2'), run('f1')];

  it('defaults to a threshold of three', () => {
    expect(SCHEDULED_FAILURE_ESCALATION_THRESHOLD).toBe(3);
    expect(scheduledFailureEscalation(prompt, runs, '2026-12-25T12:00:05.000Z')).toBeDefined();
  });

  it('stays silent below the threshold', () => {
    expect(scheduledFailureEscalation(prompt, runs.slice(0, 2), '2026-12-25T12:00:05.000Z')).toBeUndefined();
  });

  it('does not re-send once the streak is already past the threshold', () => {
    const longer = [run('f4'), ...runs];
    expect(scheduledFailureEscalation(prompt, longer, '2026-12-25T12:00:05.000Z')).toBeUndefined();
  });

  it('builds the payload at the exact crossing', () => {
    const escalation = scheduledFailureEscalation(
      prompt,
      [run('f3', { error: 'CLI exited 1', failureKind: 'exit_error', runtime: 'doubao' }), ...runs.slice(1)],
      '2026-12-25T12:00:05.000Z',
    );
    expect(escalation).toEqual({
      type: SCHEDULED_FAILURE_ESCALATION_TYPE,
      promptId: 'sp_1',
      promptName: '每日英语单词',
      organizationId: 'org:test',
      consecutiveFailures: 3,
      threshold: 3,
      firstFailedRunId: 'f1',
      firstFailedAt: '2026-12-21T12:00:00.000Z',
      lastRunId: 'f3',
      lastFiredAt: '2026-12-23T12:00:00.000Z',
      escalatedAt: '2026-12-25T12:00:05.000Z',
      failureKind: 'exit_error',
      error: 'CLI exited 1',
      runtime: 'doubao',
    });
  });

  it('starts a new alert opportunity after a successful run resets the streak', () => {
    const nextStreak = [run('n3'), run('n2'), run('n1')];
    const first = scheduledFailureEscalation(prompt, runs, '2026-12-25T12:00:05.000Z');
    const second = scheduledFailureEscalation(prompt, nextStreak, '2026-12-28T12:00:05.000Z');
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(scheduledFailureDeliveryId(second!)).not.toBe(scheduledFailureDeliveryId(first!));
  });

  it('honours a custom threshold and rejects nonsense ones', () => {
    expect(scheduledFailureEscalation(prompt, runs.slice(0, 2), '2026-12-25T12:00:05.000Z', 2)).toBeDefined();
    expect(scheduledFailureEscalation(prompt, runs, '2026-12-25T12:00:05.000Z', 0)).toBeUndefined();
    expect(scheduledFailureEscalation(prompt, runs, '2026-12-25T12:00:05.000Z', 2.5)).toBeUndefined();
  });
});

describe('scheduledFailureDeliveryId', () => {
  it('is keyed by the streak anchor, so one outage maps to one id', () => {
    expect(scheduledFailureDeliveryId({ firstFailedRunId: 'f1' })).toBe('scheduled:f1:failure-escalation');
  });
});