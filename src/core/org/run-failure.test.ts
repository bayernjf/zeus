/**
 * Failure classification: the whole point is that two failures needing
 * opposite responses must not read the same. These tests pin the classes the
 * operator acts on, plus the ordering that makes the patterns unambiguous.
 */
import { describe, expect, it } from 'vitest';
import {
  RUN_FAILURE_HINTS,
  RUN_FAILURE_LABELS,
  classifyRunFailure,
  describeRunFailure,
  isRunFailureKind,
  RunFailure,
} from './run-failure.js';

describe('classifyRunFailure', () => {
  it('lets a declared kind win over the prose', () => {
    const error = new RunFailure('auth', 'runtime "codebuddy" exited 1: 429 too many requests');
    // The message looks like a throttle, but the executor declared auth.
    expect(classifyRunFailure(error)).toBe('auth');
  });

  it('treats throttle as throttle even when the exit code is non-zero', () => {
    expect(classifyRunFailure(new Error('runtime "codebuddy" exited 1: 429 Too Many Requests'))).toBe('rate_limit');
    expect(classifyRunFailure(new Error('provider said: rate limit exceeded'))).toBe('rate_limit');
    expect(classifyRunFailure(new Error('模型限流，请稍后重试'))).toBe('rate_limit');
  });

  it('separates auth from a generic exit', () => {
    expect(classifyRunFailure(new Error('401 Unauthorized'))).toBe('auth');
    expect(classifyRunFailure(new Error('invalid api key'))).toBe('auth');
    expect(classifyRunFailure(new Error('not logged in'))).toBe('auth');
  });

  it('keeps timeout, missing runtime and empty output apart', () => {
    expect(classifyRunFailure(new Error('runtime "doubao" timed out after 600s'))).toBe('timeout');
    expect(classifyRunFailure(new Error('ACP process exceeded its wall-clock bound (3s)'))).toBe('timeout');
    expect(
      classifyRunFailure(new Error('scheduled prompt names runtime "nope", which is not registered')),
    ).toBe('runtime_missing');
    expect(classifyRunFailure(new Error('runtime "doubao" produced no output'))).toBe('empty_output');
  });

  it('falls back to exit_error or unknown, never silently to business', () => {
    expect(classifyRunFailure(new Error('runtime "doubao" exited 1: something broke'))).toBe('exit_error');
    expect(classifyRunFailure(new Error('kaboom'))).toBe('unknown');
    expect(classifyRunFailure('plain string')).toBe('unknown');
    expect(classifyRunFailure(undefined)).toBe('unknown');
  });
});

describe('the taxonomy itself', () => {
  it('gives every kind a label and a hint that names an action', () => {
    const kinds = [
      'rate_limit',
      'auth',
      'timeout',
      'runtime_missing',
      'empty_output',
      'exit_error',
      'interrupted',
      'unknown',
    ] as const;
    for (const kind of kinds) {
      expect(RUN_FAILURE_LABELS[kind]).toBeTruthy();
      const hint = RUN_FAILURE_HINTS[kind];
      expect(hint.length).toBeGreaterThan(10);
      // A hint that only restates the failure is useless; it must name an action.
      expect(hint).toMatch(/重跑|登录|拆小|检查|重新安装|看|补一条/);
      expect(describeRunFailure(kind)).toBe(`${RUN_FAILURE_LABELS[kind]}：${hint}`);
    }
  });

  it('rejects foreign values', () => {
    expect(isRunFailureKind('rate_limit')).toBe(true);
    expect(isRunFailureKind('interrupted')).toBe(true);
    expect(isRunFailureKind('throttle')).toBe(false);
    expect(isRunFailureKind(undefined)).toBe(false);
    expect(isRunFailureKind(null)).toBe(false);
    expect(isRunFailureKind(7)).toBe(false);
  });
});