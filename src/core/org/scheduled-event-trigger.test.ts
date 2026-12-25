import { describe, expect, it, vi } from 'vitest';
import { MemoryScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledEventTrigger } from './scheduled-event-trigger.js';
import { ScheduledFireGuard } from './scheduled-fire-guard.js';
import type { ScheduledPromptFire } from './scheduled-prompt-runner.js';
import type { ScheduledEvent } from './scheduled-triggers.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');

function event(patch: Partial<ScheduledEvent> = {}): ScheduledEvent {
  return {
    name: 'board.task.review',
    id: 'b-1@2026-12-24T10:00:00.000Z',
    at: NOW.toISOString(),
    summary: '卡片 b-1《每日巡检》进入待评审',
    organizationId: 'org:test',
    details: { 卡片: 'b-1' },
    ...patch,
  };
}

function eventPrompt(store: MemoryScheduledPromptStore, patch: Record<string, unknown> = {}) {
  return store.create(
    {
      organizationId: 'org:test',
      name: '评审要点',
      prompt: '写一份这张卡的评审要点',
      triggerKind: 'event',
      eventName: 'board.task.review',
      ...patch,
    },
    NOW,
  );
}

function fireStub(): ScheduledPromptFire & { calls: number } {
  const fn = vi.fn(async () => ({ output: '要点：改动集中在鉴权路径', runtime: 'doubao', durationMs: 12 }));
  return Object.assign(fn, { calls: 0 }) as ScheduledPromptFire & { calls: number };
}

describe('scheduled event trigger', () => {
  it('fires the event prompts of the same organization and event name', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    const result = await trigger.handle(event());

    expect(result.fired).toHaveLength(1);
    expect(result.fired[0]?.id).toBe(prompt.id);
    expect(fire).toHaveBeenCalledTimes(1);
    // The event travels with the fire, so the runtime knows what woke it.
    expect((fire as unknown as { mock: { calls: [unknown, unknown][] } }).mock.calls[0]?.[1])
      .toMatchObject({ name: 'board.task.review' });
  });

  it('ignores prompts of another organization, another event, or a disabled one', async () => {
    const store = new MemoryScheduledPromptStore();
    eventPrompt(store, { organizationId: 'org:other' });
    // The catalog holds one event, so "a prompt waiting for a different event"
    // is spelled by putting another name on the row directly.
    const otherEvent = eventPrompt(store);
    const row = store.get(otherEvent.id);
    if (row) row.eventName = 'board.task.done';
    eventPrompt(store, { enabled: false });
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    const result = await trigger.handle(event());

    expect(result.fired).toHaveLength(0);
    expect(fire).not.toHaveBeenCalled();
  });

  it('ignores wall-clock prompts: an event never fires a schedule prompt', async () => {
    const store = new MemoryScheduledPromptStore();
    store.create(
      {
        organizationId: 'org:test',
        name: '每日单词',
        prompt: '列出十个单词',
        hourLocal: 20,
        minuteLocal: 0,
        timezone: 'Asia/Shanghai',
      },
      NOW,
    );
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    await trigger.handle(event());

    expect(fire).not.toHaveBeenCalled();
  });

  it('runs every prompt that answers the event, not just the first', async () => {
    const store = new MemoryScheduledPromptStore();
    eventPrompt(store, { name: '评审要点' });
    eventPrompt(store, { name: '风险清单' });
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    const result = await trigger.handle(event());

    expect(result.fired).toHaveLength(2);
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it('does not fire the same occurrence twice', async () => {
    const store = new MemoryScheduledPromptStore();
    eventPrompt(store);
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    await trigger.handle(event());
    const second = await trigger.handle(event());

    expect(second.fired).toHaveLength(0);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('does not fire an occurrence the prompt row already remembers', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    store.markFired(prompt.id, { key: 'board.task.review:b-1@2026-12-24T10:00:00.000Z', at: NOW.toISOString() });
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    const result = await trigger.handle(event());

    expect(result.fired).toHaveLength(0);
    expect(fire).not.toHaveBeenCalled();
  });

  it('treats a second review of the same card as a new occurrence', async () => {
    const store = new MemoryScheduledPromptStore();
    eventPrompt(store);
    const fire = fireStub();
    const trigger = new ScheduledEventTrigger({ store, fire });

    await trigger.handle(event());
    const again = await trigger.handle(event({ id: 'b-1@2026-12-24T14:00:00.000Z', at: '2026-12-24T14:00:00.000Z' }));

    expect(again.fired).toHaveLength(1);
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it('records a failed fire as a failed run and never throws at the caller', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    const onError = vi.fn();
    const trigger = new ScheduledEventTrigger({
      store,
      fire: vi.fn(async () => {
        throw new Error('runtime "doubao" timed out after 600s');
      }),
      onError,
    });

    const result = await trigger.handle(event());

    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.id).toBe(prompt.id);
    expect(onError).toHaveBeenCalledTimes(1);
    const runs = store.listRuns(prompt.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe('event');
    expect(runs[0]?.failureKind).toBe('timeout');
    expect(store.get(prompt.id)?.lastError).toContain('timed out');
  });

  it('writes the run with the event trigger and the answer', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    const trigger = new ScheduledEventTrigger({ store, fire: fireStub() });

    await trigger.handle(event());

    const runs = store.listRuns(prompt.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe('event');
    expect(runs[0]?.output).toContain('要点');
    expect(runs[0]?.windowKey).toBe('board.task.review:b-1@2026-12-24T10:00:00.000Z');
    expect(store.get(prompt.id)?.lastFiredKey).toBe('board.task.review:b-1@2026-12-24T10:00:00.000Z');
  });
});

describe('scheduled event trigger run lifecycle (P4-23)', () => {
  it('writes the run as running before the runtime answers', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    let release: (() => void) | undefined;
    const trigger = new ScheduledEventTrigger({
      store,
      fire: vi.fn(async () => {
        await new Promise<void>(resolve => {
          release = resolve;
        });
        return { output: '要点：改动集中在鉴权路径' };
      }),
    });

    const firing = trigger.handle(event());
    await Promise.resolve();
    expect(store.listRuns(prompt.id)[0]?.status).toBe('running');
    expect(store.get(prompt.id)?.runningSince).toBe(NOW.toISOString());

    release?.();
    await firing;

    expect(store.listRuns(prompt.id)[0]?.status).toBe('done');
    expect(store.get(prompt.id)?.runningSince).toBeUndefined();
  });

  it('settles a failed event run as failed', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    const trigger = new ScheduledEventTrigger({
      store,
      fire: vi.fn(async () => {
        throw new Error('runtime "doubao" exited 1: not logged in');
      }),
    });

    await trigger.handle(event());

    const [run] = store.listRuns(prompt.id);
    expect(run?.status).toBe('failed');
    expect(run?.failureKind).toBe('auth');
    expect(store.get(prompt.id)?.runningSince).toBeUndefined();
  });
});

describe('scheduled event trigger single flight (P4-24)', () => {
  it('queues (never drops) an event that arrives while the prompt is still running and runs it after release', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    const guard = new ScheduledFireGuard();
    // The prompt is busy with another fire.
    store.markRunning(prompt.id, { at: '2026-12-24T09:59:00.000Z' });
    const fire = vi.fn(async () => ({ output: '补跑结果' }));
    const trigger = new ScheduledEventTrigger({ store, fire, guard, busyRetryMs: 0 });

    const result = await trigger.handle(event());

    expect(fire).not.toHaveBeenCalled();
    expect(result.fired).toHaveLength(0);
    expect(result.skipped).toHaveLength(0);
    expect(result.queued).toEqual([
      {
        id: prompt.id,
        name: '评审要点',
        event: 'board.task.review',
        eventKey: 'board.task.review:b-1@2026-12-24T10:00:00.000Z',
      },
    ]);
    // The occurrence is not consumed while waiting in the queue.
    expect(store.listRuns(prompt.id)).toHaveLength(0);
    expect(store.get(prompt.id)?.lastFiredKey).toBeUndefined();
    expect(store.getEventDelivery(prompt.id, 'board.task.review:b-1@2026-12-24T10:00:00.000Z')?.status).toBe('queued');

    store.clearRunning(prompt.id);
    await trigger.drain();

    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.getEventDelivery(prompt.id, 'board.task.review:b-1@2026-12-24T10:00:00.000Z')?.status).toBe('done');
    expect(store.listRuns(prompt.id)).toHaveLength(1);
    expect(store.listRuns(prompt.id)[0]?.output).toBe('补跑结果');
  });

  it('hands a settled event run to onRunSettled on success and failure (6.10)', async () => {
    const store = new MemoryScheduledPromptStore();
    const ok = eventPrompt(store);
    const seen: Array<{ promptId: string; status: string; trigger: string }> = [];
    const trigger = new ScheduledEventTrigger({
      store,
      fire: fireStub(),
      onRunSettled: (prompt, run) => seen.push({ promptId: prompt.id, status: run.status, trigger: run.trigger }),
    });
    await trigger.handle(event());
    expect(seen).toEqual([{ promptId: ok.id, status: 'done', trigger: 'event' }]);

    const failStore = new MemoryScheduledPromptStore();
    const bad = eventPrompt(failStore, { eventName: 'board.task.blocked' });
    const failed: Array<{ promptId: string; status: string; failureKind?: string | undefined }> = [];
    const failingTrigger = new ScheduledEventTrigger({
      store: failStore,
      fire: vi.fn(async () => {
        throw new Error('runtime "doubao" timed out after 600s');
      }) as unknown as ScheduledPromptFire,
      onRunSettled: (prompt, run) => failed.push({ promptId: prompt.id, status: run.status, failureKind: run.failureKind }),
    });
    await failingTrigger.handle(event({ name: 'board.task.blocked' }));
    expect(failed).toEqual([{ promptId: bad.id, status: 'failed', failureKind: 'timeout' }]);
  });

  it('takes the prompt again once the other fire finished', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = eventPrompt(store);
    const guard = new ScheduledFireGuard();
    const fire = vi.fn(async () => ({ output: '要点' }));
    const trigger = new ScheduledEventTrigger({ store, fire, guard });

    const result = await trigger.handle(event());

    expect(result.fired).toHaveLength(1);
    expect(guard.isBusy(prompt.id)).toBe(false);
    expect(store.listRuns(prompt.id)[0]?.status).toBe('done');
  });
});
