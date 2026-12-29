import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildChatHistorySection, buildChatPrompt, createChatTurnExecutor } from './chat-turn-exec.js';
import type { ChatMessage, Conversation } from './chat-store.js';

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'cv_test',
    employeeId: 'emp-doubao',
    runtimeId: 'doubao',
    title: '新对话',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
    ...overrides,
  };
}

function message(role: ChatMessage['role'], content: string): ChatMessage {
  return {
    id: `msg_${Math.random().toString(16).slice(2)}`,
    conversationId: 'cv_test',
    role,
    content,
    createdAt: '2026-12-16T08:00:00.000Z',
  };
}

const doubao = {
  id: 'doubao',
  buildCommand: (text: string, cwd: string) => ['doubao', '-p', text, '-C', cwd],
};
const codebuddy = {
  id: 'codebuddy',
  buildCommand: (text: string) => ['codebuddy', '-p', text],
};

function executor(spawn: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) {
  return createChatTurnExecutor({
    spawn: spawn as never,
    resolveAdapter: id => (id === 'doubao' ? doubao : id === 'codebuddy' ? codebuddy : undefined),
    runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-runs-')),
    defaultRuntime: 'doubao',
    fallbackRuntime: 'codebuddy',
    now: () => new Date('2026-12-16T12:00:00.000Z'),
    ...extra,
  });
}

function ok(output: string) {
  return {
    exitCode: 0,
    output,
    timedOut: false,
    startedAt: '2026-12-16T12:00:00.000Z',
    completedAt: '2026-12-16T12:00:07.000Z',
  };
}

describe('buildChatPrompt', () => {
  it('lays out identity, skill, history and this turn in order', () => {
    const prompt = buildChatPrompt({
      systemPrompt: '你是 zeus 的员工 doubao。',
      skills: [{ id: 'apollo-board', instructions: '用 zeus board 建卡。' }],
      history: [message('user', '你好'), message('agent', '你好！'), message('system', '上次失败')],
      userText: '建张卡',
    });
    expect(prompt).toBe(
      [
        '[身份]\n你是 zeus 的员工 doubao。',
        '[技能: apollo-board]\n用 zeus board 建卡。',
        '[对话历史]\n[user] 你好\n[agent] 你好！',
        '[本轮]\n建张卡',
      ].join('\n\n'),
    );
  });

  it('keeps only the newest history lines within the message and character budget', () => {
    const history = Array.from({ length: 16 }, (_, i) => message(i % 2 === 0 ? 'user' : 'agent', `line-${i}`));
    const prompt = buildChatPrompt({ skills: [], history, userText: 'now' });
    expect(prompt).toContain('[user] line-4');
    expect(prompt).toContain('[agent] line-15');
    expect(prompt).not.toContain('line-0');
    expect(prompt).not.toContain('line-3');

    const big = [message('user', 'x'.repeat(10_000)), message('user', 'y'.repeat(10_000)), message('agent', 'z'.repeat(20_000))];
    const clipped = buildChatPrompt({ skills: [], history: big, userText: 'now' });
    expect(clipped.length).toBeLessThan(40_000);
    expect(clipped).toContain('z'.repeat(100));
  });

  it('uses the task-group projection block and never appends raw history beside it', () => {
    const prompt = buildChatPrompt({
      skills: [],
      projectionText: '[任务群上下文投影 chat-context-projection-v1]\n[参与人] Agent One',
      history: [message('user', 'RAW_HISTORY_MUST_NOT_APPEAR')],
      userText: '当前问题',
    });
    expect(prompt).toContain('[任务群上下文投影 chat-context-projection-v1]');
    expect(prompt).toContain('[本轮]\n当前问题');
    expect(prompt).not.toContain('RAW_HISTORY_MUST_NOT_APPEAR');
    expect(prompt).not.toContain('[对话历史]');
  });

  it('reports how much history was kept / truncated and skips empty agent rows (M10d rebuild)', () => {
    const history = Array.from({ length: 16 }, (_, i) => message(i % 2 === 0 ? 'user' : 'agent', `line-${i}`));
    const section = buildChatHistorySection(history);
    expect(section.messageCount).toBe(12);
    expect(section.truncated).toBe(true);
    expect(section.text).toContain('[user] line-4');
    expect(section.text).not.toContain('line-3');

    const withEmpty = [message('user', '问题'), message('agent', '   '), message('agent', '回答')];
    const kept = buildChatHistorySection(withEmpty);
    expect(kept.messageCount).toBe(2);
    expect(kept.truncated).toBe(false);
    expect(kept.text).toBe('[user] 问题\n[agent] 回答');
  });
})

describe('createChatTurnExecutor', () => {
  it('answers with the runtime stdout, strips banner and passes a restricted child env', async () => {
    const spawn = vi.fn(
      async (_argv: string[], _opts: { env?: Record<string, string>; envMode?: string }) =>
        ok('{"type":"session","session_id":"1"}\n好，这就建卡'),
    );
    const run = await executor(spawn, {
      env: () => ({ ZEUS_BOARD_URL: 'http://127.0.0.1:8787', ZEUS_BOARD_TOKEN: 't' }),
    }).run({
      conversation: conversation(),
      skills: [],
      history: [],
      userText: '你好',
    });
    expect(run.output).toBe('好，这就建卡');
    expect(run.runtime).toBe('doubao');
    expect(run.requestedRuntime).toBe('doubao');
    expect(run.durationMs).toBe(7000);
    const opts = spawn.mock.calls[0]?.[1];
    // The child env is an allow-list handed verbatim, not a merge over the host.
    expect(opts?.envMode).toBe('replace');
    // The board URL survives the allow-list; a ZEUS_*TOKEN never does.
    expect(opts?.env?.ZEUS_BOARD_URL).toBe('http://127.0.0.1:8787');
    expect(opts?.env?.ZEUS_BOARD_TOKEN).toBeUndefined();
    // Base keys still reach the child.
    expect(typeof opts?.env?.HOME).toBe('string');
    const argv = spawn.mock.calls[0]?.[0] ?? [];
    expect(argv[1]).toBe('-p');
    expect(argv[2]).toContain('[本轮]\n你好');
  });

  it('falls back to the other runtime once when throttled', async () => {
    const spawn = vi
      .fn(async (_argv: string[], _opts: { env?: Record<string, string> }) => ok(''))
      .mockResolvedValueOnce(ok('429 您的使用量已超出频率限制，将在 2026-12-16 14:07:01 UTC+8 重置'))
      .mockResolvedValueOnce(ok('备用答案'));
    const run = await executor(spawn).run({ conversation: conversation(), skills: [], history: [], userText: '在吗' });
    expect(run.runtime).toBe('codebuddy');
    expect(run.requestedRuntime).toBe('doubao');
    expect(run.output).toBe('备用答案');
    expect(spawn.mock.calls[1]?.[0]?.[0]).toBe('codebuddy');
  });

  it('classifies timeout, non-zero exit, empty output and unknown runtime', async () => {
    await expect(
      executor(vi.fn(async () => ({ exitCode: null, output: '', timedOut: true, startedAt: 'a', completedAt: 'b' }))).run({
        conversation: conversation(),
        skills: [],
        history: [],
        userText: 'x',
      }),
    ).rejects.toMatchObject({ kind: 'timeout' });

    await expect(
      executor(vi.fn(async () => ({ exitCode: 2, output: 'boom', timedOut: false, startedAt: 'a', completedAt: 'b' }))).run({
        conversation: conversation(),
        skills: [],
        history: [],
        userText: 'x',
      }),
    ).rejects.toMatchObject({ kind: 'exit_error' });

    await expect(
      executor(vi.fn(async () => ok('   '))).run({ conversation: conversation(), skills: [], history: [], userText: 'x' }),
    ).rejects.toMatchObject({ kind: 'empty_output' });

    await expect(
      executor(vi.fn()).run({
        conversation: conversation({ runtimeId: 'aider' }),
        skills: [],
        history: [],
        userText: 'x',
      }),
    ).rejects.toMatchObject({ kind: 'runtime_missing' });
  });
})