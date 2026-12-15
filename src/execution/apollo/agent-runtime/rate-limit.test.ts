import { describe, expect, it } from 'vitest';
import { detectRateLimit, describeRateLimit } from './rate-limit.js';

describe('detectRateLimit', () => {
  it('catches the codebuddy 429 sentence and keeps the reset time', () => {
    const verdict = detectRateLimit(
      '429 您的使用量已超出频率限制，将在 2026-12-15 14:07:01 UTC+8 重置，您也可以切换其他模型继续使用。',
    );
    expect(verdict.limited).toBe(true);
    expect(verdict.resetAt).toBe('2026-12-15 14:07:01 UTC+8');
    expect(verdict.line).toContain('429');
  });

  it('catches an English rate-limit page', () => {
    expect(detectRateLimit('HTTP 429 too many requests, retry later').limited).toBe(true);
    expect(detectRateLimit('rate limit exceeded: 429').limited).toBe(true);
  });

  it('catches quota exhaustion', () => {
    expect(detectRateLimit('insufficient_quota: you exceeded your current quota').limited).toBe(true);
    expect(detectRateLimit('余额不足，请充值').limited).toBe(true);
  });

  it('ignores a plain answer that happens to contain numbers', () => {
    expect(detectRateLimit('共 429 行代码，10 个文件，耗时 12 秒').limited).toBe(false);
    expect(detectRateLimit('1. deadline 截止日期').limited).toBe(false);
    expect(detectRateLimit('').limited).toBe(false);
    expect(detectRateLimit(null).limited).toBe(false);
  });

  it('describes the verdict for the run record', () => {
    const v = detectRateLimit('429 您的使用量已超出频率限制，将在 2026-12-15 14:07:01 UTC+8 重置');
    const text = describeRateLimit(v, 'codebuddy');
    expect(text).toContain('codebuddy');
    expect(text).toContain('没有真正执行');
    expect(text).toContain('2026-12-15 14:07:01 UTC+8');
  });
});
