/**
 * Apollo execution module — Task/Run lifecycle (S-4: hand-written, no xstate).
 *
 * Port of apollo's `@apollo/workflow` task-run machine. The state set, the
 * event set, every transition and the retry counter behave exactly as the xstate
 * machine did; only the engine is gone, so zeus takes no new dependency for
 * 150 lines.
 *
 * `review` is the human gate: a diff is produced in `running`, then either
 * accepted into `done` or rejected back to `queued` for another pass.
 */

/** A Task and each of its Runs share one lifecycle. */
export const taskRunStates = ['queued', 'running', 'review', 'done', 'failed', 'cancelled'] as const;

export type TaskRunState = (typeof taskRunStates)[number];

export type TaskRunContext = {
  id: string;
  retryCount: number;
};

export type TaskRunEvent =
  | { type: 'START' }
  | { type: 'REQUEST_REVIEW' }
  | { type: 'ACCEPT' }
  | { type: 'REJECT' }
  | { type: 'FAIL' }
  | { type: 'CANCEL' }
  | { type: 'RETRY' };

export type TaskRunEventType = TaskRunEvent['type'];

/**
 * The whole machine as data: the single source of truth for what may follow
 * what. An event with no entry for the current state is ignored, exactly as an
 * unhandled event was ignored by the xstate machine.
 */
export const taskRunTransitions: Readonly<Record<TaskRunState, Partial<Record<TaskRunEventType, TaskRunState>>>> = {
  queued: { START: 'running' },
  running: { REQUEST_REVIEW: 'review', FAIL: 'failed', CANCEL: 'cancelled' },
  review: { ACCEPT: 'done', REJECT: 'queued', FAIL: 'failed' },
  done: {},
  failed: { RETRY: 'queued' },
  cancelled: {},
};

/** `done` is the only final state; `cancelled` is terminal without being final. */
export const taskRunFinalStates: readonly TaskRunState[] = ['done'];

/** Persisted shape: what `getPersistedSnapshot()` returns and `restoreTaskRunActor()` reads. */
export type TaskRunSnapshot = {
  state: TaskRunState;
  context: TaskRunContext;
};

export interface TaskRunActor {
  send(event: TaskRunEvent): void;
  getSnapshot(): { value: TaskRunState; context: TaskRunContext };
  getPersistedSnapshot(): TaskRunSnapshot;
  stop(): void;
}

function isTaskRunState(value: unknown): value is TaskRunState {
  return typeof value === 'string' && (taskRunStates as readonly string[]).includes(value);
}

/** An event that only the retry path raises the counter for. */
function nextContext(state: TaskRunState, event: TaskRunEventType, context: TaskRunContext): TaskRunContext {
  if (state === 'failed' && event === 'RETRY') {
    return { id: context.id, retryCount: context.retryCount + 1 };
  }
  return context;
}

function createActor(id: string, snapshot: TaskRunSnapshot | null): TaskRunActor {
  let state: TaskRunState = snapshot?.state ?? 'queued';
  let context: TaskRunContext = snapshot?.context ?? { id, retryCount: 0 };
  let stopped = false;

  return {
    send(event) {
      // A stopped actor ignores events, as it did under xstate.
      if (stopped) return;
      const target = taskRunTransitions[state][event.type];
      if (target === undefined) return;
      context = nextContext(state, event.type, context);
      state = target;
    },
    getSnapshot() {
      return { value: state, context: { id: context.id, retryCount: context.retryCount } };
    },
    getPersistedSnapshot() {
      return { state, context: { id: context.id, retryCount: context.retryCount } };
    },
    stop() {
      stopped = true;
    },
  };
}

/** Start a new task run in `queued`. */
export function createTaskRunActor(id: string): TaskRunActor {
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('task-run actor: id must be a non-empty string');
  }
  return createActor(id, null);
}

/**
 * Resume from a persisted snapshot.
 *
 * Fail-closed on a malformed snapshot, and on an `id` that disagrees with the
 * snapshot: restoring a run under a different task id would silently attribute
 * one task's lifecycle to another.
 */
export function restoreTaskRunActor(id: string, snapshot: TaskRunSnapshot): TaskRunActor {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('task-run actor: snapshot must be an object');
  }
  if (!isTaskRunState(snapshot.state)) {
    throw new Error(`task-run actor: snapshot.state "${String(snapshot.state)}" is not a task-run state`);
  }
  const context = snapshot.context;
  if (!context || typeof context.id !== 'string' || context.id.length === 0) {
    throw new Error('task-run actor: snapshot.context.id must be a non-empty string');
  }
  if (!Number.isInteger(context.retryCount) || context.retryCount < 0) {
    throw new Error('task-run actor: snapshot.context.retryCount must be a non-negative integer');
  }
  if (context.id !== id) {
    throw new Error(`task-run actor: snapshot belongs to "${context.id}", not "${id}"`);
  }
  return createActor(id, { state: snapshot.state, context: { id: context.id, retryCount: context.retryCount } });
}
