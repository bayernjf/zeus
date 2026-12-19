/**
 * Board → org task execution.
 *
 * Phase 2: a card runs under the roster employee it names. An agent employee
 * supplies the runtime from its 1:1 profile; the org dispatcher then resolves
 * the employee's authority ceiling and tool policy and records employee +
 * adapter on the org task. A human employee reviews cards and never starts a
 * CLI. The payload is the apollo arm contract (`system: 'apollo'`,
 * `runtimeId`, `instruction`); the workspace carries the repo/base ref.
 * Dispatch mirrors `POST /api/v1/org/tasks/:id/dispatch`: claim synchronously
 * and enqueue when a worker exists, otherwise execute inline.
 */

import type { OrgService, OrgTaskExecutor } from '../core/org/org-service.js';
import type { Employee } from '../core/org/roster.js';
import type { OrgTask } from '../core/org/types.js';
import type { TaskWorker } from '../core/org/task-worker.js';
import type { ApolloRunStore } from '../execution/apollo/store/run-evidence.js';
import { mapOrgTaskStatus, type BoardTask } from './model.js';
import type { BoardService } from './service.js';

export interface BoardRunDeps {
  board: BoardService;
  org: OrgService;
  executor?: OrgTaskExecutor | undefined;
  worker?: TaskWorker | undefined;
  /** Optional apollo run store; when wired, sync surfaces the run output tail in evidence. */
  runs?: ApolloRunStore | undefined;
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
 * Resolve the agent employee a card runs on and the runtime it will spawn.
 * Every refusal carries the fix (reassign, enable, set runtime) rather than a
 * generic "unknown assignee", because the board only lists employees.
 */
async function requireAgentEmployee(
  deps: BoardRunDeps,
  task: BoardTask,
): Promise<{ employee: Employee; runtimeId: string }> {
  const assignee = task.assignee;
  if (!assignee) {
    throw new BoardExecutionError(
      'card has no assignee; assign an agent employee before running it',
      'BOARD_EXEC_INVALID',
    );
  }
  if (assignee.type !== 'agent') {
    const fix = assignee.type === 'human'
      ? 'human employees review cards; assign an agent employee to run it'
      : `the card still names a legacy ${assignee.type}; reassign it to an agent employee`;
    throw new BoardExecutionError(
      `assignee ${assignee.type}:${assignee.id} cannot run: ${fix}`,
      'BOARD_EXEC_INVALID',
    );
  }
  const employee = await deps.board.findEmployee(assignee.id, task.organizationId);
  if (!employee) {
    throw new BoardExecutionError(
      `assignee @agent:${assignee.id} is not a roster employee; reassign the card to an employee`,
      'BOARD_EXEC_INVALID',
    );
  }
  if (employee.type !== 'agent') {
    throw new BoardExecutionError(
      `employee ${employee.staffId} (${employee.name}) is human; assign an agent employee to run it`,
      'BOARD_EXEC_INVALID',
    );
  }
  if (employee.status !== 'active') {
    throw new BoardExecutionError(
      `employee ${employee.staffId} (${employee.name}) is disabled; enable it or reassign the card`,
      'BOARD_EXEC_INVALID',
    );
  }
  const runtimeId = employee.profile?.runtimeId?.trim();
  if (!runtimeId) {
    throw new BoardExecutionError(
      `employee ${employee.staffId} (${employee.name}) has no profile.runtimeId; set the Agent Harness it runs on`,
      'BOARD_EXEC_INVALID',
    );
  }
  return { employee, runtimeId };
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
  // A-2: a rejected or reopened run is put back to `pending` (and its cached
  // effects are cleared, see org rejectTaskReview/reopenForPipeline). Such a
  // run is re-claimable, so it must not be treated as an "active run" that
  // blocks the card. Only a run that is actually in flight (running /
  // awaiting / review) refuses; a pending one is re-claimed below rather than
  // being left with no way to re-run. A pending task is by definition out of
  // the worker queue — only claimed/running tasks are ever enqueued — so the
  // re-claim cannot race a queued execution.
  let reclaimTask: OrgTask | undefined;
  if (task.execution) {
    const previous = deps.org.getTask(task.execution.orgTaskId);
    if (!TERMINAL.has(previous.status)) {
      if (previous.status === 'pending') {
        reclaimTask = previous;
      } else {
        throw new BoardExecutionError(
          `card already has an active run ${previous.id} (${previous.status})`,
          'BOARD_EXEC_CONFLICT',
        );
      }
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

  const { employee, runtimeId } = await requireAgentEmployee(deps, task);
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

  // A-1: the card's runs are numbered by how many it already owns, not by a
  // binary 0/1. A binary counter capped the idempotency key at `run:1`, so a
  // card that failed twice replayed its own stale run on every further attempt
  // and could never execute again. Count the runs by idempotency-key prefix so
  // each re-run after a failure claims a fresh, unique key.
  const runPrefix = `board:${task.id}:run:`;
  const previousAttempts = deps.org
    .listTasks()
    .filter(t => t.idempotencyKey?.startsWith(runPrefix))
    .length;
  let orgTask: OrgTask;
  try {
    if (reclaimTask) {
      // A-2: re-claim the rejected / reopened run rather than filing a new one.
      // Its cached CLI effects were cleared when it was put back to pending, so
      // the next claim re-executes them instead of replaying the settled results.
      orgTask = reclaimTask;
      if (deps.worker) {
        const claimed = deps.org.claim(orgTask.id);
        if (claimed.status === 'running') deps.worker.enqueue(orgTask.id);
      } else {
        await deps.org.dispatch(orgTask.id, deps.executor!);
      }
    } else {
      orgTask = deps.org.createTask({
        organizationId: employee.organizationId,
        title: task.title,
        employeeId: employee.id,
        payload: {
          system: 'apollo',
          runtimeId,
          instruction: instructionFor(task, options.instruction),
          staffId: employee.staffId,
        },
        workspace: {
          baseRepo: repo,
          ...(options.baseRef ? { baseRef: options.baseRef } : {}),
          policy: 'archive',
        },
        // A card run hands its work back through review: the merged commit is
        // the deliverable, and an unreviewed run archives the worktree without
        // ever merging it. Fire-and-forget callers must pass `review: false`
        // explicitly.
        ...(options.review === false ? {} : { reviewRequired: true }),
        ...(orgDeps.length ? { dependsOn: orgDeps } : {}),
        idempotencyKey: `board:${task.id}:run:${previousAttempts}`,
      });

      if (deps.worker) {
        // Capture freshness before the claim: `claim` mutates a pending task to
        // running in place, so the replay check must read the status it had when
        // `createTask` returned, not after the claim rewrote it.
        const wasFresh = orgTask.status === 'pending';
        const claimed = deps.org.claim(orgTask.id);
        if (claimed.status === 'running') {
          deps.worker.enqueue(orgTask.id);
        } else if (!wasFresh) {
          // A-1: `createTask` replayed an existing run (a terminal / in-flight
          // task, not a fresh pending one) and the claim did not start it. Rather
          // than hand back a 202/200 that never ran, surface the conflict.
          throw new BoardExecutionError(
            `run ${orgTask.id} is ${claimed.status}, not a fresh run; it cannot be re-run`,
            'BOARD_EXEC_CONFLICT',
          );
        }
      } else {
        await deps.org.dispatch(orgTask.id, deps.executor!);
      }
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
    runtimeId,
  });
  // Worker path: claimed → running, so the card lands in in_progress. Inline
  // path: dispatch already settled, so project the terminal state directly.
  deps.board.setStatus(id, mapOrgTaskStatus(deps.org.getTask(orgTask.id).status));
  return deps.board.get(id);
}

/** Tail of a run's output surfaced in card evidence (failure root cause lives here). */
const RUN_OUTPUT_TAIL_CHARS = 2000;

function summarize(orgTask: OrgTask, runs?: ApolloRunStore): string {
  const parts = [
    `run ${orgTask.id} · ${orgTask.status}`,
    `attempts ${orgTask.attempts ?? 0}`,
  ];
  if (orgTask.employeeId) parts.push(`employee ${orgTask.employeeId}`);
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
  // The run's stdout+stderr (bound to 64 KB) is the only place a failure's real
  // cause lands; the org task error is just "exited with code N". Surface the
  // tail of the latest run so the board shows why a run failed, not only that
  // it failed.
  const lastRun = runs?.listRuns(orgTask.id).at(-1);
  const output = lastRun?.artifacts.output?.trim();
  const outputTruncated = lastRun?.artifacts.outputTruncated ?? false;
  if (output) {
    const tailed = output.length > RUN_OUTPUT_TAIL_CHARS;
    const shown = tailed ? output.slice(-RUN_OUTPUT_TAIL_CHARS) : output;
    const note = tailed || outputTruncated ? ' (tail)' : '';
    parts.push(`output${note}:`);
    parts.push(`${tailed ? '…' : ''}${shown}`);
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
  deps.board.setEvidence(id, summarize(orgTask, deps.runs));
  return { task: deps.board.get(id), orgStatus: orgTask.status };
}
