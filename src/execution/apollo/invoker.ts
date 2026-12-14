/**
 * Apollo execution module — ToolInvoker boundary.
 *
 * Hard constraint (see Tier0-apollo并入zeus-迁移方案-2026-12-05.md §1):
 * the apollo RuntimeRegistry only translates a prompt + policy into argv.
 * It NEVER spawns a process and never holds a credential. Spawning and
 * effect-sandbox authorization stay with zeus's executor via ctx.action /
 * ctx.tool, so tool-guard and grade-guard remain the single enforcement point.
 *
 * This module is deliberately read-only with respect to the runtime: invoke()
 * returns a run-request projection (docs/tier0/contracts/apollo-execution-v0).
 */
import type { EffectResult, ExecutorContext, ToolInvoker } from '../../core/org/execution/contract.js';
import {
  runtimeRegistry,
  type RuntimeAdapter,
  type RuntimeCommandPolicy,
} from './agent-runtime/runtime-registry.js';

export const APOLLO_TOOL_PREFIX = 'apollo:';
export const APOLLO_PLAN_TOOL = `${APOLLO_TOOL_PREFIX}plan`;
export const APOLLO_PROBE_TOOL = `${APOLLO_TOOL_PREFIX}probe`;

/** Tool name for a registered runtime: `apollo:run-<runtimeId>`. */
export function apolloRunTool(runtimeId: string): string {
  return `${APOLLO_TOOL_PREFIX}run-${runtimeId}`;
}

/** Parse an `apollo:run-*` tool name back to a runtime id. */
export function runtimeIdFromTool(tool: string): string | null {
  if (!tool.startsWith(`${APOLLO_TOOL_PREFIX}run-`)) return null;
  return tool.slice(APOLLO_TOOL_PREFIX.length + 'run-'.length) || null;
}

export type ApolloPlan = {
  specVersion: 'tier0.apollo-execution/v0';
  kind: 'run-request';
  runId?: string;
  orgTaskId: string;
  runtime: {
    id: string;
    status: RuntimeAdapter['status'];
    version?: string;
    capabilities: RuntimeAdapter['capabilities'];
  };
  policy: RuntimeCommandPolicy & { readOnly: boolean };
  workspace: { path: string; baseRepo?: string; baseRef?: string; baseCommit?: string };
  instruction: string;
  /** argv produced by the Adapter; the caller spawns it under ctx.action. */
  command: string[];
};

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`apollo invoker: ${field} must be a non-empty string`);
  }
  return value;
}

function asPolicy(value: unknown): RuntimeCommandPolicy & { readOnly: boolean } {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const allowedTools = Array.isArray(raw.allowedTools) ? raw.allowedTools.filter((t): t is string => typeof t === 'string') : [];
  const blockedTools = Array.isArray(raw.blockedTools) ? raw.blockedTools.filter((t): t is string => typeof t === 'string') : [];
  return { readOnly: raw.readOnly === true, allowedTools, blockedTools };
}

/**
 * Build a run-request projection from apollo's registry. Pure: no I/O, no spawn.
 * Exported so executor and tests share the exact same shape.
 */
export function planApolloRun(args: Record<string, unknown>): ApolloPlan {
  const runtimeId = asString(args.runtimeId, 'runtimeId');
  const adapter = runtimeRegistry.get(runtimeId);
  if (!adapter) throw new Error(`apollo invoker: unknown runtime "${runtimeId}"`);

  const instruction = asString(args.instruction, 'instruction');
  const workspacePath = asString(args.workspacePath, 'workspacePath');
  const orgTaskId = asString(args.orgTaskId, 'orgTaskId');
  const policy = asPolicy(args.policy);

  const command = adapter.buildCommand(instruction, workspacePath, policy);
  if (command.length === 0 || !command[0]) {
    throw new Error(`apollo invoker: runtime "${runtimeId}" produced an empty command`);
  }

  return {
    specVersion: 'tier0.apollo-execution/v0',
    kind: 'run-request',
    orgTaskId,
    runtime: {
      id: adapter.id,
      status: adapter.status,
      capabilities: adapter.capabilities,
    },
    policy,
    workspace: {
      path: workspacePath,
      ...(typeof args.baseRepo === 'string' ? { baseRepo: args.baseRepo } : {}),
      ...(typeof args.baseRef === 'string' ? { baseRef: args.baseRef } : {}),
      ...(typeof args.baseCommit === 'string' ? { baseCommit: args.baseCommit } : {}),
    },
    instruction,
    command,
  };
}

/**
 * ToolInvoker: only plans. `ctx` is accepted to match the interface and to
 * make the boundary explicit — the invoker never uses ctx.tool/ctx.action and
 * never spawns. The executor is responsible for the actual effect.
 */
export class ApolloToolInvoker implements ToolInvoker {
  async invoke(tool: string, args: Record<string, unknown>, _ctx: ExecutorContext): Promise<EffectResult> {
    if (tool === APOLLO_PLAN_TOOL || runtimeIdFromTool(tool) !== null) {
      // The tool name carries the id the position granted (a Profile id), while
      // argv has to come from the adapter underneath it. An explicit runtimeId
      // therefore wins over the name; only a bare `apollo:run-<id>` call with no
      // argument falls back to the tool suffix.
      const explicit = typeof args.runtimeId === 'string' && args.runtimeId ? args.runtimeId : null;
      const runtimeId = tool === APOLLO_PLAN_TOOL ? asString(args.runtimeId, 'runtimeId') : (explicit ?? runtimeIdFromTool(tool)!);
      return planApolloRun({ ...args, runtimeId });
    }
    if (tool === APOLLO_PROBE_TOOL) {
      const runtimeId = asString(args.runtimeId, 'runtimeId');
      const adapter = runtimeRegistry.get(runtimeId);
      if (!adapter) throw new Error(`apollo invoker: unknown runtime "${runtimeId}"`);
      return {
        id: adapter.id,
        status: adapter.status,
        capabilities: adapter.capabilities,
      } as EffectResult;
    }
    throw new Error(`apollo invoker: unsupported tool "${tool}"`);
  }
}
