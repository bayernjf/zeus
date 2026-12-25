import { describe, expect, it } from 'vitest';
import { migrate, openSqlite } from './index.js';
import {
  DEFAULT_PROMPT_RUN_KEEP,
  MemoryScheduledPromptStore,
  SqliteScheduledPromptStore,
} from './sqlite-scheduled-prompt-store.js';
import type { CreateScheduledPromptInput } from '../org/scheduled-prompts.js';

/** Same store backed by a real schema, so the SQL paths are not untested. */
function sqliteStore(options: { keepRuns?: number } = {}): SqliteScheduledPromptStore {
  const db = openSqlite(':memory:');
  migrate(db);
  return new SqliteScheduledPromptStore(db, options);
}

const input: CreateScheduledPromptInput = {
  organizationId: 'org:test',
  name: '每日英语单词',
  prompt: '列出十个职场英语单词',
  assignee: 'agent:tst1',
  hourLocal: 20,
  minuteLocal: 0,
  timezone: 'Asia/Shanghai',
};

describe('scheduled prompt run bookkeeping', () => {
  it('markFired moves the window key forward', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.markFired(created.id, { key: '2026-12-15T20:00', at: '2026-12-15T12:00:00Z', cardId: 'b-1' });
    const after = store.get(created.id);
    expect(after?.lastFiredKey).toBe('2026-12-15T20:00');
    expect(after?.lastCardId).toBe('b-1');
  });

  it('recordManualRun shows the card without consuming the window', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.recordManualRun(created.id, { at: '2026-12-15T09:00:00Z', cardId: 'b-2' });
    const after = store.get(created.id);
    expect(after?.lastCardId).toBe('b-2');
    expect(after?.lastFiredAt).toBe('2026-12-15T09:00:00Z');
    // The scheduled window is still available.
    expect(after?.lastFiredKey).toBeUndefined();
  });

  it('recordManualRun clears a previous error on success', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.recordManualRun(created.id, { at: '2026-12-15T09:00:00Z', error: 'boom' });
    expect(store.get(created.id)?.lastError).toBe('boom');
    store.recordManualRun(created.id, { at: '2026-12-15T09:05:00Z', cardId: 'b-3' });
    expect(store.get(created.id)?.lastError).toBeUndefined();
  });
});
describe('scheduled prompt run history', () => {
  it('keeps runs newest-first and scoped to one prompt', () => {
    const store = new MemoryScheduledPromptStore();
    const a = store.create(input, new Date('2026-12-01T00:00:00Z'));
    const b = store.create({ ...input, name: '第二份' }, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({ promptId: a.id, firedAt: '2026-12-15T12:00:00Z', windowKey: '2026-12-15T20:00', cardId: 'b-1', trigger: 'schedule' });
    store.recordRun({ promptId: a.id, firedAt: '2026-12-15T13:00:00Z', cardId: 'b-2', trigger: 'manual' });
    store.recordRun({ promptId: b.id, firedAt: '2026-12-15T14:00:00Z', cardId: 'b-3', trigger: 'manual' });
    const runs = store.listRuns(a.id);
    expect(runs).toHaveLength(2);
    expect(runs.map(run => run.cardId)).toEqual(['b-2', 'b-1']);
    expect(runs[0]?.trigger).toBe('manual');
    expect(runs[1]?.trigger).toBe('schedule');
  });

  it('keeps failures in the history with no card', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({ promptId: created.id, firedAt: '2026-12-15T12:00:00Z', windowKey: '2026-12-15T20:00', error: 'unknown agent', trigger: 'schedule' });
    const [run] = store.listRuns(created.id);
    expect(run?.error).toBe('unknown agent');
    expect(run?.cardId).toBeUndefined();
  });

  it('honours the limit', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    for (let i = 0; i < 5; i += 1) {
      store.recordRun({ promptId: created.id, firedAt: `2026-12-15T1${i}:00:00Z`, trigger: 'schedule' });
    }
    expect(store.listRuns(created.id, 2)).toHaveLength(2);
  });
});

describe('run history has a floor and a ceiling', () => {
  it('deleting a prompt takes its runs with it (both stores)', () => {
    const memory = new MemoryScheduledPromptStore();
    const sqlite = sqliteStore();
    for (const store of [memory, sqlite]) {
      const kept = store.create(input, new Date('2026-12-01T00:00:00Z'));
      const doomed = store.create({ ...input, name: '要被删的' }, new Date('2026-12-01T00:00:00Z'));
      store.recordRun({ promptId: kept.id, firedAt: '2026-12-15T12:00:00Z', trigger: 'schedule' });
      store.recordRun({ promptId: doomed.id, firedAt: '2026-12-15T12:00:00Z', trigger: 'schedule' });

      expect(store.delete(doomed.id)).toBe(true);
      // A run without its prompt is unreachable from the page, which lists runs
      // one prompt at a time; leaving it is a table that only grows.
      expect(store.listRuns(doomed.id)).toEqual([]);
      expect(store.listRuns(kept.id)).toHaveLength(1);
    }
  });

  it('trims the oldest runs past the keep limit, newest survive', () => {
    const store = sqliteStore({ keepRuns: 3 });
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    for (let i = 0; i < 6; i += 1) {
      store.recordRun({ promptId: created.id, firedAt: `2026-12-15T1${i}:00:00Z`, trigger: 'schedule' });
    }
    const runs = store.listRuns(created.id, 50);
    expect(runs).toHaveLength(3);
    expect(runs.map((run) => run.firedAt)).toEqual([
      '2026-12-15T15:00:00Z',
      '2026-12-15T14:00:00Z',
      '2026-12-15T13:00:00Z',
    ]);
  });

  it('trims per prompt: one chatty prompt must not evict another history', () => {
    const store = sqliteStore({ keepRuns: 2 });
    const quiet = store.create(input, new Date('2026-12-01T00:00:00Z'));
    const chatty = store.create({ ...input, name: '话多的' }, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({ promptId: quiet.id, firedAt: '2026-12-15T09:00:00Z', trigger: 'schedule' });
    for (let i = 0; i < 5; i += 1) {
      store.recordRun({ promptId: chatty.id, firedAt: `2026-12-15T1${i}:00:00Z`, trigger: 'schedule' });
    }
    expect(store.listRuns(quiet.id)).toHaveLength(1);
    expect(store.listRuns(chatty.id)).toHaveLength(2);
  });

  it('sweeps runs whose prompt is gone (damage from before the cascade)', () => {
    const memory = new MemoryScheduledPromptStore();
    const sqlite = sqliteStore();
    for (const store of [memory, sqlite]) {
      const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
      store.recordRun({ promptId: created.id, firedAt: '2026-12-15T12:00:00Z', trigger: 'schedule' });
      // Simulate an orphan written by a build that deleted prompts without
      // touching runs: record under an id no prompt owns.
      store.recordRun({ promptId: 'sp-already-deleted', firedAt: '2026-12-15T12:00:00Z', trigger: 'schedule' });

      expect(store.deleteOrphans()).toBe(1);
      expect(store.listRuns(created.id)).toHaveLength(1);
      // Idempotent: a second sweep finds nothing.
      expect(store.deleteOrphans()).toBe(0);
    }
  });

  it('defaults to a limit that is a leak stopper, not a budget', () => {
    expect(DEFAULT_PROMPT_RUN_KEEP).toBe(200);
  });
});


describe('group, tags and holiday flag round-trip (P4-05 ③⑤)', () => {
  it('stores them in both stores and lets a patch clear them', () => {
    for (const store of [new MemoryScheduledPromptStore(), sqliteStore()]) {
      const created = store.create(
        { ...input, group: ' 学习 ', tags: ['英语', ' 每日 ', '英语', ''], skipHolidays: true },
        new Date('2026-12-01T00:00:00Z'),
      );
      expect(created.group).toBe('学习');
      expect(created.tags).toEqual(['英语', '每日']);
      expect(created.skipHolidays).toBe(true);

      const read = store.get(created.id);
      expect(read?.group).toBe('学习');
      expect(read?.tags).toEqual(['英语', '每日']);
      expect(read?.skipHolidays).toBe(true);

      // Omitting the fields keeps them; an unchanged patch must not wipe them.
      const kept = store.update(created.id, { name: '改名' }, new Date('2026-12-02T00:00:00Z'));
      expect(kept.group).toBe('学习');
      expect(kept.tags).toEqual(['英语', '每日']);
      expect(kept.skipHolidays).toBe(true);

      const cleared = store.update(
        created.id,
        { group: '', tags: [], skipHolidays: false },
        new Date('2026-12-03T00:00:00Z'),
      );
      expect(cleared.group).toBeUndefined();
      expect(cleared.tags).toBeUndefined();
      expect(cleared.skipHolidays).toBeUndefined();
      const reopened = store.get(created.id);
      expect(reopened?.group).toBeUndefined();
      expect(reopened?.tags).toBeUndefined();
      expect(reopened?.skipHolidays).toBeUndefined();
    }
  });
});

describe('trigger model v2 persistence', () => {
  const eventInput: CreateScheduledPromptInput = {
    organizationId: 'org:test',
    name: '评审要点',
    prompt: '写一份这张卡的评审要点',
    triggerKind: 'event',
    eventName: 'board.task.review',
  };

  it('round-trips the trigger kind and the event name through SQLite', () => {
    const store = sqliteStore();
    const created = store.create(eventInput, new Date('2026-12-01T00:00:00Z'));
    expect(created.triggerKind).toBe('event');
    expect(created.eventName).toBe('board.task.review');

    const read = store.get(created.id);
    expect(read?.triggerKind).toBe('event');
    expect(read?.eventName).toBe('board.task.review');
  });

  it('keeps old rows on the wall clock', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    expect(store.get(created.id)?.triggerKind).toBe('schedule');
    expect(store.get(created.id)?.eventName).toBeUndefined();
  });

  it('switches the trigger type and moves the event name with it', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));

    const toEvent = store.update(
      created.id,
      { triggerKind: 'event', eventName: 'board.task.review' },
      new Date('2026-12-02T00:00:00Z'),
    );
    expect(toEvent.triggerKind).toBe('event');
    expect(toEvent.eventName).toBe('board.task.review');
    expect(store.get(created.id)?.eventName).toBe('board.task.review');

    // Back to the clock: the event name is dropped, the time is kept.
    const toSchedule = store.update(
      created.id,
      { triggerKind: 'schedule', eventName: null },
      new Date('2026-12-03T00:00:00Z'),
    );
    expect(toSchedule.triggerKind).toBe('schedule');
    expect(toSchedule.eventName).toBeUndefined();
    expect(toSchedule.hourLocal).toBe(20);
    expect(store.get(created.id)?.eventName).toBeUndefined();
  });

  it('refuses to turn a prompt into an event prompt without an event', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    expect(() =>
      store.update(created.id, { triggerKind: 'event' }, new Date('2026-12-02T00:00:00Z')),
    ).toThrow(/eventName is required/);
  });

  it('records a run that came from an event', () => {
    const store = sqliteStore();
    const created = store.create(eventInput, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T10:00:00.000Z',
      windowKey: 'board.task.review:b-1@2026-12-24T10:00:00.000Z',
      output: '要点：改动集中在鉴权路径',
      runtime: 'doubao',
      trigger: 'event',
    });
    const runs = store.listRuns(created.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe('event');
    expect(runs[0]?.output).toContain('鉴权');
  });
});

describe('run lifecycle (P4-23)', () => {
  it('writes a running row and settles it with the answer', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));

    const run = store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T02:32:11.095Z',
      windowKey: '2026-12-24T20:00',
      status: 'running',
      trigger: 'schedule',
    });
    store.markRunning(created.id, { at: '2026-12-24T02:32:11.095Z' });

    // The run is visible while it works, and the prompt says so.
    expect(store.listRuns(created.id)[0]?.status).toBe('running');
    expect(store.get(created.id)?.runningSince).toBe('2026-12-24T02:32:11.095Z');

    store.finishRun(run.id, { status: 'done', output: '答案', runtime: 'doubao', durationMs: 4300 });
    store.clearRunning(created.id);

    const settled = store.listRuns(created.id)[0];
    expect(settled?.status).toBe('done');
    expect(settled?.output).toBe('答案');
    expect(settled?.durationMs).toBe(4300);
    expect(store.get(created.id)?.runningSince).toBeUndefined();
  });

  it('settles a failed run with its class', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    const run = store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T02:32:11.095Z',
      status: 'running',
      trigger: 'schedule',
    });

    store.finishRun(run.id, { status: 'failed', error: 'runtime "doubao" timed out after 600s', failureKind: 'timeout' });

    const settled = store.listRuns(created.id)[0];
    expect(settled?.status).toBe('failed');
    expect(settled?.failureKind).toBe('timeout');
    expect(settled?.error).toContain('timed out');
  });

  it('turns runs left running by a dead process into interrupted failures', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T02:32:11.095Z',
      status: 'running',
      trigger: 'schedule',
    });
    store.markRunning(created.id, { at: '2026-12-24T02:32:11.095Z' });

    const reconciled = store.reconcileInterruptedRuns();

    expect(reconciled).toBe(1);
    const settled = store.listRuns(created.id)[0];
    expect(settled?.status).toBe('failed');
    expect(settled?.failureKind).toBe('interrupted');
    expect(store.get(created.id)?.runningSince).toBeUndefined();
    // A second boot finds nothing left to reconcile.
    expect(store.reconcileInterruptedRuns()).toBe(0);
  });

  it('keeps old rows on the finished side of the lifecycle', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-01T12:00:00.000Z',
      trigger: 'schedule',
    });
    expect(store.listRuns(created.id)[0]?.status).toBe('done');
  });

  it('keeps a patch from clearing an in-flight fire', () => {
    const store = sqliteStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    store.markRunning(created.id, { at: '2026-12-24T02:32:11.095Z' });
    const updated = store.update(created.id, { name: '改名' }, new Date('2026-12-24T02:33:00.000Z'));
    expect(updated.runningSince).toBe('2026-12-24T02:32:11.095Z');
  });

  it('does the same in the in-memory store', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(input, new Date('2026-12-01T00:00:00Z'));
    const run = store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T02:32:11.095Z',
      status: 'running',
      trigger: 'event',
    });
    store.markRunning(created.id, { at: '2026-12-24T02:32:11.095Z' });
    expect(store.listRuns(created.id)[0]?.status).toBe('running');

    store.finishRun(run.id, { status: 'done', output: '答案' });
    store.clearRunning(created.id);
    expect(store.listRuns(created.id)[0]?.status).toBe('done');
    expect(store.listRuns(created.id)[0]?.output).toBe('答案');
    expect(store.get(created.id)?.runningSince).toBeUndefined();

    store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T03:00:00.000Z',
      status: 'running',
      trigger: 'event',
    });
    expect(store.reconcileInterruptedRuns()).toBe(1);
    expect(store.listRuns(created.id)[0]?.failureKind).toBe('interrupted');
  });
});

describe('inbound webhook persistence (P4-27)', () => {
  const webhookInput: CreateScheduledPromptInput = {
    organizationId: 'org:test',
    name: '部署通知',
    prompt: '总结这次请求',
    triggerKind: 'webhook',
  };

  it('round-trips the webhook trigger kind and a webhook run', () => {
    for (const store of [new MemoryScheduledPromptStore(), sqliteStore()]) {
      const created = store.create(webhookInput, new Date('2026-12-01T00:00:00Z'));
      expect(created.triggerKind).toBe('webhook');
      expect(created.eventName).toBeUndefined();
      expect(created.hourLocal).toBe(0);
      expect(created.minuteLocal).toBe(0);
      expect(store.get(created.id)?.triggerKind).toBe('webhook');

      const run = store.recordRun({
        promptId: created.id,
        firedAt: '2026-12-24T10:00:00.000Z',
        windowKey: 'webhook:Evt-1',
        status: 'running',
        trigger: 'webhook',
      });
      expect(store.findRunByWindowKey(created.id, 'webhook:Evt-1')?.id).toBe(run.id);
      expect(store.findRunByWindowKey(created.id, 'webhook:missing')).toBeUndefined();
      expect(store.listRuns(created.id)[0]?.trigger).toBe('webhook');
    }
  });

  it('enforces one webhook run per prompt and key in SQLite', () => {
    const store = sqliteStore();
    const created = store.create(webhookInput, new Date('2026-12-01T00:00:00Z'));
    store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T10:00:00.000Z',
      windowKey: 'webhook:Evt-1',
      status: 'running',
      trigger: 'webhook',
    });
    expect(() => store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T10:01:00.000Z',
      windowKey: 'webhook:Evt-1',
      status: 'running',
      trigger: 'webhook',
    })).toThrow();
    // A different key on the same prompt is still allowed.
    expect(() => store.recordRun({
      promptId: created.id,
      firedAt: '2026-12-24T10:02:00.000Z',
      windowKey: 'webhook:Evt-2',
      status: 'running',
      trigger: 'webhook',
    })).not.toThrow();
    expect(store.listRuns(created.id)).toHaveLength(2);
  });
});

describe('monthly schedule persistence (6.7)', () => {
  it('round-trips dayOfMonth in both stores and lets a patch clear or replace it', () => {
    for (const store of [new MemoryScheduledPromptStore(), sqliteStore()]) {
      const created = store.create({ ...input, dayOfMonth: 15 }, new Date('2026-12-01T00:00:00Z'));
      expect(created.dayOfMonth).toBe(15);
      expect(store.get(created.id)?.dayOfMonth).toBe(15);

      // A patch that leaves dayOfMonth alone keeps it.
      expect(store.update(created.id, { name: '改名' }, new Date('2026-12-02T00:00:00Z')).dayOfMonth).toBe(15);

      // The two day rules are mutually exclusive; moving between them has to
      // clear the old one in the same patch.
      expect(() => store.update(created.id, { weekdays: [1] }, new Date('2026-12-03T00:00:00Z'))).toThrow(/cannot be combined/);
      const weekly = store.update(created.id, { dayOfMonth: null, weekdays: [1] }, new Date('2026-12-03T00:00:00Z'));
      expect(weekly.dayOfMonth).toBeUndefined();
      expect(weekly.weekdays).toEqual([1]);
      expect(store.get(created.id)?.dayOfMonth).toBeUndefined();

      expect(() => store.update(created.id, { dayOfMonth: 20 }, new Date('2026-12-04T00:00:00Z'))).toThrow(/cannot be combined/);
      const back = store.update(created.id, { dayOfMonth: 20, weekdays: [] }, new Date('2026-12-04T00:00:00Z'));
      expect(back.dayOfMonth).toBe(20);
      expect(back.weekdays).toBeUndefined();
      expect(store.get(created.id)?.dayOfMonth).toBe(20);
    }
  });
});

describe('interval schedule persistence (6.8)', () => {
  it('round-trips intervalMinutes in both stores and clears it when switching rules', () => {
    for (const store of [new MemoryScheduledPromptStore(), sqliteStore()]) {
      const created = store.create({ ...input, intervalMinutes: 30 }, new Date('2026-12-01T00:00:00Z'));
      expect(created.intervalMinutes).toBe(30);
      expect(store.get(created.id)?.intervalMinutes).toBe(30);

      expect(() => store.update(created.id, { weekdays: [1] }, new Date('2026-12-02T00:00:00Z'))).toThrow(/cannot be combined/);
      const weekly = store.update(created.id, { intervalMinutes: null, weekdays: [1] }, new Date('2026-12-02T00:00:00Z'));
      expect(weekly.intervalMinutes).toBeUndefined();
      expect(weekly.weekdays).toEqual([1]);
      expect(store.get(created.id)?.intervalMinutes).toBeUndefined();

      const back = store.update(created.id, { intervalMinutes: 60, weekdays: [] }, new Date('2026-12-03T00:00:00Z'));
      expect(back.intervalMinutes).toBe(60);
      expect(back.weekdays).toBeUndefined();
      expect(store.get(created.id)?.intervalMinutes).toBe(60);
    }
  });
});

describe('cron schedule persistence (6.9)', () => {
  it('round-trips cronExpression in both stores and keeps it exclusive', () => {
    for (const store of [new MemoryScheduledPromptStore(), sqliteStore()]) {
      const created = store.create({ ...input, cronExpression: '0 9 * * 1-5' }, new Date('2026-12-01T00:00:00Z'));
      expect(created.cronExpression).toBe('0 9 * * 1-5');
      expect(store.get(created.id)?.cronExpression).toBe('0 9 * * 1-5');

      expect(() => store.update(created.id, { weekdays: [1] }, new Date('2026-12-02T00:00:00Z'))).toThrow(/cannot be combined/);
      const weekly = store.update(created.id, { cronExpression: null, weekdays: [1] }, new Date('2026-12-02T00:00:00Z'));
      expect(weekly.cronExpression).toBeUndefined();
      expect(weekly.weekdays).toEqual([1]);
      expect(store.get(created.id)?.cronExpression).toBeUndefined();

      const back = store.update(created.id, { cronExpression: '30 8 * * *', weekdays: [] }, new Date('2026-12-03T00:00:00Z'));
      expect(back.cronExpression).toBe('30 8 * * *');
      expect(back.weekdays).toBeUndefined();
      expect(store.get(created.id)?.cronExpression).toBe('30 8 * * *');
    }
  });
});
