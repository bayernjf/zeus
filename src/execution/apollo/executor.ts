/**
 * Apollo execution module — OrgTaskExecutorV2.
 *
 * The RuntimeRegistry (invoker) produces argv; this executor performs the
 * effect through the framework surface only:
 *   - ctx.tool(APOLLO_PLAN_TOOL)  → run-request projection (argv + policy)
 *   - ctx.action(...)            → spawn, idempotent across replay
 *   - ctx.requestDecision(...)   → D2 human gate when the runtime must write
 *
 * No direct spawn/execFile in this file. That is what keeps zeus's
 * tool-guard / grade-guard as the single authorization path.
 */
import { ExecutorError } from '../../core/org/execution/errors.js';
import type { ExecutorCompletion, ExecutorContext, OrgTaskExecutorV2 } from '../../core/org/execution/contract.js';
import { APOLLO_PLAN_TOOL, apolloRunTool, runtimeIdFromTool, type ApolloPlan } from './invoker.js';

export type ApolloTaskPayload = {
  system: 'apollo';
  runtimeId: string;
  instruction: string;
  workspacePath: string;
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
  const runtimeId = value.runtimeId;
  const instruction = value.instruction;
  const workspacePath = value.workspacePath;
  if (typeof runtimeId !== 'string' || !runtimeId) {
    throw ExecutorError.business('apollo payload.runtimeId must be a non-empty string');
  }
  if (typeof instruction !== 'string' || !instruction) {
    throw ExecutorError.business('apollo payload.instruction must be a non-empty string');
  }
  if (typeof workspacePath !== 'string' || !workspacePath) {
    throw ExecutorError.business('apollo payload.workspacePath must be a non-empty string');
  }
  return {
    system: 'apollo',
    runtimeId,
    instruction,
    workspacePath,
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

    // The tool name is checked against position.allowedTools by ctx.tool's
    // guard before any argv is produced. A runtime with toolPolicy
    // 'unsupported' cannot express read-only on its own, so this check is
    // the ONLY enforcement point for those six adapters.
    const tool = apolloRunTool(payload.runtimeId);
    if (!ctx.allowedTools.includes(tool)) {
      throw ExecutorError.business(`position is not granted "${tool}"`);
    }

    ctx.reportProgress({ stage: 'apollo:plan', data: { runtimeId: payload.runtimeId } });
    const plan = (await ctx.tool(APOLLO_PLAN_TOOL, {
      runtimeId: payload.runtimeId,
      instruction: payload.instruction,
      workspacePath: payload.workspacePath,
      orgTaskId: ctx.task.id,
      policy: { readOnly: false },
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
