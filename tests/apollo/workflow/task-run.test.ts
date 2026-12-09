/**
 * Apollo task-run workflow (S-4 hand-written port).
 *
 * The first six cases are apollo's own workflow tests, unchanged in behaviour;
 * the rest pin the semantics the xstate engine used to provide implicitly.
 */
import { describe, expect, it } from 'vitest';
import {
  createTaskRunActor,
  restoreTaskRunActor,
  taskRunFinalStates,
  taskRunStates,
  taskRunTransitions,
  type TaskRunSnapshot,
  type TaskRunState,
} from '../../../src/execution/apollo/workflow/index.js';

describe('task-run workflow', () => {
  it('starts a new task in queued', () => {
    const actor = createTaskRunActor('task-1');
    expect(actor.getSnapshot().value).toBe('queued');
    actor.stop();
  });

  it('moves through running and review to done on the happy path', () => {
    const actor = createTaskRunActor('task-1');
    actor.send({ type: 'START' });
    expect(actor.getSnapshot().value).toBe('running');
    actor.send({ type: 'REQUEST_REVIEW' });
    expect(actor.getSnapshot().value).toBe('review');
    actor.send({ type: 'ACCEPT' });
    expect(actor.getSnapshot().value).toBe('done');
    actor.stop();
  });

  it('rejects a review back to queued for another pass', () => {
    const actor = createTaskRunActor('task-1');
    actor.send({ type: 'START' });
    actor.send({ type: 'REQUEST_REVIEW' });
    actor.send({ type: 'REJECT' });
    expect(actor.getSnapshot().value).toBe('queued');
    actor.stop();
  });

  it('fails from running and review, then retries into queued', () => {
    const fromRunning = createTaskRunActor('task-1');
    fromRunning.send({ type: 'START' });
    fromRunning.send({ type: 'FAIL' });
    expect(fromRunning.getSnapshot().value).toBe('failed');
    fromRunning.send({ type: 'RETRY' });
    expect(fromRunning.getSnapshot().value).toBe('queued');
    expect(fromRunning.getSnapshot().context.retryCount).toBe(1);
    fromRunning.stop();

    const fromReview = createTaskRunActor('task-2');
    fromReview.send({ type: 'START' });
    fromReview.send({ type: 'REQUEST_REVIEW' });
    fromReview.send({ type: 'FAIL' });
    expect(fromReview.getSnapshot().value).toBe('failed');
    fromReview.stop();
  });

  it('cancels a running task into an independent terminal state', () => {
    const actor = createTaskRunActor('task-1');
    actor.send({ type: 'START' });
    actor.send({ type: 'CANCEL' });
    expect(actor.getSnapshot().value).toBe('cancelled');
    actor.stop();
  });

  it('restores a persisted review gate and continues', () => {
    const original = createTaskRunActor('task-1');
    original.send({ type: 'START' });
    original.send({ type: 'REQUEST_REVIEW' });
    const snapshot = original.getPersistedSnapshot();
    original.stop();

    const restored = restoreTaskRunActor('task-1', snapshot);
    expect(restored.getSnapshot().value).toBe('review');
    restored.send({ type: 'ACCEPT' });
    expect(restored.getSnapshot().value).toBe('done');
    restored.stop();
  });
});

describe('task-run workflow — hand-written engine semantics', () => {
  it('exposes the same six states and the full transition table', () => {
    expect([...taskRunStates]).toEqual(['queued', 'running', 'review', 'done', 'failed', 'cancelled']);
    expect(taskRunTransitions).toEqual({
      queued: { START: 'running' },
      running: { REQUEST_REVIEW: 'review', FAIL: 'failed', CANCEL: 'cancelled' },
      review: { ACCEPT: 'done', REJECT: 'queued', FAIL: 'failed' },
      done: {},
      failed: { RETRY: 'queued' },
      cancelled: {},
    });
    expect([...taskRunFinalStates]).toEqual(['done']);
  });

  it('ignores an event the current state does not handle', () => {
    const actor = createTaskRunActor('task-1');
    actor.send({ type: 'ACCEPT' });
    expect(actor.getSnapshot().value).toBe('queued');
    actor.send({ type: 'START' });
    actor.send({ type: 'RETRY' });
    expect(actor.getSnapshot().value).toBe('running');
    actor.stop();
  });

  it('leaves done and cancelled terminal', () => {
    const done = createTaskRunActor('task-1');
    done.send({ type: 'START' });
    done.send({ type: 'REQUEST_REVIEW' });
    done.send({ type: 'ACCEPT' });
    done.send({ type: 'FAIL' });
    done.send({ type: 'RETRY' });
    expect(done.getSnapshot().value).toBe('done');
    done.stop();

    const cancelled = createTaskRunActor('task-2');
    cancelled.send({ type: 'START' });
    cancelled.send({ type: 'CANCEL' });
    cancelled.send({ type: 'RETRY' });
    cancelled.send({ type: 'START' });
    expect(cancelled.getSnapshot().value).toBe('cancelled');
    cancelled.stop();
  });

  it('ignores events after stop', () => {
    const actor = createTaskRunActor('task-1');
    actor.stop();
    actor.send({ type: 'START' });
    expect(actor.getSnapshot().value).toBe('queued');
  });

  it('keeps the retry counter across a restore', () => {
    const original = createTaskRunActor('task-1');
    original.send({ type: 'START' });
    original.send({ type: 'FAIL' });
    original.send({ type: 'RETRY' });
    const snapshot = original.getPersistedSnapshot();
    original.stop();

    const restored = restoreTaskRunActor('task-1', snapshot);
    expect(restored.getSnapshot().context.retryCount).toBe(1);
    restored.send({ type: 'START' });
    restored.send({ type: 'FAIL' });
    restored.send({ type: 'RETRY' });
    expect(restored.getSnapshot().context.retryCount).toBe(2);
    restored.stop();
  });

  it('does not let a snapshot leak the caller its context object', () => {
    const actor = createTaskRunActor('task-1');
    const snapshot = actor.getPersistedSnapshot();
    snapshot.context.retryCount = 99;
    expect(actor.getSnapshot().context.retryCount).toBe(0);
    actor.stop();
  });

  it('refuses a malformed or foreign snapshot', () => {
    const bad = (snapshot: unknown): TaskRunSnapshot => snapshot as TaskRunSnapshot;
    expect(() => restoreTaskRunActor('task-1', bad(null))).toThrow(/snapshot must be an object/);
    expect(() => restoreTaskRunActor('task-1', bad({ state: 'nope', context: { id: 'task-1', retryCount: 0 } }))).toThrow(
      /is not a task-run state/,
    );
    expect(() => restoreTaskRunActor('task-1', bad({ state: 'queued', context: { id: '', retryCount: 0 } }))).toThrow(
      /context.id must be a non-empty string/,
    );
    expect(() =>
      restoreTaskRunActor('task-1', bad({ state: 'queued', context: { id: 'task-1', retryCount: -1 } })),
    ).toThrow(/retryCount must be a non-negative integer/);
    expect(() =>
      restoreTaskRunActor('task-2', bad({ state: 'queued', context: { id: 'task-1', retryCount: 0 } })),
    ).toThrow(/belongs to "task-1"/);
  });

  it('refuses an empty id', () => {
    expect(() => createTaskRunActor('')).toThrow(/id must be a non-empty string/);
  });

  it('keeps every transition target inside the state set', () => {
    for (const [state, events] of Object.entries(taskRunTransitions)) {
      expect(taskRunStates, `unknown source state ${state}`).toContain(state as TaskRunState);
      for (const [event, target] of Object.entries(events)) {
        expect(taskRunStates, `${state} --${event}--> ${String(target)}`).toContain(target as TaskRunState);
      }
    }
  });
});
