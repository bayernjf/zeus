/**
 * Board task model — the apollo six-state delivery board rebased on zeus.
 *
 * The board is the product face (backlog → todo → in_progress → in_review →
 * done, with blocked as a side lane). It is deliberately **not** the org task
 * state machine: a board card is what a human tracks, an org task is one run
 * of it. A card links to its run through `execution.orgTaskId`.
 */

export const BOARD_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'blocked',
  'done',
] as const;

export type BoardStatus = (typeof BOARD_STATUSES)[number];

export const BOARD_STATUS_LABELS: Record<BoardStatus, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  blocked: 'Blocked',
  done: 'Done',
};

/** Optional caller-supplied idempotency key for board card creation. */
export const BOARD_CLIENT_REF_MAX_CHARS = 200;
/** Upper bound for board search `limit`. */
export const BOARD_SEARCH_MAX_LIMIT = 100;

export type ParticipantType = 'human' | 'agent' | 'role' | 'team';

/** Anything that can be @-mentioned on a card. */
export interface ParticipantRef {
  type: ParticipantType;
  id: string;
  name: string;
  /**
   * Set when `id` is an Agent Profile: the Adapter that will actually run.
   * The id stays the Profile so the position, the card and the tool grant all
   * keep naming the same thing the operator picked.
   */
  baseAgentId?: string | undefined;
}

/** Link from a board card to the org task that ran it. */
export interface BoardExecution {
  orgTaskId: string;
  repo: string;
  baseRef: string;
  runtimeId: string;
}

export interface BoardTask {
  format: 'zeus-board-task';
  version: 1;
  id: string;
  /** Phase-2: the org the card belongs to; legacy cards may lack it. */
  organizationId?: string | undefined;
  title: string;
  description?: string | undefined;
  status: BoardStatus;
  assignee?: ParticipantRef | undefined;
  /** Who created the card: a human by default, or an agent (agent-initiated). */
  origin?: ParticipantRef | undefined;
  acceptance?: string | undefined;
  /** Repo this card should run in; the run dialog and the API default to it. */
  repo?: string | undefined;
  evidence?: string | null | undefined;
  dependsOn?: string[] | undefined;
  execution?: BoardExecution | undefined;
  /**
   * Optional idempotency key supplied at creation. Unique per organization;
   * replaying the same key returns the existing card instead of creating a
   * second one. Immutable after creation.
   */
  clientRef?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

/** Legal board transitions. `done` is terminal; blocked recovers to todo/in_progress. */
export const BOARD_TRANSITIONS: Record<BoardStatus, readonly BoardStatus[]> = {
  backlog: ['todo'],
  todo: ['in_progress', 'blocked'],
  in_progress: ['in_review', 'todo', 'blocked'],
  in_review: ['done', 'in_progress', 'blocked'],
  blocked: ['todo', 'in_progress'],
  done: [],
};

export function isBoardStatus(value: string): value is BoardStatus {
  return (BOARD_STATUSES as readonly string[]).includes(value);
}

/**
 * Unassigned cards without a run are personal tracking notes, not delivery
 * executions. Operators may move them between any columns freely (including
 * reopening done); assigned or executed cards keep the six-state workflow.
 */
export function isPersonalBoardTask(
  task: Pick<BoardTask, 'assignee' | 'execution'>,
): boolean {
  return !task.assignee && !task.execution;
}

/** Throws when the board transition is not legal. */
export function assertBoardTransition(from: BoardStatus, to: BoardStatus): void {
  if (!BOARD_TRANSITIONS[from].includes(to)) {
    throw new Error(`illegal board transition: ${from} → ${to}`);
  }
}

/**
 * Map an org task state onto a board column.
 *
 * `review` and `awaiting_decision` land in `in_review`: the run is waiting on
 * a human review or decision, which is exactly what the review column means to
 * an operator. `cancelled` returns to `todo` so the card can be re-planned.
 */
export function mapOrgTaskStatus(status: string): BoardStatus {
  switch (status) {
    case 'pending':
    case 'dispatched':
      return 'todo';
    case 'running':
      return 'in_progress';
    case 'review':
    case 'awaiting_decision':
      return 'in_review';
    case 'done':
      return 'done';
    case 'failed':
      return 'blocked';
    case 'cancelled':
      return 'todo';
    default:
      throw new Error(`unknown org task status: ${status}`);
  }
}

/** Format a monotonic board sequence as `b-001`, `b-002`, … */
export function formatBoardTaskId(sequence: number): string {
  return `b-${String(sequence).padStart(3, '0')}`;
}

/** Monotonic `b-001` ids; the board is small enough to scan in memory. */
export function nextBoardTaskId(tasks: readonly BoardTask[]): string {
  let max = 0;
  for (const task of tasks) {
    const match = /^b-(\d+)$/.exec(task.id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return formatBoardTaskId(max + 1);
}
