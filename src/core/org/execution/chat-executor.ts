/**
 * Chat-origin Org Task executor.
 *
 * Task-group Execution upgrades are created as ordinary org tasks with a
 * `source: "chat_task_group"` payload (goal / constraints / acceptance). Tasks
 * with a `workspace` binding run in the task worktree already acquired by
 * OrgService at claim time (`ctx.task.workspacePath`) and settle into `review`
 * for human merge; tasks without a binding keep running in a private scratch
 * directory and settle directly to `done`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  createChatTurnExecutor,
  type ChatTurnResult,
  type ChatTurnRuntimeAdapter,
  type ChatTurnSpawn,
} from '../chat-turn-exec.js';
import type { Json } from '../types.js';
import { ExecutorError } from './errors.js';
import type { ExecutorCompletion, ExecutorContext, OrgTaskExecutorV2 } from './contract.js';

export interface ChatRerunContext {
  priorStatus?: string;
  priorError?: string;
  priorOutput?: string;
  feedback?: string;
}

export interface ChatOrgTaskPayload {
  source: 'chat_task_group';
  goal: string;
  constraints: string;
  acceptance: string;
  title?: string;
  conversationTitle?: string;
  conversationId?: string;
  upgradeId?: string;
  rationale?: string;
  sourceMessageIds?: string[];
  runtimeId?: string;
  rerunContext?: ChatRerunContext;
}

export interface ChatOrgTaskEmployeeProfile {
  staffId: string;
  runtimeId?: string;
  systemPrompt?: string;
}

export type ChatOrgTaskEmployeeLookup = (
  employeeId: string,
) => Promise<ChatOrgTaskEmployeeProfile | null>;

/** Real git change summary of a task worktree, linked back to the task group on settle. */
export type WorkspaceChangeSummary = {
  path: string;
  baseRepo: string;
  baseCommit: string;
  headCommit: string;
  aheadCount: number;
  uncommitted: boolean;
  untracked: boolean;
  files: string[];
  diffStat: string;
  diffPatch: string;
  error?: string | undefined;
};

export type WorkspaceBinding = {
  path: string;
  baseRepo: string;
};

const MAX_DIFF_PATCH_CHARS = 48_000;

function gitOut(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Summarize what a worktree run actually changed relative to its base repo:
 * commits ahead of the base HEAD, tracked diff (committed + uncommitted vs
 * merge-base), untracked files and uncommitted dirty flags (the two conditions
 * that block `GitWorktreeManager.merge`). Read-only; never mutates git state.
 */
export function collectWorkspaceChanges(workspacePath: string, baseRepo: string): WorkspaceChangeSummary {
  try {
    const headCommit = gitOut(workspacePath, ['rev-parse', 'HEAD']).trim();
    let baseCommit = headCommit;
    try {
      baseCommit = gitOut(baseRepo, ['rev-parse', 'HEAD']).trim() || headCommit;
      baseCommit = gitOut(workspacePath, ['merge-base', 'HEAD', baseCommit]).trim() || baseCommit;
    } catch { /* base repo unreadable: compare against worktree HEAD */ }
    const aheadCount = Number(gitOut(workspacePath, ['rev-list', '--count', `${baseCommit}..HEAD`]).trim() || '0') || 0;
    const uncommitted = gitOut(workspacePath, ['status', '--porcelain', '--untracked-files=no']).trim().length > 0;
    const untrackedList = gitOut(workspacePath, ['ls-files', '--others', '--exclude-standard'])
      .split('\n').map(line => line.trim()).filter(Boolean);
    const trackedFiles = gitOut(workspacePath, ['diff', '--name-only', baseCommit])
      .split('\n').map(line => line.trim()).filter(Boolean);
    const files = Array.from(new Set([...trackedFiles, ...untrackedList])).slice(0, 200);
    const diffStat = gitOut(workspacePath, ['diff', '--stat', baseCommit]).trim().slice(0, 4000);
    // Persist a bounded unified diff snapshot so reviewers can inspect the actual
    // code changes in the UI (and keep it after the worktree is released on merge).
    let diffPatch = '';
    try {
      const rawPatch = gitOut(workspacePath, ['diff', '--no-color', '--unified=3', baseCommit]);
      diffPatch = rawPatch.length > MAX_DIFF_PATCH_CHARS
        ? `${rawPatch.slice(0, MAX_DIFF_PATCH_CHARS)}\n... [diff truncated at ${MAX_DIFF_PATCH_CHARS} chars]`
        : rawPatch;
    } catch { /* keep the summary even when a very large patch exceeds git buffer */ }
    return {
      path: workspacePath,
      baseRepo,
      baseCommit,
      headCommit,
      aheadCount,
      uncommitted,
      untracked: untrackedList.length > 0,
      files,
      diffStat,
      diffPatch,
    };
  } catch (error) {
    return {
      path: workspacePath,
      baseRepo,
      baseCommit: '',
      headCommit: '',
      aheadCount: 0,
      uncommitted: false,
      untracked: false,
      files: [],
      diffStat: '',
      diffPatch: '',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export interface ChatOrgTaskExecutorOptions {
  spawn: ChatTurnSpawn;
  resolveAdapter: (id: string) => ChatTurnRuntimeAdapter | undefined;
  runsRoot: string;
  defaultRuntime: string;
  fallbackRuntime?: string | undefined;
  employeeProfile?: ChatOrgTaskEmployeeLookup | undefined;
  env?: (() => Record<string, string>) | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
  /** Test seam for worktree change summarization; defaults to real read-only git commands. */
  inspectWorkspace?: ((workspacePath: string, baseRepo: string) => WorkspaceChangeSummary) | undefined;
}

function requirePayloadText(value: Record<string, unknown>, field: string): string {
  const raw = value[field];
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw ExecutorError.business(`chat task payload.${field} must be a non-empty string`);
  }
  return raw.trim();
}

function cleanRerunContext(raw: unknown): ChatRerunContext | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const clip = (v: unknown, max: number): string | undefined =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
  const priorStatus = clip(obj.priorStatus, 40);
  const priorError = clip(obj.priorError, 2000);
  const priorOutput = clip(obj.priorOutput, 1500);
  const feedback = clip(obj.feedback, 2000);
  if (!priorStatus && !priorError && !priorOutput && !feedback) return undefined;
  return {
    ...(priorStatus ? { priorStatus } : {}),
    ...(priorError ? { priorError } : {}),
    ...(priorOutput ? { priorOutput } : {}),
    ...(feedback ? { feedback } : {}),
  };
}

export function parseChatOrgTaskPayload(raw: unknown): ChatOrgTaskPayload {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (value.source !== 'chat_task_group' && value.system !== 'chat') {
    throw ExecutorError.business('chat executor requires payload.source === "chat_task_group"');
  }
  const sourceMessageIds = Array.isArray(value.sourceMessageIds)
    ? value.sourceMessageIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
    : undefined;
  const rerunContext = cleanRerunContext(value.rerunContext);
  return {
    source: 'chat_task_group',
    goal: requirePayloadText(value, 'goal'),
    constraints: requirePayloadText(value, 'constraints'),
    acceptance: requirePayloadText(value, 'acceptance'),
    ...(typeof value.title === 'string' && value.title.trim() ? { title: value.title.trim() } : {}),
    ...(typeof value.conversationTitle === 'string' && value.conversationTitle.trim()
      ? { conversationTitle: value.conversationTitle.trim() }
      : {}),
    ...(typeof value.conversationId === 'string' && value.conversationId.trim()
      ? { conversationId: value.conversationId.trim() }
      : {}),
    ...(typeof value.upgradeId === 'string' && value.upgradeId.trim()
      ? { upgradeId: value.upgradeId.trim() }
      : {}),
    ...(typeof value.rationale === 'string' && value.rationale.trim() ? { rationale: value.rationale.trim() } : {}),
    ...(sourceMessageIds && sourceMessageIds.length ? { sourceMessageIds } : {}),
    ...(typeof value.runtimeId === 'string' && value.runtimeId.trim() ? { runtimeId: value.runtimeId.trim() } : {}),
    ...(rerunContext ? { rerunContext } : {}),
  };
}

export interface ChatOrgTaskPromptInput extends ChatOrgTaskPayload {
  taskTitle: string;
}

export function buildChatOrgTaskPrompt(input: ChatOrgTaskPromptInput, workspace?: WorkspaceBinding): string {
  const lines = [
    '[任务执行]',
    `标题：${input.title || input.taskTitle}`,
    ...(input.conversationTitle ? [`来源任务群：${input.conversationTitle}`] : []),
    `目标：${input.goal}`,
    `约束：${input.constraints}`,
    `验收标准：${input.acceptance}`,
    ...(input.rationale ? [`升级理由：${input.rationale}`] : []),
    ...(input.sourceMessageIds?.length ? [`来源消息：${input.sourceMessageIds.join(', ')}`] : []),
    '请直接执行该任务，完成后给出结果、验证依据与遗留风险。',
  ];
  const rerun = input.rerunContext;
  if (rerun && (rerun.priorStatus || rerun.priorError || rerun.priorOutput || rerun.feedback)) {
    lines.push(
      '',
      '[上一轮执行与复核反馈（本轮为驳回/失败后的重跑）]',
      ...(rerun.priorStatus ? [`- 上一轮结束状态：${rerun.priorStatus === 'review' ? 'review（未通过人审）' : rerun.priorStatus}`] : []),
      ...(rerun.priorError ? [`- 上一轮失败原因：${rerun.priorError}`] : []),
      ...(rerun.priorOutput ? [`- 上一轮结果摘要：${rerun.priorOutput}`] : []),
      ...(rerun.feedback ? [`- 操作者 / 人审反馈：${rerun.feedback}`] : []),
      '- 请针对上述失败原因和反馈调整本轮做法（例如超时则缩小范围或先补齐环境；人审指出的问题优先修正），不要不加改变地重复上一轮失败或被驳回的做法。',
    );
  }
  if (workspace) {
    lines.push(
      '',
      '[工作区要求]',
      `当前工作目录是基线仓库 ${workspace.baseRepo} 的隔离 git worktree：${workspace.path}。`,
      '- 所有文件读取与修改只在该 worktree 目录内进行，不要改动基线仓库或其他目录中的文件。',
      '- 不要执行 git push，不要切换或新建分支，不要 merge/rebase 外部基线分支。',
      '- 完成修改并做必要自检后，用 `git add <相关文件>` 和 `git commit -m "<清晰的英文提交信息>"` 提交你的改动；不要把临时文件或构建产物混入提交。',
      '- 若确实无法提交，必须在最终回复中明确说明未提交原因与修改过的文件路径。',
    );
  }
  return lines.join('\n');
}

export class ChatOrgTaskExecutor implements OrgTaskExecutorV2 {
  constructor(private readonly options: ChatOrgTaskExecutorOptions) {}

  async run(ctx: ExecutorContext): Promise<ExecutorCompletion> {
    const payload = parseChatOrgTaskPayload(ctx.task.payload);
    const employee = ctx.task.employeeId && this.options.employeeProfile
      ? await this.options.employeeProfile(ctx.task.employeeId)
      : null;
    if (ctx.task.employeeId && this.options.employeeProfile && !employee) {
      throw ExecutorError.business(`chat executor: employee "${ctx.task.employeeId}" not found`);
    }
    const employeeRuntime = employee?.runtimeId?.trim() ?? '';
    if (employeeRuntime && payload.runtimeId && employeeRuntime !== payload.runtimeId) {
      throw ExecutorError.business(
        `chat executor: employee ${employee!.staffId} runs on "${employeeRuntime}" but the task names "${payload.runtimeId}"`,
      );
    }
    const runtimeId = employeeRuntime || payload.runtimeId || this.options.defaultRuntime;
    const skillText = (ctx.target.skillInstructions ?? [])
      .map(instructions => instructions.trim())
      .filter(Boolean)
      .join('\n\n');
    const systemPrompt = [employee?.systemPrompt?.trim(), skillText].filter(Boolean).join('\n\n');
    const workspaceBaseRepo = ctx.task.workspaceBaseRepo?.trim() || undefined;
    const workspacePath = ctx.task.workspacePath?.trim() || undefined;
    // Fail closed: a workspace-bound task must never silently fall back to a scratch dir.
    if ((workspaceBaseRepo && !workspacePath) || (workspacePath && !existsSync(workspacePath))) {
      throw ExecutorError.business(
        `chat executor: task workspace is not available (repo=${workspaceBaseRepo ?? 'unset'}, path=${workspacePath ?? 'unset'})`,
        { detail: { taskId: ctx.task.id, workspaceBaseRepo, workspacePath } },
      );
    }
    const workspace = workspacePath && workspaceBaseRepo
      ? { path: workspacePath, baseRepo: workspaceBaseRepo }
      : undefined;
    const userText = buildChatOrgTaskPrompt({
      ...payload,
      taskTitle: ctx.task.title,
    }, workspace);
    const timeoutMs = Math.max(1, Math.min(this.options.timeoutMs ?? ctx.remainingMs, ctx.remainingMs));
    const now = this.options.now ?? (() => new Date());
    const runner = createChatTurnExecutor({
      spawn: this.options.spawn,
      resolveAdapter: this.options.resolveAdapter,
      runsRoot: this.options.runsRoot,
      defaultRuntime: this.options.defaultRuntime,
      fallbackRuntime: this.options.fallbackRuntime ?? '',
      timeoutMs,
      now,
      ...(this.options.env ? { env: this.options.env } : {}),
    });
    const conversation = {
      id: `org-task-${ctx.task.id}`,
      employeeId: ctx.task.employeeId ?? '',
      runtimeId,
      title: ctx.task.title,
      createdAt: ctx.task.createdAt,
      updatedAt: ctx.task.updatedAt,
    };
    ctx.reportProgress({
      stage: 'chat:start',
      data: { arm: 'chat', runtimeId, taskId: ctx.task.id },
    });
    let result: ChatTurnResult;
    try {
      result = (await ctx.action<Json>(`chat:run:${ctx.task.id}`, async () => (await runner.run({
        conversation,
        ...(systemPrompt ? { systemPrompt } : {}),
        skills: [],
        history: [],
        userText,
        runtimeId,
        signal: ctx.signal,
        ...(workspace ? { cwdOverride: workspace.path } : {}),
      })) as unknown as Json)) as unknown as ChatTurnResult;
    } catch (error) {
      if (error instanceof ExecutorError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw ExecutorError.business(`chat runtime "${runtimeId}" failed: ${message}`, {
        detail: { taskId: ctx.task.id, runtimeId },
      });
    }
    ctx.reportProgress({
      stage: 'chat:done',
      percent: 100,
      data: {
        arm: 'chat',
        runtimeId: result.runtime,
        requestedRuntime: result.requestedRuntime,
        durationMs: result.durationMs,
      },
    });
    let workspaceChanges: WorkspaceChangeSummary | undefined;
    if (workspace) {
      try {
        const inspect = this.options.inspectWorkspace ?? collectWorkspaceChanges;
        workspaceChanges = inspect(workspace.path, workspace.baseRepo);
      } catch (error) {
        workspaceChanges = {
          path: workspace.path,
          baseRepo: workspace.baseRepo,
          baseCommit: '',
          headCommit: '',
          aheadCount: 0,
          uncommitted: false,
          untracked: false,
          files: [],
          diffStat: '',
          diffPatch: '',
          error: error instanceof Error ? error.message : String(error),
        };
      }
      ctx.reportProgress({
        stage: 'chat:workspace',
        data: {
          arm: 'chat',
          taskId: ctx.task.id,
          path: workspace.path,
          aheadCount: workspaceChanges.aheadCount,
          fileCount: workspaceChanges.files.length,
          uncommitted: workspaceChanges.uncommitted,
        },
      });
    }
    return {
      outcome: 'complete',
      result: {
        arm: 'chat',
        system: 'chat',
        runtime: result.runtime,
        requestedRuntime: result.requestedRuntime,
        durationMs: result.durationMs,
        exitCode: result.exitCode,
        output: result.output,
        ...(workspace && workspaceChanges ? { workspace, workspaceChanges } : {}),
      } as unknown as Json,
    };
  }
}
