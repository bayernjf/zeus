/**
 * Chat-origin Org Task executor.
 *
 * Task-group Execution upgrades are created as ordinary org tasks with a
 * `source: "chat_task_group"` payload (goal / constraints / acceptance). They
 * do not carry an Apollo worktree, a template step, or an external workflow,
 * so the existing arms all reject them. This arm runs the task with the
 * assigned employee's own runtime in a private scratch directory, reusing the
 * same one-shot runtime spawn path as chat turns (restricted child env,
 * rate-limit fallback, banner stripping, output bounds).
 */
import {
  createChatTurnExecutor,
  DEFAULT_CHAT_TURN_TIMEOUT_MS,
  type ChatTurnResult,
  type ChatTurnRuntimeAdapter,
  type ChatTurnSpawn,
} from '../chat-turn-exec.js';
import type { Json } from '../types.js';
import { ExecutorError } from './errors.js';
import type { ExecutorCompletion, ExecutorContext, OrgTaskExecutorV2 } from './contract.js';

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
}

export interface ChatOrgTaskEmployeeProfile {
  staffId: string;
  runtimeId?: string;
  systemPrompt?: string;
}

export type ChatOrgTaskEmployeeLookup = (
  employeeId: string,
) => Promise<ChatOrgTaskEmployeeProfile | null>;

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
}

function requirePayloadText(value: Record<string, unknown>, field: string): string {
  const raw = value[field];
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw ExecutorError.business(`chat task payload.${field} must be a non-empty string`);
  }
  return raw.trim();
}

export function parseChatOrgTaskPayload(raw: unknown): ChatOrgTaskPayload {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (value.source !== 'chat_task_group' && value.system !== 'chat') {
    throw ExecutorError.business('chat executor requires payload.source === "chat_task_group"');
  }
  const sourceMessageIds = Array.isArray(value.sourceMessageIds)
    ? value.sourceMessageIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
    : undefined;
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
  };
}

export interface ChatOrgTaskPromptInput extends ChatOrgTaskPayload {
  taskTitle: string;
}

export function buildChatOrgTaskPrompt(input: ChatOrgTaskPromptInput): string {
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
    const userText = buildChatOrgTaskPrompt({
      ...payload,
      taskTitle: ctx.task.title,
    });
    const timeoutMs = this.options.timeoutMs ?? DEFAULT_CHAT_TURN_TIMEOUT_MS;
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
      },
    };
  }
}
