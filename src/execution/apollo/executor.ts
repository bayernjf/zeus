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
 *   - ctx.action(...)                   → spawn, idempotent across replay
 *
 * No direct spawn/execFile in this file. That is what keeps zeus's
 * tool-guard / grade-guard as the single authorization path.
 */
import { ExecutorError } from '../../core/org/execution/errors.js';
import type { ExecutorCompletion, ExecutorContext, OrgTaskExecutorV2 } from '../../core/org/execution/contract.js';
import { GRADE_RAISE_ARG, gradeAtLeast } from '../../core/org/sop/catalog.js';
import { APOLLO_PLAN_TOOL, apolloRunTool, runtimeIdFromTool, type ApolloPlan } from './invoker.js';
import { requiredGradeForRun } from './authority.js';
import { runtimeRegistry } from './agent-runtime/runtime-registry.js';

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
};

export type ApolloSpawn = (
  command: string[],
  opts: { cwd: string; signal: AbortSignal; timeoutMs: number },
) => Promise<ApolloSpawnResult>;

export class ApolloOrgTaskExecutor implements OrgTaskExecutorV2 {
  constructor(private readonly spawn: ApolloSpawn) {}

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

    const adapter = runtimeRegistry.get(payload.runtimeId);
    if (!adapter) {
      throw ExecutorError.business(`apollo executor: unknown runtime "${payload.runtimeId}"`);
    }

    // The grade comes from the registry, never from the payload. When the bound
    // position's autonomous scope does not reach it, the run parks on a decision
    // checkpoint instead of proceeding; the grade raise on the run tool below is
    // the fail-closed backstop if this checkpoint were ever skipped.
    const authority = requiredGradeForRun(adapter);
    if (!gradeAtLeast(ctx.position.decisionScope ?? 'D2', authority.grade)) {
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
          orgTaskId: ctx.task.id,
          workspacePath,
          instruction: payload.instruction,
        },
        // Stable across replays: a resume reuses the resolved record by this key
        // instead of creating a second checkpoint.
        idempotencyKey: `${ctx.task.id}:apollo-run:${payload.runtimeId}`,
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
    const plan = (await ctx.tool(apolloRunTool(payload.runtimeId), {
      runtimeId: payload.runtimeId,
      instruction: payload.instruction,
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

    // Spawn happens exactly once per action key; replay returns the stored
    // result and never starts a second CLI run.
    ctx.reportProgress({ stage: 'apollo:execute', data: { runtimeId: plan.runtime.id } });
    const result = await ctx.action(`apollo:run:${ctx.task.id}:${plan.runtime.id}`, () =>
      this.spawn(plan.command, {
        cwd: plan.workspace.path,
        signal: ctx.signal,
        timeoutMs: ctx.remainingMs,
      }),
    );

    if (result.exitCode !== 0) {
      throw ExecutorError.business(
        `apollo runtime ${plan.runtime.id} exited with code ${String(result.exitCode)}`,
        {
          detail: {
            runtimeId: plan.runtime.id,
            exitCode: result.exitCode,
            output: result.output.slice(0, 2000),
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
      },
    };
  }
}

/** Parse a payload that names an `apollo:run-*` tool directly. */
export function isApolloTool(tool: string): boolean {
  return tool === APOLLO_PLAN_TOOL || runtimeIdFromTool(tool) !== null;
}
