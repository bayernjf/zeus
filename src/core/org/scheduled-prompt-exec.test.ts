import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPromptExecutor, stripRuntimeBanner } from './scheduled-prompt-exec.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';

function prompt(overrides: Partial<ScheduledPrompt> = {}): ScheduledPrompt {
  const base: ScheduledPrompt = {
    id: 'sp-test-0001',
    organizationId: 'org:test',
    name: '每日英语单词',
    prompt: '列出十个计算机行业职场英语单词并给例句',
    triggerKind: 'schedule',
    hourLocal: 20,
    minuteLocal: 0,
    timezone: 'Asia/Shanghai',
    weekdays: [],
    enabled: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    assignee: '',
  };
  return { ...base, ...overrides };
}

const adapter = {
  id: 'doubao',
  buildCommand: (text: string, cwd: string) => ['doubao', '-p', text, '-C', cwd],
};

function executor(spawn: ReturnType<typeof vi.fn>) {
  return createPromptExecutor({
    spawn: spawn as never,
    resolveAdapter: id => (id === 'doubao' ? adapter : undefined),
    runsRoot: mkdtempSync(join(tmpdir(), 'zeus-prompt-runs-')),
    defaultRuntime: 'doubao',
    now: () => new Date('2026-12-15T12:00:00.000Z'),
  });
}

function ok(output: string) {
  return {
    exitCode: 0,
    output,
    timedOut: false,
    startedAt: '2026-12-15T12:00:00.000Z',
    completedAt: '2026-12-15T12:00:13.000Z',
  };
}

describe('stripRuntimeBanner', () => {
  it('drops leading json banners and keeps the answer', () => {
    expect(stripRuntimeBanner('{"type":"session","session_id":"1"}\n1. deploy — 部署')).toBe('1. deploy — 部署');
  });

  it('keeps json that is part of the answer', () => {
    const text = '答案如下：\n{"type":"session"}';
    expect(stripRuntimeBanner(text)).toBe(text);
  });
});

describe('createPromptExecutor', () => {
  it('answers the prompt with the runtime stdout, not a card', async () => {
    const spawn = vi.fn(async () => ok('{"type":"session","session_id":"1"}\n| 1 | deploy |'));
    const result = await executor(spawn).run(prompt());

    expect(result.output).toBe('| 1 | deploy |');
    expect(result.runtime).toBe('doubao');
    expect(result.durationMs).toBe(13_000);
    expect(spawn).toHaveBeenCalledTimes(1);
    const [argv] = spawn.mock.calls[0] as unknown as [string[]];
    expect(argv.slice(0, 2)).toEqual(['doubao', '-p']);
  });

  it('fails loudly when the runtime exits non-zero', async () => {
    const spawn = vi.fn(async () => ({ ...ok('quota exhausted'), exitCode: 3 }));
    await expect(executor(spawn).run(prompt())).rejects.toThrow(/exited 3: quota exhausted/);
  });

  it('fails on a timeout instead of returning half an answer', async () => {
    const spawn = vi.fn(async () => ({ ...ok('partial'), timedOut: true }));
    await expect(executor(spawn).run(prompt())).rejects.toThrow(/timed out/);
  });

  it('refuses a runtime the registry does not know', async () => {
    const spawn = vi.fn(async () => ok('x'));
    await expect(executor(spawn).run(prompt({ runtime: 'nope' }))).rejects.toThrow(
      /runtime "nope", which is not registered/,
    );
    expect(spawn).not.toHaveBeenCalled();
  });

  it('treats empty output as a failure so the row does not look successful', async () => {
    const spawn = vi.fn(async () => ok('   '));
    await expect(executor(spawn).run(prompt())).rejects.toThrow(/produced no output/);
  });
});
// 2026-12-15: codebuddy answered a throttled request with "429 您的使用量已超出
// 频率限制" and exit 0, and the card walked into review as if it had worked.
const THROTTLED =
  '429 您的使用量已超出频率限制，将在 2026-12-15 14:07:01 UTC+8 重置，您也可以切换其他模型继续使用。';

describe('throttled provider is a failure, not an answer', () => {
  it('is rejected even though the CLI exited 0', async () => {
    const spawn = vi.fn(async () => ok(THROTTLED));
    await expect(executor(spawn).run(prompt())).rejects.toThrow(/被限流/);
  });

  it('keeps the provider reset time in the message', async () => {
    const spawn = vi.fn(async () => ok(THROTTLED));
    await expect(executor(spawn).run(prompt())).rejects.toThrow(/2026-12-15 14:07:01 UTC\+8/);
  });

  it('retries once on the fallback runtime and reports which one answered', async () => {
    const spawn = vi
      .fn()
      .mockResolvedValueOnce(ok(THROTTLED))
      .mockResolvedValueOnce(ok('十个单词：deadline、stakeholder……'));
    const ex = createPromptExecutor({
      spawn: spawn as never,
      resolveAdapter: id =>
        id === 'codebuddy'
          ? { id: 'codebuddy', buildCommand: (t: string) => ['codebuddy', '-p', t] }
          : { id: 'doubao', buildCommand: (t: string) => ['doubao', '-p', t] },
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-prompt-runs-')),
      defaultRuntime: 'codebuddy',
      fallbackRuntime: 'doubao',
      now: () => new Date('2026-12-15T12:00:00.000Z'),
    });
    const result = await ex.run(prompt({ runtime: 'codebuddy' }));
    expect(result.runtime).toBe('doubao');
    expect(result.output).toContain('deadline');
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('does not retry when no fallback is configured', async () => {
    const spawn = vi.fn(async () => ok(THROTTLED));
    await expect(executor(spawn).run(prompt())).rejects.toThrow(/被限流/);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('leaves an ordinary answer alone', async () => {
    const spawn = vi.fn(async () => ok('1. deadline 截止日期\n例句：The deadline is Friday.'));
    const result = await executor(spawn).run(prompt());
    expect(result.output).toContain('deadline');
    expect(result.runtime).toBe('doubao');
  });
});

describe('event context reaches the runtime (trigger model v2)', () => {
  it('appends the event to the instruction and keeps the sentence first', async () => {
    const spawn = vi.fn(async () => ok('要点：改动集中在鉴权路径'));
    await executor(spawn).run(prompt(), {
      name: 'board.task.review',
      id: 'b-1@2026-12-24T10:00:00.000Z',
      at: '2026-12-24T10:00:00.000Z',
      summary: '卡片 b-1《每日巡检》进入待评审',
      details: { 卡片: 'b-1', 标题: '每日巡检' },
    });

    const [argv] = spawn.mock.calls[0] as unknown as [string[]];
    const instruction = argv[2] ?? '';
    expect(instruction.startsWith('列出十个计算机行业职场英语单词并给例句')).toBe(true);
    expect(instruction).toContain('事件 / event: board.task.review');
    expect(instruction).toContain('卡片: b-1');
  });

  it('appends a webhook occurrence without the event wording', async () => {
    const spawn = vi.fn(async () => ok('webhook 已收到'));
    await executor(spawn).run(prompt({ triggerKind: 'webhook' }), {
      trigger: 'webhook',
      key: 'Evt-1',
      at: '2026-12-24T10:00:00.000Z',
      summary: '部署完成',
      details: { repo: 'zeus' },
    });

    const [argv] = spawn.mock.calls[0] as unknown as [string[]];
    const instruction = argv[2] ?? '';
    expect(instruction.startsWith('列出十个计算机行业职场英语单词并给例句')).toBe(true);
    expect(instruction).toContain('触发 / trigger: webhook');
    expect(instruction).toContain('请求 / request: Evt-1');
    expect(instruction).toContain('摘要 / summary: 部署完成');
    expect(instruction).toContain('repo: zeus');
    expect(instruction).not.toContain('事件 / event:');
  });

  it('leaves the instruction untouched when there is no event', async () => {
    const spawn = vi.fn(async () => ok('ok'));
    await executor(spawn).run(prompt());

    const [argv] = spawn.mock.calls[0] as unknown as [string[]];
    expect(argv[2]).toBe('列出十个计算机行业职场英语单词并给例句');
  });
});
