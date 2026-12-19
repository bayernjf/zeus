/**
 * Apollo execution module — OrgTaskExecutorV2.
 *
 * The RuntimeRegistry (invoker) produces argv; this executor performs the
 * effect through the framework surface only:
 *   - ctx.requestDecision(...)          → human gate when the position's scope
 *                                         does not reach the run's grade
 *   - ctx.tool(apollo:run-<runtimeId>)  → run-request projection (argv + policy);
 *                                         the runner enforces tool-guard and
 *                                         grade-guard on this call
 *   - ctx.action(...)                   → spawn and evidence write, both
 *                                         idempotent across replay
 *
 * Durable run evidence and the budget pre-check go through host-injected ports
 * (ApolloRunStore / ApolloBudgetResolver); neither the executor nor the invoker
 * touches the database. No direct spawn/execFile in this file either — that is
 * what keeps zeus's tool-guard / grade-guard as the single authorization path.
 */
import { ExecutorError } from '../../core/org/execution/errors.js';
import type { EffectResult, ExecutorCompletion, ExecutorContext, OrgTaskExecutorV2 } from '../../core/org/execution/contract.js';
import { GRADE_RAISE_ARG, gradeAtLeast } from '../../core/org/sop/catalog.js';
import { APOLLO_PLAN_TOOL, apolloRunTool, runtimeIdFromTool, type ApolloPlan } from './invoker.js';
import { requiredGradeForRun } from './authority.js';
import { runtimeRegistry } from './agent-runtime/runtime-registry.js';
import { describeRateLimit, detectRateLimit } from './agent-runtime/rate-limit.js';
import {
  resolveExecutionPreset,
  type AgentProfileLookup,
  type ExecutionPreset,
} from './agent-runtime/execution-preset.js';
import type { CostBudget } from './agent-runtime/roles.js';
import {
  evaluateBudget,
  type ApolloBudgetStatus,
  type ApolloRunEventType,
  type ApolloGitEvidence,
  type ApolloRunRecord,
  type ApolloRunStore,
  type ApolloRunUsage,
} from './store/run-evidence.js';
import type { TaskRunState } from './workflow/index.js';
import type { AppendKernelAuditInput, KernelAuditEvent } from './control-plane/audit-store.js';
import { captureGitEvidence, readGitHead } from './control-plane/worktree-git.js';

export type ApolloTaskPayload = {
  system: 'apollo';
  runtimeId: string;
  instruction: string;
  /** Present when the task was created from an apollo Role/Team. */
  roleId?: string | undefined;
  teamId?: string | undefined;
  baseRepo?: string | undefined;
  baseRef?: string | undefined;
  baseCommit?: string | undefined;
  /** Set when this run is one step of a task pipeline. */
  pipelineStepId?: string | undefined;
};

function parsePayload(raw: unknown): ApolloTaskPayload {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (value.system !== 'apollo') {
    throw ExecutorError.business('apollo executor requires payload.system === "apollo"');
  }
  // The workspace is never taken from the payload: it must come from the
  // worktree OrgService acquired through GitWorktreeManager (allow-listed base
  // repos, contained target path). Reject the field outright so a caller that
  // still passes one fails loudly instead of being silently ignored.
  if ('workspacePath' in value) {
    throw ExecutorError.business(
      'apollo payload must not carry workspacePath; the run uses the task worktree acquired by GitWorktreeManager',
    );
  }
  const runtimeId = value.runtimeId;
  const instruction = value.instruction;
  if (typeof runtimeId !== 'string' || !runtimeId) {
    throw ExecutorError.business('apollo payload.runtimeId must be a non-empty string');
  }
  if (typeof instruction !== 'string' || !instruction) {
    throw ExecutorError.business('apollo payload.instruction must be a non-empty string');
  }
  return {
    system: 'apollo',
    runtimeId,
    instruction,
    ...(typeof value.roleId === 'string' ? { roleId: value.roleId } : {}),
    ...(typeof value.teamId === 'string' ? { teamId: value.teamId } : {}),
    ...(typeof value.baseRepo === 'string' ? { baseRepo: value.baseRepo } : {}),
    ...(typeof value.baseRef === 'string' ? { baseRef: value.baseRef } : {}),
    ...(typeof value.baseCommit === 'string' ? { baseCommit: value.baseCommit } : {}),
    ...(typeof value.pipelineStepId === 'string' && value.pipelineStepId
      ? { pipelineStepId: value.pipelineStepId }
      : {}),
  };
}

/** Result projection returned by a spawn adapter injected from the host. */
export type ApolloSpawnResult = {
  exitCode: number | null;
  signal?: string | null;
  timedOut: boolean;
  output: string;
  startedAt: string;
  completedAt: string;
  /** Runtime version probed from the executed command, when available. */
  runtimeVersion?: string | null;
  /** Usage reported by the runtime; absent means "not reported", never zero. */
  usage?: ApolloRunUsage;
  /** True when the run was cancelled rather than timing out. */
  cancelled?: boolean;
};

export type ApolloSpawn = (
  command: string[],
  opts: {
    cwd: string;
    signal: AbortSignal;
    timeoutMs: number;
    env?: Record<string, string>;
    /** 'replace' hands the child exactly `env`; default 'merge' layers `env` over the host environment. */
    envMode?: 'merge' | 'replace';
  },
) => Promise<ApolloSpawnResult>;

/** Budget limits for one task; null means no budget is configured. */
export type ApolloBudgetResolver = (input: { orgTaskId: string; roleId: string | null }) => CostBudget | null;

/**
 * The slice of a phase-2 employee profile the executor honours: which runtime
 * the task must run on, and the system-prompt prefix. Structural on purpose —
 * the executor never imports the roster store.
 */
export interface EmployeeExecutionProfile {
  staffId: string;
  runtimeId?: string;
  systemPrompt?: string;
}

export type EmployeeProfileLookup = (employeeId: string) => Promise<EmployeeExecutionProfile | null>;

export interface ApolloExecutorOptions {
  /** Durable run evidence. Absent means evidence is returned but not persisted. */
  runs?: ApolloRunStore;
  /** Budget limits. Absent means no budget is configured and nothing is refused. */
  budget?: ApolloBudgetResolver;
  /** Kernel audit sink. Absent means budget blocks are reported only by throw. */
  audit?: { append(input: AppendKernelAuditInput): KernelAuditEvent };
  /**
   * Agent Profiles. A run may name a Profile instead of an Adapter; the preset
   * then supplies the base Adapter, a prompt prefix and extra environment.
   * Absent means Profiles do not resolve and only bare Adapter ids run.
   */
  profiles?: AgentProfileLookup;
  /**
   * Phase-2 roster employees. When the task names an `employeeId`, the 1:1
   * profile supplies the prompt prefix and pins the runtime the payload must
   * name. Absent means employee tasks run without a prefix.
   */
  employeeProfile?: EmployeeProfileLookup;
}

/** apollo's persistence caps, kept so evidence cannot grow without bound. */
export const APOLLO_RUN_OUTPUT_LIMIT = 64_000;
export const APOLLO_RUN_COMMAND_LIMIT = 4_000;

function boundText(value: string, limit: number): { text: string; truncated: boolean } {
  return value.length <= limit ? { text: value, truncated: false } : { text: value.slice(0, limit), truncated: true };
}

function durationMs(startedAt: string, completedAt: string): number {
  const start = Date.parse(startedAt);
  const end = Date.parse(completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return end - start;
}

export class ApolloOrgTaskExecutor implements OrgTaskExecutorV2 {
  constructor(
    private readonly spawn: ApolloSpawn,
    private readonly options: ApolloExecutorOptions = {},
  ) {}

  async run(ctx: ExecutorContext): Promise<ExecutorCompletion> {
    const payload = parsePayload(ctx.task.payload);

    // The only accepted workspace is the one OrgService acquired for this task
    // through GitWorktreeManager. Without it the run would execute in an
    // arbitrary directory, so it fails closed instead of running in place.
    const workspacePath = ctx.task.workspacePath;
    if (typeof workspacePath !== 'string' || workspacePath.length === 0) {
      throw ExecutorError.business(
        'apollo run requires an isolated task worktree (task.workspacePath); create the task with workspace.baseRepo',
      );
    }

    // Phase 2: an employee task pins the runtime through its 1:1 profile. The
    // payload is written by the org dispatcher, so a mismatch means the task or
    // the roster changed underneath the run — fail closed instead of spawning
    // an adapter nobody assigned.
    const employee = ctx.task.employeeId && this.options.employeeProfile
      ? await this.options.employeeProfile(ctx.task.employeeId)
      : null;
    const employeeRuntime = employee?.runtimeId?.trim();
    if (employeeRuntime && employeeRuntime !== payload.runtimeId) {
      throw ExecutorError.business(
        `apollo executor: employee ${employee!.staffId} runs on "${employeeRuntime}" but the task names "${payload.runtimeId}"`,
      );
    }

    // A run may name a Profile. Resolve before anything reads the registry, so
    // the grade, the plan and the spawn all key off the Adapter that will run.
    let preset: ExecutionPreset;
    try {
      preset = await resolveExecutionPreset(payload.runtimeId, this.options.profiles);
    } catch (error) {
      throw ExecutorError.business(
        `apollo executor: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const adapter = runtimeRegistry.get(preset.agentId);
    if (!adapter) {
      throw ExecutorError.business(`apollo executor: unknown runtime "${preset.agentId}"`);
    }
    // The prefix lives on the instruction, not in the adapter: every runtime
    // already accepts a prompt, and none of them should learn about Profiles or
    // employees. An employee's profile prompt is applied first, then the
    // resolved SKILL.md Instructions of its declared skills (phase-3 §3), then
    // the Profile preset.
    const prefix = [
      employee?.systemPrompt?.trim(),
      ...(ctx.target.skillInstructions ?? []).map(instructions => instructions.trim()),
      preset.promptPrefix,
    ]
      .filter((value): value is string => Boolean(value))
      .join('\n\n');
    const instruction = prefix ? `${prefix}\n\n${payload.instruction}` : payload.instruction;

    // Budget pre-check, ported from apollo's assertBudget: work that would run
    // past an already-exceeded budget is refused before anything is planned or
    // spawned. Only reported usage is compared, so a dimension the runtime never
    // reports can never block on its own. Without a store there is no cumulative
    // spend to check, and without a resolver no budget is configured.
    const budget = this.options.budget?.({ orgTaskId: ctx.task.id, roleId: payload.roleId ?? null }) ?? null;
    const priorRuns = this.options.runs ? this.options.runs.listRuns(ctx.task.id) : [];
    const priorBudget = evaluateBudget(priorRuns, budget);
    if (priorBudget.exceeded) {
      this.options.audit?.append({
        type: 'budget.blocked',
        taskId: ctx.task.id,
        teamId: payload.teamId ?? null,
        data: {
          action: 'run',
          runtimeId: payload.runtimeId,
          reasons: priorBudget.reasons,
          spend: priorBudget.spend,
          limits: priorBudget.limits,
        },
      });
      throw ExecutorError.business(
        `apollo budget exceeded for task ${ctx.task.id}: ${priorBudget.reasons.join('; ')}`,
        { detail: { spend: priorBudget.spend, limits: priorBudget.limits } as Record<string, unknown> },
      );
    }

    // The grade comes from the registry, never from the payload. When the bound
    // position's autonomous scope does not reach it, the run parks on a decision
    // checkpoint instead of proceeding; the grade raise on the run tool below is
    // the fail-closed backstop if this checkpoint were ever skipped.
    const authority = requiredGradeForRun(adapter);
    if (!gradeAtLeast(ctx.target.decisionScope ?? 'D2', authority.grade)) {
      ctx.reportProgress({
        stage: 'apollo:awaiting-decision',
        data: { runtimeId: payload.runtimeId, grade: authority.grade },
      });
      const decision = await ctx.requestDecision({
        intent: `apollo runtime ${payload.runtimeId} write run in the task worktree`,
        impact: authority.impact,
        reversibility: authority.reversibility,
        proposal: {
          system: 'apollo',
          runtimeId: payload.runtimeId,
          ...(preset.profileId ? { profileId: preset.profileId } : {}),
          agentId: preset.agentId,
          orgTaskId: ctx.task.id,
          workspacePath,
          instruction,
        },
        // Stable across replays: a resume reuses the resolved record by this key
        // instead of creating a second checkpoint.
        idempotencyKey: `${ctx.task.id}${payload.pipelineStepId ? `:${payload.pipelineStepId}` : ''}:apollo-run:${payload.runtimeId}`,
      });
      if (decision.result?.outcome === 'rejected') {
        throw ExecutorError.business(`apollo runtime ${payload.runtimeId} run was rejected by the reviewer`);
      }
    }

    ctx.reportProgress({ stage: 'apollo:plan', data: { runtimeId: payload.runtimeId } });
    // ctx.tool enforces both guards on this call: the position must grant
    // apollo:run-<runtimeId> (tool-guard) and the run's grade must be reachable
    // from the position scope or an approved decision (grade-guard). The runner
    // strips the raise hint before the invoker sees it.
    const plan = (await ctx.tool(apolloRunTool(preset.requestedId), {
      // Two ids on purpose: the tool name is what the position grants
      // (`apollo:run-<requestedId>`), while the invoker plans the base Adapter.
      runtimeId: preset.agentId,
      instruction,
      workspacePath,
      orgTaskId: ctx.task.id,
      policy: { readOnly: false },
      [GRADE_RAISE_ARG]: authority.grade,
      ...(payload.baseRepo ? { baseRepo: payload.baseRepo } : {}),
      ...(payload.baseRef ? { baseRef: payload.baseRef } : {}),
      ...(payload.baseCommit ? { baseCommit: payload.baseCommit } : {}),
    })) as unknown as ApolloPlan;

    if (!plan.command?.length) {
      throw ExecutorError.business('apollo plan produced no command');
    }
    // A Profile may pin the binary by absolute path. Only argv[0] is replaced:
    // the adapter still owns the flags, so an override cannot reshape the
    // command line beyond "which executable".
    const spawnCommand = preset.commandOverride
      ? [preset.commandOverride, ...plan.command.slice(1)]
      : plan.command;

    // Spawn happens exactly once per action key; replay returns the stored
    // result and never starts a second CLI run. Adapters that need a file on
    // disk (opencode's prompt) create it here, not during planning, so a
    // rejected run or a cached replay leaves no side effect behind.
    ctx.reportProgress({ stage: 'apollo:execute', data: { runtimeId: plan.runtime.id } });
    const baseCommit = readGitHead(plan.workspace.path);
    const stepKey = payload.pipelineStepId ? `:${payload.pipelineStepId}` : '';
    const result = await ctx.action(`apollo:run:${ctx.task.id}${stepKey}:${plan.runtime.id}`, () => {
      adapter.materialize?.(instruction, plan.workspace.path, plan.policy);
      return this.spawn(spawnCommand, {
        cwd: plan.workspace.path,
        signal: ctx.signal,
        timeoutMs: ctx.remainingMs,
        ...(preset.env ? { env: preset.env } : {}),
      });
    });

    // Evidence is written before the exit-code check so a failed run is recorded
    // too, and under its own action key so a replay never appends a second run
    // row or a second pair of events.
    const evidence = (await ctx.action(`apollo:evidence:${ctx.task.id}${stepKey}:${plan.runtime.id}`, async () => {
      const git = captureGitEvidence(plan.workspace.path, baseCommit);
      const run = this.buildRunRecord(ctx.task.id, payload.roleId ?? null, plan, result, ctx.task.reviewRequired === true, git, payload.pipelineStepId);
      const terminal: ApolloRunEventType =
        run.status === 'done'
          ? 'completed'
          : run.status === 'review'
            ? 'review'
            : run.status === 'cancelled'
              ? 'cancelled'
              : 'failed';
      this.options.runs?.recordRun(run);
      this.options.runs?.appendEvent({
        id: `${run.id}:started`,
        runId: run.id,
        seq: 1,
        type: 'started',
        data: null,
        at: run.artifacts.startedAt || run.createdAt,
      });
      this.options.runs?.appendEvent({
        id: `${run.id}:${terminal}`,
        runId: run.id,
        seq: 2,
        type: terminal,
        data: null,
        at: run.artifacts.completedAt || run.updatedAt,
      });
      return run as unknown as EffectResult;
    })) as unknown as ApolloRunRecord;

    const budgetStatus: ApolloBudgetStatus = evaluateBudget([...priorRuns, evidence], budget);

    // Exit 0 is not proof the runtime did anything: a throttled provider answers
    // with a 429 sentence and still exits 0 (codebuddy 2.191.0, b-040 on
    // 2026-12-15). Trusting the code there turns a dead run into a green review,
    // so the output is checked first.
    if (result.exitCode === 0) {
      const throttle = detectRateLimit(result.output);
      if (throttle.limited) {
        throw ExecutorError.business(describeRateLimit(throttle, plan.runtime.id), {
          detail: {
            runtimeId: plan.runtime.id,
            exitCode: result.exitCode,
            rateLimited: true,
            resetAt: throttle.resetAt ?? null,
            output: result.output.slice(0, 2000),
            runId: evidence.id,
          },
        });
      }
    }

    if (result.exitCode !== 0) {
      throw ExecutorError.business(
        `apollo runtime ${plan.runtime.id} exited with code ${String(result.exitCode)}`,
        {
          detail: {
            runtimeId: plan.runtime.id,
            exitCode: result.exitCode,
            output: result.output.slice(0, 2000),
            runId: evidence.id,
          },
        },
      );
    }

    return {
      outcome: 'complete',
      result: {
        runtimeId: plan.runtime.id,
        exitCode: result.exitCode,
        output: result.output,
        startedAt: result.startedAt,
        completedAt: result.completedAt,
        runId: evidence.id,
        usage: evidence.usage,
        budget: budgetStatus,
      } as unknown as EffectResult,
    };
  }

  /** Bounded run evidence for one execution; the store persists it verbatim. */
  private buildRunRecord(
    orgTaskId: string,
    roleId: string | null,
    plan: ApolloPlan,
    result: ApolloSpawnResult,
    reviewRequired: boolean,
    git: ApolloGitEvidence,
    pipelineStepId?: string,
  ): ApolloRunRecord {
    const now = new Date().toISOString();
    const output = boundText(result.output, APOLLO_RUN_OUTPUT_LIMIT);
    const command = boundText(plan.command.join(' '), APOLLO_RUN_COMMAND_LIMIT);
    const status: TaskRunState =
      result.cancelled === true
        ? 'cancelled'
        : result.exitCode === 0
          ? reviewRequired
            ? 'review'
            : 'done'
          : 'failed';
    return {
      id: `${orgTaskId}${pipelineStepId ? `:${pipelineStepId}` : ''}:${plan.runtime.id}`,
      orgTaskId,
      runtimeId: plan.runtime.id,
      roleId,
      status,
      command: command.text,
      runtimeVersion: result.runtimeVersion ?? null,
      usage: {
        inputTokens: result.usage?.inputTokens ?? null,
        outputTokens: result.usage?.outputTokens ?? null,
        costUsd: result.usage?.costUsd ?? null,
      },
      artifacts: {
        output: output.text,
        outputTruncated: output.truncated,
        exitCode: result.exitCode,
        signal: result.signal ?? null,
        timedOut: result.timedOut,
        cancelled: result.cancelled === true,
        startedAt: result.startedAt,
        completedAt: result.completedAt,
        durationMs: durationMs(result.startedAt, result.completedAt),
        git,
      },
      createdAt: result.startedAt || now,
      updatedAt: result.completedAt || now,
    };
  }
}

/** Parse a payload that names an `apollo:run-*` tool directly. */
export function isApolloTool(tool: string): boolean {
  return tool === APOLLO_PLAN_TOOL || runtimeIdFromTool(tool) !== null;
}
