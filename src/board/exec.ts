/**
 * Board → org task execution.
 *
 * A card runs by creating an org task in the organization its position belongs
 * to. The payload is the apollo arm contract (`system: 'apollo'`, `runtimeId`,
 * `instruction`); the workspace carries the repo/base ref. Dispatch mirrors
 * `POST /api/v1/org/tasks/:id/dispatch`: claim synchronously and enqueue when a
 * worker exists, otherwise execute inline.
 */

import type { OrgService, OrgTaskExecutor } from '../core/org/org-service.js';
import { runtimeRegistry } from '../execution/apollo/agent-runtime/runtime-registry.js';
import type { OrgTask, Position } from '../core/org/types.js';
import type { TaskWorker } from '../core/org/task-worker.js';
import { mapOrgTaskStatus, type BoardTask } from './model.js';
import type { BoardService } from './service.js';

export interface BoardRunDeps {
  board: BoardService;
  org: OrgService;
  executor?: OrgTaskExecutor | undefined;
  worker?: TaskWorker | undefined;
  /**
   * Agent Profiles. A card may name a Profile instead of an adapter, and a
   * Profile with no position yet has to be able to provision one the same way
   * a freshly installed adapter does.
   */
  profiles?: ((id: string) => Promise<{ id: string; name: string; baseAgentId: string } | null>) | undefined;
}

export interface RunBoardTaskOptions {
  /** Falls back to `task.repo` when omitted. */
  repo?: string | undefined;
  baseRef?: string | undefined;
  instruction?: string | undefined;
  /** Park the run in `review` so a human accepts it before `done`. */
  review?: boolean | undefined;
}

export class BoardExecutionError extends Error {
  constructor(
    message: string,
    readonly code: 'BOARD_EXEC_UNCONFIGURED' | 'BOARD_EXEC_INVALID' | 'BOARD_EXEC_CONFLICT',
  ) {
    super(message);
    this.name = 'BoardExecutionError';
  }
}

const TERMINAL = new Set(['done', 'failed', 'cancelled']);

/**
 * Give an adapter that has no position yet one, in the organization that
 * already exists. The board lists every verified runtime, so picking a freshly
 * installed CLI must work rather than fail with "assignee must be a bound
 * position"; the position it creates is ordinary data the operator can rename,
 * re-scope or delete afterwards. Idempotent through positionForTask: once the
 * position exists the caller never reaches this branch again.
 */
async function ensurePositionForAgent(deps: BoardRunDeps, agentId: string): Promise<Position> {
  // A runtime is not a role. Only a Profile (a named role built on a runtime)
  // may be provisioned on demand; positions bound to an adapter keep working
  // because they are roles already.
  const profile = !deps.profiles ? null : await deps.profiles(agentId);
  if (!profile) {
    if (runtimeRegistry.get(agentId)) {
      throw new BoardExecutionError(
        `runtime ${agentId} cannot run directly; create a role based on it and assign that role`,
        'BOARD_EXEC_INVALID',
      );
    }
    throw new BoardExecutionError(`agent ${agentId} is not a registered runtime`, 'BOARD_EXEC_INVALID');
  }
  const organization = deps.org.listOrganizations()[0];
  if (!organization) {
    throw new BoardExecutionError(
      `agent ${agentId} has no position and no organization exists to provision one in`,
      'BOARD_EXEC_INVALID',
    );
  }
  const department =
    deps.org.listDepartments(organization.id)[0] ??
    deps.org.createDepartment({
      organizationId: organization.id,
      name: 'board',
      mission: 'run board cards',
    });
  const created = deps.org.createPosition({
    organizationId: organization.id,
    departmentId: department.id,
    name: profile?.name ?? agentId,
    allowedTools: [`apollo:run-${agentId}`],
    decisionScope: 'D2',
  });
  return deps.org.assignAgent(created.id, { agentId });
}

async function requirePosition(deps: BoardRunDeps, task: BoardTask): Promise<Position> {
  const position = deps.board.positionForTask(task);
  if (!position) {
    const assignee = task.assignee;
    if (assignee?.type === 'agent') return ensurePositionForAgent(deps, assignee.id);
    throw new BoardExecutionError(
      'assignee must be a bound position (@role:<id>) or a runtime agent (@agent:<id>)',
      'BOARD_EXEC_INVALID',
    );
  }
  const agentId = position.agentId;
  if (!agentId) {
    throw new BoardExecutionError(
      `position ${position.id} has no bound agent (zeus org assign-agent first)`,
      'BOARD_EXEC_INVALID',
    );
  }
  const tool = `apollo:run-${agentId}`;
  if (!position.allowedTools.includes(tool)) {
    throw new BoardExecutionError(
      `position ${position.id} is missing allowed tool ${tool}; the apollo runtime guard would reject this run`,
      'BOARD_EXEC_INVALID',
    );
  }
  return position;
}

function instructionFor(task: BoardTask, override?: string): string {
  const base = override ?? task.description ?? task.title;
  const acceptance = task.acceptance ? `\n\nAcceptance criteria:\n${task.acceptance}` : '';
  return `${base}${acceptance}`;
}

/** Run a card; returns the card after the link is persisted. */
export async function runBoardTask(
  deps: BoardRunDeps,
  id: string,
  options: RunBoardTaskOptions,
): Promise<BoardTask> {
  if (!deps.executor && !deps.worker) {
    throw new BoardExecutionError(
      'no task executor assembled at this process (ZEUS_ORCH_TEMPLATE_RUNTIME + apollo arm required)',
      'BOARD_EXEC_UNCONFIGURED',
    );
  }
  const task = deps.board.get(id);
  if (task.status === 'done') {
    throw new BoardExecutionError('done cards are terminal; create a new card', 'BOARD_EXEC_CONFLICT');
  }
  if (task.execution) {
    const previous = deps.org.getTask(task.execution.orgTaskId);
    if (!TERMINAL.has(previous.status)) {
      throw new BoardExecutionError(
        `card already has an active run ${previous.id} (${previous.status})`,
        'BOARD_EXEC_CONFLICT',
      );
    }
  }
  const dependsOn = task.dependsOn ?? [];
  for (const depId of dependsOn) {
    const dep = deps.board.get(depId);
    if (dep.status !== 'done') {
      throw new BoardExecutionError(
        `dependency ${depId} is ${dep.status}, expected done`,
        'BOARD_EXEC_CONFLICT',
      );
    }
  }

  const position = await requirePosition(deps, task);
  const agentId = position.agentId!;
  const repo = (options.repo ?? task.repo ?? '').trim();
  if (!repo) throw new BoardExecutionError('repo is required', 'BOARD_EXEC_INVALID');

  if (task.status === 'backlog' || task.status === 'blocked') {
    deps.board.move(id, 'todo');
  }
  if (task.status === 'backlog' || task.status === 'blocked' || task.status === 'todo') {
    deps.board.move(id, 'in_progress');
  }

  const orgDeps = dependsOn
    .map((depId) => deps.board.get(depId).execution?.orgTaskId)
    .filter((value): value is string => Boolean(value));

  const previousAttempts = task.execution ? 1 : 0;
  let orgTask: OrgTask;
  try {
    orgTask = deps.org.createTask({
      organizationId: position.organizationId,
      title: task.title,
      positionId: position.id,
      payload: {
        system: 'apollo',
        runtimeId: agentId,
        instruction: instructionFor(task, options.instruction),
        roleId: position.id,
      },
      workspace: {
        baseRepo: repo,
        ...(options.baseRef ? { baseRef: options.baseRef } : {}),
        policy: 'archive',
      },
      // A card run hands its work back through review: the merged commit is the
      // deliverable, and an unreviewed run archives the worktree without ever
      // merging it. Fire-and-forget callers must pass `review: false` explicitly.
      ...(options.review === false ? {} : { reviewRequired: true }),
      ...(orgDeps.length ? { dependsOn: orgDeps } : {}),
      idempotencyKey: `board:${task.id}:run:${previousAttempts}`,
    });

    if (deps.worker) {
      const claimed = deps.org.claim(orgTask.id);
      if (claimed.status === 'running') deps.worker.enqueue(orgTask.id);
    } else {
      await deps.org.dispatch(orgTask.id, deps.executor!);
    }
  } catch (error) {
    // The card already moved; do not strand it in in_progress without a run.
    const message = error instanceof Error ? error.message : String(error);
    deps.board.setEvidence(id, `dispatch failed: ${message}`);
    deps.board.setStatus(id, 'blocked');
    throw error;
  }

  deps.board.linkExecution(id, {
    orgTaskId: orgTask.id,
    repo,
    baseRef: options.baseRef ?? 'HEAD',
    runtimeId: agentId,
  });
  // Worker path: claimed → running, so the card lands in in_progress. Inline
  // path: dispatch already settled, so project the terminal state directly.
  deps.board.setStatus(id, mapOrgTaskStatus(deps.org.getTask(orgTask.id).status));
  return deps.board.get(id);
}

function summarize(orgTask: OrgTask): string {
  const parts = [
    `run ${orgTask.id} · ${orgTask.status}`,
    `attempts ${orgTask.attempts ?? 0}`,
  ];
  if (orgTask.assignedAgentId) parts.push(`agent ${orgTask.assignedAgentId}`);
  if (orgTask.workspacePath) parts.push(`worktree ${orgTask.workspacePath}`);
  if (orgTask.error) parts.push(`error: ${orgTask.error}`);
  const gate = (orgTask.result as { auditGate?: { profile?: string; status?: string; summary?: { passed?: number; total?: number } } } | null | undefined)?.auditGate;
  if (gate?.status) {
    const ratio = gate.summary && typeof gate.summary.passed === 'number' && typeof gate.summary.total === 'number'
      ? ` ${gate.summary.passed}/${gate.summary.total}`
      : '';
    parts.push(`gate ${gate.profile ?? '?'} ${gate.status}${ratio}`);
  }
  if (orgTask.result !== null && orgTask.result !== undefined) {
    const result = JSON.stringify(orgTask.result);
    parts.push(`result: ${result.length > 500 ? `${result.slice(0, 500)}…` : result}`);
  }
  return parts.join('\n');
}

export interface SyncResult {
  task: BoardTask;
  orgStatus: string;
}

/** Project an org task's state back onto its card. */
export function syncBoardTask(deps: BoardRunDeps, id: string): SyncResult {
  const task = deps.board.get(id);
  if (!task.execution) {
    throw new BoardExecutionError('card has no linked run', 'BOARD_EXEC_CONFLICT');
  }
  const orgTask = deps.org.getTask(task.execution.orgTaskId);
  const next = mapOrgTaskStatus(orgTask.status);
  deps.board.setStatus(id, next);
  deps.board.setEvidence(id, summarize(orgTask));
  return { task: deps.board.get(id), orgStatus: orgTask.status };
}
