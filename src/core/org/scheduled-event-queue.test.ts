import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openSqlite } from '../persistence/sqlite-db.js';
import {
  appliedMigrations,
  migrate,
  MIGRATION_0042_SCHEDULED_EVENT_QUEUE,
} from '../persistence/schema.js';
import {
  DEFAULT_EVENT_SETTLED_RETENTION_MS,
  MemoryScheduledPromptStore,
  SqliteScheduledPromptStore,
  type ScheduledPromptStore,
} from '../persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledEventTrigger } from './scheduled-event-trigger.js';
import { ScheduledFireGuard } from './scheduled-fire-guard.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import type { ScheduledPromptFire } from './scheduled-prompt-runner.js';
import type { ScheduledEvent } from './scheduled-triggers.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const ISO_NOW = NOW.toISOString();

function makeEvent(id: string, patch: Partial<ScheduledEvent> = {}): ScheduledEvent {
  return {
    name: 'board.task.review',
    id: `b-1@${id}`,
    at: ISO_NOW,
    summary: `卡片 b-1 事件 ${id}`,
    organizationId: 'org:test',
    details: { 卡片: 'b-1', 标签: id },
    ...patch,
  };
}

function createPrompt(store: ScheduledPromptStore, patch: Record<string, unknown> = {}): ScheduledPrompt {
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

const tempDirs: string[] = [];
const openDbs: DatabaseSync[] = [];

async function freshDbPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'zeus-event-queue-'));
  tempDirs.push(dir);
  return join(dir, 'zeus.db');
}

function openMigrated(file: string): DatabaseSync {
  const db = openSqlite(file);
  openDbs.push(db);
  migrate(db);
  return db;
}

function closeDb(db: DatabaseSync): void {
  const at = openDbs.indexOf(db);
  if (at >= 0) openDbs.splice(at, 1);
  db.close();
}

afterEach(async () => {
  while (openDbs.length > 0) openDbs.pop()?.close();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

const storeFactories: [string, () => ScheduledPromptStore][] = [
  ['memory', () => new MemoryScheduledPromptStore()],
  ['sqlite', () => {
    const db = openMigrated(':memory:');
    return new SqliteScheduledPromptStore(db);
  }],
];

describe.each(storeFactories)('event delivery queue store (%s)', (_label, makeStore) => {
  it('deduplicates by (prompt_id, event_key) without re-arming a settled delivery', () => {
    const store = makeStore();
    const prompt = createPrompt(store);
    const event = makeEvent('dedupe-1');
    const first = store.enqueueEventDelivery({
      promptId: prompt.id, event, notBefore: ISO_NOW, nowIso: ISO_NOW,
    });
    expect(first.created).toBe(true);
    store.updateEventDelivery(first.delivery.id, { status: 'done', incrementAttempts: true, lastError: null }, ISO_NOW);

    const second = store.enqueueEventDelivery({
      promptId: prompt.id, event: { ...event, summary: 'changed payload must not overwrite' }, notBefore: ISO_NOW, nowIso: ISO_NOW,
    });
    expect(second.created).toBe(false);
    expect(second.delivery.id).toBe(first.delivery.id);
    expect(second.delivery.status).toBe('done');
    expect(second.delivery.attempts).toBe(1);
    expect(second.delivery.event.summary).toBe(event.summary);
    expect(store.listEventDeliveries(prompt.id)).toHaveLength(1);
  });

  it('counts pending, lists due FIFO rows and cascades delete', () => {
    const store = makeStore();
    const prompt = createPrompt(store);
    store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('e1'), notBefore: '2026-12-24T10:00:05.000Z', nowIso: ISO_NOW,
    });
    store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('e2'), notBefore: '2026-12-24T10:00:01.000Z', nowIso: ISO_NOW,
    });
    store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('e3'), notBefore: ISO_NOW, status: 'dropped', lastError: 'cap', nowIso: ISO_NOW,
    });
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(2);
    expect(store.listDueEventDeliveries(ISO_NOW)).toHaveLength(0);
    const due = store.listDueEventDeliveries('2026-12-24T10:00:10.000Z');
    expect(due.map(row => row.eventKey)).toEqual([
      'board.task.review:b-1@e2',
      'board.task.review:b-1@e1',
    ]);

    store.delete(prompt.id);
    expect(store.listEventDeliveries(prompt.id)).toHaveLength(0);
  });

  it('reconcileEventDeliveries requeues running rows and prunes expired settled rows', () => {
    const store = makeStore();
    const prompt = createPrompt(store);
    const running = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('stale-run'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    }).delivery;
    store.updateEventDelivery(running.id, { status: 'running', incrementAttempts: true }, ISO_NOW);
    const oldSettled = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('old-done'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    }).delivery;
    const twoDaysAgo = new Date(NOW.getTime() - 2 * DEFAULT_EVENT_SETTLED_RETENTION_MS).toISOString();
    store.updateEventDelivery(oldSettled.id, { status: 'done' }, twoDaysAgo);

    const stats = store.reconcileEventDeliveries(ISO_NOW);
    expect(stats.requeued).toBe(1);
    expect(stats.pruned).toBe(1);
    const requeued = store.getEventDelivery(prompt.id, running.eventKey);
    expect(requeued?.status).toBe('queued');
    expect(store.getEventDelivery(prompt.id, oldSettled.eventKey)).toBeUndefined();
  });

  it('cancels only queued deliveries into a settled cancelled row and frees the queue slot', () => {
    const store = makeStore();
    const prompt = createPrompt(store);
    const first = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('c-q1'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    }).delivery;
    const second = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('c-q2'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    }).delivery;
    const running = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('c-r1'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    }).delivery;
    store.updateEventDelivery(running.id, { status: 'running', incrementAttempts: true }, ISO_NOW);
    const done = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('c-d1'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    }).delivery;
    store.updateEventDelivery(done.id, { status: 'done' }, ISO_NOW);
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(3);

    const cancelledAt = '2026-12-24T10:00:01.000Z';
    const one = store.cancelEventDelivery(prompt.id, first.id, cancelledAt);
    expect(one.kind).toBe('cancelled');
    if (one.kind === 'cancelled') {
      expect(one.delivery.status).toBe('cancelled');
      expect(one.delivery.settledAt).toBe(cancelledAt);
      expect(one.delivery.updatedAt).toBe(cancelledAt);
    }
    expect(store.cancelEventDelivery(prompt.id, running.id, ISO_NOW).kind).toBe('not-cancellable');
    expect(store.cancelEventDelivery(prompt.id, done.id, ISO_NOW).kind).toBe('not-cancellable');
    expect(store.cancelEventDelivery(prompt.id, 'sed-missing', ISO_NOW).kind).toBe('not-found');
    // A delivery belongs to its prompt: another prompt cannot cancel it by id.
    const other = createPrompt(store, { name: '另一个事件任务' });
    expect(store.cancelEventDelivery(other.id, second.id, ISO_NOW).kind).toBe('not-found');

    // Cancelled rows leave the pending count and never become due again.
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(2);
    const due = store.listDueEventDeliveries('2026-12-24T11:00:00.000Z');
    expect(due.map(row => row.id)).toEqual([second.id]);

    // Bulk cancel takes the remaining queued row only; the running one stays.
    expect(store.cancelQueuedEventDeliveries(prompt.id, '2026-12-24T10:00:02.000Z')).toBe(1);
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(1);
    expect(store.getEventDelivery(prompt.id, second.eventKey)?.status).toBe('cancelled');
    expect(store.listDueEventDeliveries('2026-12-24T11:00:00.000Z')).toHaveLength(0);

    // The occurrence stays deduped: re-delivering a cancelled event never re-arms it.
    const again = store.enqueueEventDelivery({
      promptId: prompt.id, event: makeEvent('c-q2'), notBefore: ISO_NOW, nowIso: ISO_NOW,
    });
    expect(again.created).toBe(false);
    expect(again.delivery.status).toBe('cancelled');
  });
});

describe('migration 0042 durable queue', () => {
  it('records 0042 and recreates a missing queue table on re-migrate without touching prompts', async () => {
    const file = await freshDbPath();
    const db = openMigrated(file);
    expect(appliedMigrations(db)).toContain(MIGRATION_0042_SCHEDULED_EVENT_QUEUE);
    const store = new SqliteScheduledPromptStore(db);
    const prompt = createPrompt(store);

    // Simulate an older database from before 0042 that has prompt data.
    db.exec('DROP TABLE scheduled_event_deliveries;');
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0042_SCHEDULED_EVENT_QUEUE);
    closeDb(db);

    const reopened = openMigrated(file);
    expect(migrate(reopened)).toBe(false);
    const columns = reopened.prepare(`PRAGMA table_info('scheduled_event_deliveries')`).all() as { name: string }[];
    expect(columns.map(col => col.name)).toContain('event_json');
    const restoredStore = new SqliteScheduledPromptStore(reopened);
    expect(restoredStore.get(prompt.id)?.name).toBe('评审要点');
  });
});

describe('ScheduledEventTrigger durable queue, throttle and restart recovery', () => {
  it('throttles a same-tick burst into staggered not_before slots without parallel firing', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    let nowMs = NOW.getTime();
    const firedIds: string[] = [];
    const fire = vi.fn(async (_p: ScheduledPrompt, ev?: { id?: string }) => {
      firedIds.push(String(ev?.id));
      return { output: `done-${ev?.id}` };
    });
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, minIntervalMs: 10_000, clock: () => new Date(nowMs),
    });

    for (let index = 0; index < 5; index += 1) {
      const result = await trigger.handle(makeEvent(`burst-${index}`));
      if (index === 0) {
        expect(result.fired).toHaveLength(1);
        expect(result.queued).toHaveLength(0);
      } else {
        expect(result.fired).toHaveLength(0);
        expect(result.queued).toHaveLength(1);
      }
    }
    expect(fire).toHaveBeenCalledTimes(1);
    for (let index = 1; index < 5; index += 1) {
      const delivery = store.getEventDelivery(prompt.id, `board.task.review:b-1@burst-${index}`);
      expect(delivery?.notBefore).toBe(new Date(nowMs + index * 10_000).toISOString());
    }

    // Each 10s tick releases exactly one more queued occurrence.
    for (let step = 1; step < 5; step += 1) {
      nowMs += 10_000;
      await trigger.drain();
      expect(fire).toHaveBeenCalledTimes(step + 1);
    }
    expect(firedIds).toEqual([
      'b-1@burst-0', 'b-1@burst-1', 'b-1@burst-2', 'b-1@burst-3', 'b-1@burst-4',
    ]);
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(0);
  });

  it('keeps strict FIFO non-overtaking while head is in busy backoff', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    const guard = new ScheduledFireGuard();
    let nowMs = NOW.getTime();
    const order: string[] = [];
    const fire = vi.fn(async (_p: ScheduledPrompt, ev?: { id?: string }) => {
      order.push(String(ev?.id));
      return { output: 'ok' };
    });
    store.markRunning(prompt.id, { at: '2026-12-24T09:59:00.000Z' });
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, guard,
      minIntervalMs: 0, busyRetryMs: 5_000, clock: () => new Date(nowMs),
    });

    await trigger.handle(makeEvent('fifo-1'));
    await trigger.handle(makeEvent('fifo-2'));
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(2);

    nowMs += 1_000;
    await trigger.drain();
    expect(fire).not.toHaveBeenCalled();

    store.clearRunning(prompt.id);
    nowMs += 4_000;
    await trigger.drain();
    expect(order).toEqual(['b-1@fifo-1', 'b-1@fifo-2']);
    expect(store.listEventDeliveries(prompt.id).map(row => row.status)).toEqual(['done', 'done']);
  });

  it('serializes concurrent handle calls without overlapping runtimes', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    let active = 0;
    let maxActive = 0;
    const fire = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active -= 1;
      return { output: 'ok' };
    });
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, minIntervalMs: 0,
    });

    await Promise.all([
      trigger.handle(makeEvent('conc-1')),
      trigger.handle(makeEvent('conc-2')),
      trigger.handle(makeEvent('conc-3')),
    ]);

    expect(fire).toHaveBeenCalledTimes(3);
    expect(maxActive).toBe(1);
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(0);
  });

  it('explicitly records dropped rows when queue depth cap overflows and never drops silently', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    store.markRunning(prompt.id, { at: ISO_NOW });
    const fire = vi.fn(async () => ({ output: 'never' }));
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, guard: new ScheduledFireGuard(), maxQueuedPerPrompt: 2,
    });

    await trigger.handle(makeEvent('cap-1'));
    await trigger.handle(makeEvent('cap-2'));
    const third = await trigger.handle(makeEvent('cap-3'));

    expect(third.queued).toHaveLength(0);
    expect(third.dropped).toHaveLength(1);
    expect(third.dropped[0]?.reason).toContain('2');
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(2);
    expect(store.listEventDeliveries(prompt.id).map(row => row.status).sort()).toEqual(['dropped', 'queued', 'queued']);
  });

  it('drops a queued delivery when its prompt is disabled before draining', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    store.markRunning(prompt.id, { at: ISO_NOW });
    const fire = vi.fn(async () => ({ output: 'never' }));
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, guard: new ScheduledFireGuard(), busyRetryMs: 0,
    });
    await trigger.handle(makeEvent('disable-1'));
    store.update(prompt.id, { enabled: false }, NOW);
    store.clearRunning(prompt.id);
    await trigger.drain();

    expect(fire).not.toHaveBeenCalled();
    expect(store.listEventDeliveries(prompt.id)[0]?.status).toBe('dropped');
  });

  it('marks a failed runtime run failed and never auto-replays it on later drains', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    const fire = vi.fn(async () => {
      throw new Error('upstream model timeout');
    });
    const trigger = new ScheduledEventTrigger({ store, fire: fire as unknown as ScheduledPromptFire, minIntervalMs: 0 });

    const result = await trigger.handle(makeEvent('fail-1'));
    expect(result.failed).toHaveLength(1);
    await trigger.drain();
    await trigger.drain();

    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.listEventDeliveries(prompt.id)[0]?.status).toBe('failed');
    expect(store.listEventDeliveries(prompt.id)[0]?.attempts).toBe(1);
    expect(store.get(prompt.id)?.lastFiredKey).toBe('board.task.review:b-1@fail-1');
  });

  it('survives a real SQLite close/reopen: queued delivery runs once and a redelivered key stays deduped', async () => {
    const file = await freshDbPath();
    const db1 = openMigrated(file);
    const store1 = new SqliteScheduledPromptStore(db1);
    const prompt = createPrompt(store1);
    store1.markRunning(prompt.id, { at: ISO_NOW });
    const busyTrigger = new ScheduledEventTrigger({
      store: store1, fire: (async () => ({ output: 'unused' })) as ScheduledPromptFire,
      guard: new ScheduledFireGuard(), busyRetryMs: 0,
    });
    const event = makeEvent('restart-q', { summary: '重启前排队的事件摘要', details: { 关键: '保真载荷' } });
    const before = await busyTrigger.handle(event);
    expect(before.queued).toHaveLength(1);
    closeDb(db1);

    const db2 = openMigrated(file);
    expect(db2.prepare('SELECT COUNT(*) AS c FROM scheduled_event_deliveries').get()).toEqual({ c: 1 });
    const store2 = new SqliteScheduledPromptStore(db2);
    store2.reconcileInterruptedRuns();
    store2.reconcileEventDeliveries(ISO_NOW);
    store2.clearRunning(prompt.id);

    const fire = vi.fn(async (_p: ScheduledPrompt, _ev?: ScheduledEvent) => ({ output: '重启后补跑成功' }));
    const trigger2 = new ScheduledEventTrigger({ store: store2, fire: fire as unknown as ScheduledPromptFire });
    await trigger2.drain();

    expect(fire).toHaveBeenCalledTimes(1);
    const deliveredEvent = fire.mock.calls[0]?.[1] as ScheduledEvent | undefined;
    expect(deliveredEvent?.summary).toBe('重启前排队的事件摘要');
    expect(deliveredEvent?.details).toEqual({ 关键: '保真载荷' });
    expect(store2.listEventDeliveries(prompt.id)[0]?.status).toBe('done');

    const replay = await trigger2.handle(event);
    expect(replay.skipped).toHaveLength(1);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(store2.listRuns(prompt.id)).toHaveLength(1);
  });

  it('crash mid-run (delivery running + run running): restart aligns failed(interrupted) and does NOT re-run runtime', async () => {
    const file = await freshDbPath();
    const db1 = openMigrated(file);
    const store1 = new SqliteScheduledPromptStore(db1);
    const prompt = createPrompt(store1);
    const event = makeEvent('crash-mid');
    const key = `board.task.review:${event.id}`;
    store1.enqueueEventDelivery({ promptId: prompt.id, event, notBefore: ISO_NOW, nowIso: ISO_NOW });
    const delivery = store1.getEventDelivery(prompt.id, key)!;
    store1.updateEventDelivery(delivery.id, { status: 'running', incrementAttempts: true }, ISO_NOW);
    store1.recordRun({ promptId: prompt.id, firedAt: event.at, windowKey: key, status: 'running', trigger: 'event' });
    store1.markRunning(prompt.id, { at: event.at });
    closeDb(db1);

    const db2 = openMigrated(file);
    const store2 = new SqliteScheduledPromptStore(db2);
    // Exact serve.ts boot order: runs first, queue second.
    expect(store2.reconcileInterruptedRuns()).toBe(1);
    expect(store2.reconcileEventDeliveries(ISO_NOW).requeued).toBe(1);

    const fire = vi.fn(async () => ({ output: 'SHOULD NOT RUN' }));
    const trigger = new ScheduledEventTrigger({ store: store2, fire: fire as unknown as ScheduledPromptFire });
    await trigger.drain();

    expect(fire).not.toHaveBeenCalled();
    const aligned = store2.getEventDelivery(prompt.id, key);
    expect(aligned?.status).toBe('failed');
    expect(aligned?.attempts).toBe(1);
    const run = store2.findRunByWindowKey(prompt.id, key);
    expect(run?.status).toBe('failed');
    expect(run?.failureKind).toBe('interrupted');
    expect(store2.get(prompt.id)?.runningSince).toBeUndefined();
  });

  it('crash after run finished before delivery settled: aligns delivery to done without re-running runtime', async () => {
    const file = await freshDbPath();
    const db1 = openMigrated(file);
    const store1 = new SqliteScheduledPromptStore(db1);
    const prompt = createPrompt(store1);
    const event = makeEvent('crash-after-done');
    const key = `board.task.review:${event.id}`;
    store1.enqueueEventDelivery({ promptId: prompt.id, event, notBefore: ISO_NOW, nowIso: ISO_NOW });
    const delivery = store1.getEventDelivery(prompt.id, key)!;
    store1.updateEventDelivery(delivery.id, { status: 'running', incrementAttempts: true }, ISO_NOW);
    const run = store1.recordRun({ promptId: prompt.id, firedAt: event.at, windowKey: key, status: 'running', trigger: 'event' });
    store1.finishRun(run.id, { status: 'done', output: '已经写好的答案' });
    // Process died here: delivery still running in table, lastFiredKey not yet written.
    closeDb(db1);

    const db2 = openMigrated(file);
    const store2 = new SqliteScheduledPromptStore(db2);
    store2.reconcileInterruptedRuns();
    store2.reconcileEventDeliveries(ISO_NOW);

    const fire = vi.fn(async () => ({ output: 'SHOULD NOT RUN' }));
    const trigger = new ScheduledEventTrigger({ store: store2, fire: fire as unknown as ScheduledPromptFire });
    await trigger.drain();

    expect(fire).not.toHaveBeenCalled();
    expect(store2.getEventDelivery(prompt.id, key)?.status).toBe('done');
    expect(store2.getEventDelivery(prompt.id, key)?.attempts).toBe(1);
    expect(store2.listRuns(prompt.id)[0]?.output).toBe('已经写好的答案');
  });

  it('skips a cancelled queue head and lets the next queued delivery proceed', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    let nowMs = NOW.getTime();
    const fired: string[] = [];
    const fire = vi.fn(async (_p: ScheduledPrompt, ev?: { id?: string }) => {
      fired.push(String(ev?.id));
      return { output: 'ok' };
    });
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, minIntervalMs: 10_000, clock: () => new Date(nowMs),
    });

    await trigger.handle(makeEvent('c0'));
    await trigger.handle(makeEvent('c1'));
    await trigger.handle(makeEvent('c2'));
    expect(fired).toEqual(['b-1@c0']);
    const second = store.getEventDelivery(prompt.id, 'board.task.review:b-1@c1');
    expect(second?.status).toBe('queued');
    expect(store.cancelEventDelivery(prompt.id, second!.id, new Date(nowMs).toISOString()).kind).toBe('cancelled');

    // At the first slot the cancelled head is skipped instead of fired; the
    // next delivery keeps the not_before it was enqueued with and waits its turn.
    nowMs += 10_000;
    await trigger.drain();
    expect(fired).toEqual(['b-1@c0']);
    expect(store.getEventDelivery(prompt.id, 'board.task.review:b-1@c1')?.status).toBe('cancelled');

    nowMs += 10_000;
    await trigger.drain();
    expect(fired).toEqual(['b-1@c0', 'b-1@c2']);
    expect(store.getEventDelivery(prompt.id, 'board.task.review:b-1@c2')?.status).toBe('done');

    // The cancelled occurrence stays deduped: re-delivering the event key does
    // not re-arm the cancelled row (and must not report it as queued).
    const replay = await trigger.handle(makeEvent('c1'));
    expect(replay.skipped).toHaveLength(1);
    expect(replay.queued).toHaveLength(0);
    expect(replay.fired).toHaveLength(0);
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it('start/stop manage one interval timer idempotently and timer tick drives drain', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createPrompt(store);
    let nowMs = NOW.getTime();
    const fire = vi.fn(async () => ({ output: 'timer fired' }));
    let scheduled: (() => void) | undefined;
    const handle = { unref: vi.fn() } as unknown as ReturnType<typeof setInterval>;
    const setIntervalFn = vi.fn((fn: () => void, _ms: number) => {
      scheduled = fn;
      return handle;
    });
    const clearIntervalFn = vi.fn();

    store.markRunning(prompt.id, { at: ISO_NOW });
    const trigger = new ScheduledEventTrigger({
      store, fire: fire as unknown as ScheduledPromptFire, guard: new ScheduledFireGuard(),
      busyRetryMs: 0, setIntervalFn, clearIntervalFn, clock: () => new Date(nowMs),
    });

    trigger.start();
    trigger.start();
    expect(setIntervalFn).toHaveBeenCalledTimes(1);
    expect(handle.unref).toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();

    await trigger.handle(makeEvent('timer-evt'));
    expect(fire).not.toHaveBeenCalled();
    store.clearRunning(prompt.id);
    nowMs += 1_000;
    scheduled?.();
    await vi.waitFor(() => expect(fire).toHaveBeenCalledTimes(1));

    trigger.stop();
    trigger.stop();
    expect(clearIntervalFn).toHaveBeenCalledTimes(1);
    expect(clearIntervalFn).toHaveBeenCalledWith(handle);
  });
});
