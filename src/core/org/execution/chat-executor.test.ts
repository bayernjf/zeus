import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createChatTurnExecutor } from '../chat-turn-exec.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Json, OrgTask } from '../types.js';
import type { ExecutorContext, ExecutionProgress } from './index.js';
import { ChatOrgTaskExecutor, buildChatOrgTaskPrompt, collectWorkspaceChanges, parseChatOrgTaskPayload } from './chat-executor.js';

const AT = '2026-12-30T04:00:00.000Z';

function task(overrides: Partial<OrgTask> & { payload: Json }): OrgTask {
  return {
    format: 'zeus-org-task',
    version: 1,
    id: 'task-chat-1',
    organizationId: 'org-1',
    title: '任务群执行任务',
    status: 'running',
    transitions: [],
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

function makeContext(input: OrgTask, skillInstructions: string[] = []): {
  ctx: ExecutorContext;
  progress: ExecutionProgress[];
  actions: string[];
} {
  const progress: ExecutionProgress[] = [];
  const actions: string[] = [];
  const ctx: ExecutorContext = {
    task: input,
    target: { allowedTools: [], decisionScope: 'D2', departmentId: 'dep-1', skillInstructions },
    agentId: 'agent-1',
    resumed: false,
    allowedTools: [],
    credentialRefs: [],
    signal: new AbortController().signal,
    remainingMs: 60_000,
    reportProgress: p => progress.push(p),
    requestDecision: async () => {
      throw new Error('unexpected decision');
    },
    tool: async () => {
      throw new Error('unexpected tool call');
    },
    action: async <T extends Json>(key: string, fn: () => Promise<T>): Promise<T> => {
      actions.push(key);
      return fn();
    },
  };
  return { ctx, progress, actions };
}

function ok(output: string) {
  return {
    exitCode: 0,
    output,
    timedOut: false,
    startedAt: '2026-12-30T04:00:00.000Z',
    completedAt: '2026-12-30T04:00:07.000Z',
  };
}

const chatPayload = {
  source: 'chat_task_group',
  conversationId: 'cv_1',
  upgradeId: 'upg_1',
  conversationTitle: 'M3 任务群',
  goal: '输出验收报告',
  constraints: '只读，不改仓库',
  acceptance: '报告包含结论与问题清单',
  rationale: '需要员工执行',
  sourceMessageIds: ['msg_1', 'msg_2'],
};

describe('parseChatOrgTaskPayload / buildChatOrgTaskPrompt', () => {
  it('parses chat-origin payloads and assembles the task prompt', () => {
    const parsed = parseChatOrgTaskPayload(chatPayload);
    expect(parsed).toMatchObject({ source: 'chat_task_group', goal: '输出验收报告', sourceMessageIds: ['msg_1', 'msg_2'] });
    const prompt = buildChatOrgTaskPrompt({ ...parsed, taskTitle: '验收报告任务' });
    expect(prompt).toContain('[任务执行]');
    expect(prompt).toContain('标题：验收报告任务');
    expect(prompt).toContain('来源任务群：M3 任务群');
    expect(prompt).toContain('目标：输出验收报告');
    expect(prompt).toContain('约束：只读，不改仓库');
    expect(prompt).toContain('验收标准：报告包含结论与问题清单');
    expect(prompt).toContain('来源消息：msg_1, msg_2');
  });

  it('rejects missing fields and non-chat payloads', () => {
    expect(() => parseChatOrgTaskPayload({ goal: 'g' })).toThrow(/source/);
    expect(() => parseChatOrgTaskPayload({ source: 'chat_task_group', goal: 'g', constraints: 'c' })).toThrow(/acceptance/);
    expect(() => parseChatOrgTaskPayload({ source: 'chat_task_group', goal: ' ', constraints: 'c', acceptance: 'a' })).toThrow(/goal/);
  });
});

describe('ChatOrgTaskExecutor', () => {
  it('runs the employee runtime in a scratch dir with identity, skills, prompt and restricted env', async () => {
    const runsRoot = mkdtempSync(join(tmpdir(), 'zeus-chat-org-'));
    const spawn = vi.fn(async () => ok('{"type":"session","session_id":"1"}\n任务已完成：验收通过'));
    const seen: {
      argv?: string[];
      opts?: { cwd: string; env?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number };
    } = {};
    const actualSpawn = vi.fn(async (argv: string[], opts: { cwd: string; env?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number }) => {
      seen.argv = argv;
      seen.opts = opts;
      return ok('{"type":"session","session_id":"1"}\n任务已完成：验收通过');
    });
    const previous = process.env.ZEUS_INTERNAL_TOKEN;
    process.env.ZEUS_INTERNAL_TOKEN = 'must-not-leak';
    try {
      const executor = new ChatOrgTaskExecutor({
        spawn: actualSpawn as never,
        resolveAdapter: id => ({ id, buildCommand: (text, cwd) => ['doubao', '-p', text, '-C', cwd] }),
        runsRoot,
        defaultRuntime: 'doubao',
        employeeProfile: async id => ({ staffId: id, runtimeId: 'doubao', systemPrompt: '你是测试员工。' }),
        env: () => ({ ZEUS_BOARD_URL: 'http://127.0.0.1:8787' }),
        now: () => new Date(AT),
      });
      const { ctx, progress, actions } = makeContext(
        task({ id: 'task-chat-run', employeeId: 'emp-1', payload: chatPayload as unknown as Json }),
        ['技能说明：按验收清单工作。'],
      );
      const result = await executor.run(ctx);
      expect(result.outcome).toBe('complete');
      expect(result.result).toMatchObject({ arm: 'chat', system: 'chat', runtime: 'doubao', requestedRuntime: 'doubao', exitCode: 0 });
      expect((result.result as { output: string }).output).toBe('任务已完成：验收通过');
      expect(progress.map(p => p.stage)).toEqual(['chat:start', 'chat:done']);
      expect(actions).toEqual(['chat:run:task-chat-run']);
      expect(actualSpawn).toHaveBeenCalledTimes(1);
      expect(spawn).not.toHaveBeenCalled();
      expect(seen.argv?.slice(0, 2)).toEqual(['doubao', '-p']);
      const prompt = seen.argv?.[2] ?? '';
      expect(prompt).toContain('[身份]\n你是测试员工。\n\n技能说明：按验收清单工作。');
      expect(prompt).toContain('[任务执行]');
      expect(prompt).toContain('目标：输出验收报告');
      expect(prompt).not.toContain('session_id');
      expect(seen.opts?.cwd).toContain(join(runsRoot, 'org-task-task-chat-run'));
      expect(existsSync(seen.opts?.cwd ?? '')).toBe(true);
      expect(seen.opts?.env?.ZEUS_BOARD_URL).toBe('http://127.0.0.1:8787');
      expect(seen.opts?.env?.ZEUS_INTERNAL_TOKEN).toBeUndefined();
      expect(seen.opts?.timeoutMs).toBe(60_000);
    } finally {
      if (previous === undefined) delete process.env.ZEUS_INTERNAL_TOKEN;
      else process.env.ZEUS_INTERNAL_TOKEN = previous;
    }
  });

  it('falls back to the configured fallback runtime when the primary is rate limited', async () => {
    const spawn = vi.fn()
      .mockResolvedValueOnce(ok('429 您的使用量已超出频率限制，将在 2026-12-30 14:07:01 UTC+8 重置'))
      .mockResolvedValueOnce(ok('备用运行时完成'));
    const executor = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: id => ({ id, buildCommand: text => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-org-')),
      defaultRuntime: 'doubao',
      fallbackRuntime: 'codebuddy',
      employeeProfile: async id => ({ staffId: id, runtimeId: 'doubao' }),
    });
    const { ctx } = makeContext(task({ id: 'task-chat-fallback', employeeId: 'emp-1', payload: chatPayload as unknown as Json }));
    const result = await executor.run(ctx);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(result.result).toMatchObject({ runtime: 'codebuddy', requestedRuntime: 'doubao' });
  });

  it('fails closed on employee runtime mismatch and missing employee', async () => {
    const base = {
      spawn: vi.fn(async () => ok('unused')) as never,
      resolveAdapter: (id: string) => ({ id, buildCommand: (text: string) => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-org-')),
      defaultRuntime: 'doubao',
    };
    const mismatch = new ChatOrgTaskExecutor({
      ...base,
      employeeProfile: async id => ({ staffId: id, runtimeId: 'codebuddy' }),
    });
    const input = task({
      id: 'task-chat-mismatch',
      employeeId: 'emp-1',
      payload: { ...chatPayload, runtimeId: 'doubao' } as unknown as Json,
    });
    await expect(mismatch.run(makeContext(input).ctx)).rejects.toMatchObject({ kind: 'business' });

    const missing = new ChatOrgTaskExecutor({
      ...base,
      employeeProfile: async () => null,
    });
    await expect(missing.run(makeContext(task({ id: 'task-chat-missing', employeeId: 'emp-1', payload: chatPayload as unknown as Json })).ctx))
      .rejects.toMatchObject({ kind: 'business' });
  });
});


describe('ChatOrgTaskExecutor workspace binding', () => {
  function initRepoWithWorktree(): { repo: string; worktree: string } {
    const root = mkdtempSync(join(tmpdir(), 'zeus-chat-ws-exec-'));
    const repo = join(root, 'repo');
    const worktree = join(root, 'wt');
    mkdirSync(repo, { recursive: true });
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, stdio: 'pipe' });
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'README.md'), 'base\n');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-qm', 'init');
    git(repo, 'worktree', 'add', '--detach', worktree, 'HEAD');
    return { repo, worktree };
  }

  it('runs the runtime inside the task worktree, instructs commit discipline, and returns real git change summary', async () => {
    const { repo, worktree } = initRepoWithWorktree();
    const runsRoot = join(repo, '..', 'scratch-root');
    let seenCwd = '';
    let seenPrompt = '';
    const spawn = vi.fn(async (command: string[], opts: { cwd: string }) => {
      seenCwd = opts.cwd;
      seenPrompt = command.join(' ');
      writeFileSync(join(opts.cwd, 'README.md'), 'base\nchat workspace edit\n');
      execFileSync('git', ['-c', 'user.email=bot@t', '-c', 'user.name=bot', 'add', 'README.md'], { cwd: opts.cwd });
      execFileSync('git', ['-c', 'user.email=bot@t', '-c', 'user.name=bot', 'commit', '-qm', 'docs: update readme'], { cwd: opts.cwd });
      writeFileSync(join(opts.cwd, 'notes.txt'), 'untracked note\n');
      return ok('已在 worktree 修改 README 并提交');
    });
    const executor = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: (id: string) => ({ id, buildCommand: (text: string) => [id, '-p', text] }),
      runsRoot,
      defaultRuntime: 'doubao',
    });
    const ctx = makeContext(task({
      workspaceBaseRepo: repo,
      workspacePath: worktree,
      payload: chatPayload as unknown as Json,
    })).ctx;
    const completion = await executor.run(ctx);
    expect(seenCwd).toBe(worktree);
    expect(seenPrompt).toContain('不要执行 git push');
    expect(seenPrompt).toContain('git commit');
    expect(existsSync(join(runsRoot, `org-task-${ctx.task.id}`))).toBe(false);
    const res = completion.result as Record<string, unknown>;
    expect(res.workspace).toEqual({ path: worktree, baseRepo: repo });
    expect(res.workspaceChanges).toMatchObject({
      path: worktree, baseRepo: repo, aheadCount: 1, uncommitted: false, untracked: true,
    });
    expect((res.workspaceChanges as { files: string[] }).files).toEqual(expect.arrayContaining(['README.md', 'notes.txt']));
    expect(readFileSync(join(worktree, 'README.md'), 'utf8')).toContain('chat workspace edit');
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toBe('base\n');
    expect(collectWorkspaceChanges(worktree, repo).aheadCount).toBe(1);
    const summary = collectWorkspaceChanges(worktree, repo);
    expect(summary.diffPatch).toContain('+chat workspace edit');
    expect(summary.diffPatch).toContain('@@ -1 +1,2 @@');
  });

  it('fails closed when a workspace-bound task lacks its worktree path instead of using scratch', async () => {
    const { repo } = initRepoWithWorktree();
    const spawn = vi.fn(async () => ok('should not run'));
    const executor = new ChatOrgTaskExecutor({
      spawn: spawn as never,
      resolveAdapter: (id: string) => ({ id, buildCommand: (text: string) => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-org-')),
      defaultRuntime: 'doubao',
    });
    await expect(executor.run(makeContext(task({
      workspaceBaseRepo: repo,
      payload: chatPayload as unknown as Json,
    })).ctx)).rejects.toMatchObject({ kind: 'business' });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('createChatTurnExecutor honors cwdOverride and rejects missing override directories', async () => {
    const seen: string[] = [];
    const runner = createChatTurnExecutor({
      spawn: async (_cmd, opts) => { seen.push(opts.cwd); return ok('done'); },
      resolveAdapter: (id: string) => ({ id, buildCommand: (text: string) => [id, '-p', text] }),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-turn-cwd-')),
      defaultRuntime: 'doubao',
    });
    const conv = { id: 'cv-cwd', employeeId: 'emp-1', runtimeId: 'doubao', title: 't', createdAt: AT, updatedAt: AT };
    await expect(runner.run({
      conversation: conv, skills: [], history: [], userText: 'hi', cwdOverride: '/nonexistent/ws-dir-xyz',
    })).rejects.toThrow(/does not exist/);
    expect(seen).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), 'zeus-turn-real-'));
    await runner.run({ conversation: conv, skills: [], history: [], userText: 'hi', cwdOverride: dir });
    expect(seen).toEqual([dir]);
  });
});

describe('CHAT-RETRY-FEEDBACK-01 rerun context prompt block', () => {
  it('includes prior failure, output summary, and operator feedback only on reruns, with truncation caps', () => {
    const firstPrompt = buildChatOrgTaskPrompt({ ...parseChatOrgTaskPayload(chatPayload), taskTitle: 't' });
    expect(firstPrompt).not.toContain('[上一轮执行与复核反馈');
    const longErr = 'E'.repeat(2600);
    const parsed = parseChatOrgTaskPayload({
      ...chatPayload,
      rerunContext: { priorStatus: 'failed', priorError: longErr, priorOutput: 'partial draft output', feedback: '先补依赖再跑脚本' },
    });
    expect(parsed.rerunContext?.priorError).toHaveLength(2000);
    const prompt = buildChatOrgTaskPrompt({ ...parsed, taskTitle: '重跑任务' });
    expect(prompt).toContain('[上一轮执行与复核反馈（本轮为驳回/失败后的重跑）]');
    expect(prompt).toContain('上一轮结束状态：failed');
    expect(prompt).toContain('partial draft output');
    expect(prompt).toContain('操作者 / 人审反馈：先补依赖再跑脚本');
    expect(prompt).toContain('不要不加改变地重复上一轮失败或被驳回的做法');
    expect(prompt).not.toContain('E'.repeat(2001));
  });
});
