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