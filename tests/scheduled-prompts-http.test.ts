import { describe, expect, it, vi } from 'vitest';
import { MemoryScheduledPromptStore } from '../src/core/persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledFireGuard } from '../src/core/org/scheduled-fire-guard.js';
import {
  cancelQueuedScheduledEventDeliveriesRoute,
  cancelScheduledEventDeliveryRoute,
  createScheduledPromptRoute,
  exportScheduledPromptRunRoute,
  listScheduledPromptRunsRoute,
  listScheduledPromptsRoute,
  parseScheduledPromptTextRoute,
  patchScheduledPromptRoute,
  runScheduledPromptRoute,
} from '../src/http/scheduled-prompts-v1.js';

function seed() {
  const store = new MemoryScheduledPromptStore();
  const prompt = store.create(
    {
      organizationId: 'org:test',
      name: '每日英语单词',
      prompt: '列出十个计算机行业职场英语单词并给例句',
      runtime: 'doubao',
      hourLocal: 20,
      minuteLocal: 0,
      timezone: 'Asia/Shanghai',
    },
    new Date('2026-12-01T00:00:00Z'),
  );
  return { store, prompt };
}

/** The handler only needs params/body and code/send; no socket required. */
function fakeReply() {
  const state: { status: number; payload: unknown; headers: Record<string, string> } = {
    status: 200,
    payload: undefined,
    headers: {},
  };
  const reply = {
    code(status: number) {
      state.status = status;
      return reply;
    },
    header(name: string, value: string) {
      state.headers[name] = value;
      return reply;
    },
    send(payload: unknown) {
      state.payload = payload;
      return reply;
    },
  };
  return { reply, state };
}

function request(body: unknown, id: string) {
  return { params: { id }, body } as never;
}

describe('POST /api/v1/scheduled-prompts/:id/run', () => {
  it('answers 202 immediately and records the run when the runtime finishes', async () => {
    const { store, prompt } = seed();
    let finish: ((value: { output: string; runtime: string; durationMs: number }) => void) | undefined;
    const fire = vi.fn(
      () =>
        new Promise<{ output: string; runtime: string; durationMs: number }>(resolve => {
          finish = resolve;
        }),
    );
    const { reply, state } = fakeReply();

    const returned = await runScheduledPromptRoute(
      { store, fire, defaultOrganizationId: 'org:test' },
      request({}, prompt.id),
      reply as never,
    );

    // The response does not wait for the runtime: that is the point of the change.
    expect(fire).toHaveBeenCalledTimes(1);
    expect(state.status).toBe(202);
    expect(state.payload).toEqual({ id: prompt.id, firedAt: expect.any(String), pending: true });
    // The run row goes down before the runtime answers: the console shows
    // "running" instead of an empty history for the next minute.
    expect(store.listRuns(prompt.id)).toHaveLength(1);
    expect(store.listRuns(prompt.id)[0]?.status).toBe('running');
    expect(store.get(prompt.id)?.runningSince).toBeTruthy();
    expect(returned).toBe(reply);

    finish?.({ output: '1. deploy — 部署', runtime: 'doubao', durationMs: 900 });
    await vi.waitFor(() => expect(store.listRuns(prompt.id)[0]?.status).toBe('done'));
    expect(store.listRuns(prompt.id)[0]?.output).toBe('1. deploy — 部署');
    expect(store.listRuns(prompt.id)[0]?.trigger).toBe('manual');
    expect(store.get(prompt.id)?.runningSince).toBeUndefined();
  });

  it('keeps the old synchronous shape for callers that pass wait:true', async () => {
    const { store, prompt } = seed();
    const fire = vi.fn(async () => ({ output: 'answer', runtime: 'doubao', durationMs: 10 }));
    const { reply, state } = fakeReply();

    await runScheduledPromptRoute(
      { store, fire, defaultOrganizationId: 'org:test' },
      request({ wait: true }, prompt.id),
      reply as never,
    );

    expect(state.status).toBe(202);
    const payload = state.payload as { run: { output: string } };
    expect(payload.run.output).toBe('answer');
  });

  it('reports a runtime failure as 400 only when the caller waited', async () => {
    const { store, prompt } = seed();
    const fire = vi.fn(async () => {
      throw new Error('runtime "doubao" exited 1: quota exhausted');
    });
    const { reply, state } = fakeReply();

    await runScheduledPromptRoute(
      { store, fire, defaultOrganizationId: 'org:test' },
      request({ wait: true }, prompt.id),
      reply as never,
    );

    expect(state.status).toBe(400);
    expect((state.payload as { code: string }).code).toBe('SCHEDULED_PROMPT_FIRE_FAILED');
    // The failure is still a run row, so the history explains what happened.
    expect(store.listRuns(prompt.id)[0]?.error).toContain('quota exhausted');
  });

  it('hands a settled manual run to onRunSettled; a throwing hook never flips the result (6.10)', async () => {
    const { store, prompt } = seed();
    const seen: Array<{ status: string; trigger: string }> = [];
    const fire = vi.fn(() => Promise.resolve({ output: 'answer', runtime: 'doubao', durationMs: 10 }));
    const { reply } = fakeReply();
    await runScheduledPromptRoute(
      {
        store,
        fire,
        defaultOrganizationId: 'org:test',
        onRunSettled: (_prompt, run) => seen.push({ status: run.status, trigger: run.trigger }),
      },
      request({ wait: true }, prompt.id),
      reply as never,
    );
    expect(seen).toEqual([{ status: 'done', trigger: 'manual' }]);

    const fail = seed();
    const failed: Array<{ status: string; failureKind?: string | undefined }> = [];
    const { reply: failReply } = fakeReply();
    await runScheduledPromptRoute(
      {
        store: fail.store,
        fire: vi.fn(() => Promise.reject(new Error('runtime "doubao" exited 1: quota exhausted'))),
        defaultOrganizationId: 'org:test',
        onRunSettled: (_prompt, run) => failed.push({ status: run.status, failureKind: run.failureKind }),
      },
      request({ wait: true }, fail.prompt.id),
      failReply as never,
    );
    expect(failed).toEqual([{ status: 'failed', failureKind: 'rate_limit' }]);

    const broken = seed();
    const { reply: brokenReply, state: brokenState } = fakeReply();
    await runScheduledPromptRoute(
      {
        store: broken.store,
        fire: vi.fn(() => Promise.resolve({ output: 'answer' })),
        defaultOrganizationId: 'org:test',
        onRunSettled: () => {
          throw new Error('notifier exploded');
        },
      },
      request({ wait: true }, broken.prompt.id),
      brokenReply as never,
    );
    expect(brokenState.status).toBe(202);
  });

  it('404s an unknown prompt without firing anything', async () => {
    const { store } = seed();
    const fire = vi.fn(async () => ({ output: 'x' }));
    const { reply, state } = fakeReply();

    await runScheduledPromptRoute(
      { store, fire, defaultOrganizationId: 'org:test' },
      request({}, 'sp-nope'),
      reply as never,
    );

    expect(state.status).toBe(404);
    expect(fire).not.toHaveBeenCalled();
  });
});

describe('scheduled prompt editor fields (P4-05 ③⑤)', () => {
  it('creates a prompt with group, tags and skipHolidays', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      {
        params: {},
        body: {
          name: '英语单词',
          prompt: '列出十个单词',
          runtime: 'doubao',
          hourLocal: 9,
          minuteLocal: 0,
          timezone: 'Asia/Shanghai',
          weekdays: [1, 2, 3, 4, 5],
          group: ' 学习 ',
          tags: ['英语', '每日', '英语'],
          skipHolidays: true,
        },
      } as never,
      reply as never,
    );
    expect(state.status).toBe(201);
    const created = state.payload as {
      group?: string; tags?: string[]; skipHolidays?: boolean; weekdays?: number[]; runtime?: string;
    };
    expect(created.runtime).toBe('doubao');
    expect(created.group).toBe('学习');
    expect(created.tags).toEqual(['英语', '每日']);
    expect(created.skipHolidays).toBe(true);
    expect(created.weekdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('returns timezone and skipHolidays from the one-sentence parser', () => {
    const { reply, state } = fakeReply();
    parseScheduledPromptTextRoute(
      {} as never,
      { body: { text: '工作日纽约时间早上 9:00' } } as never,
      reply as never,
    );
    expect(state.payload).toMatchObject({
      hourLocal: 9,
      minuteLocal: 0,
      weekdays: [1, 2, 3, 4, 5],
      timezone: 'America/New_York',
      skipHolidays: true,
    });
  });
});

describe('scheduled prompt trigger kinds (trigger model v2)', () => {
  it('creates an event prompt without asking for a time', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      {
        params: {},
        body: {
          name: '评审要点',
          prompt: '写一份这张卡的评审要点',
          triggerKind: 'event',
          eventName: 'board.task.review',
        },
      } as never,
      reply as never,
    );
    expect(state.status).toBe(201);
    const created = state.payload as { triggerKind?: string; eventName?: string; nextRunAt?: string };
    expect(created.triggerKind).toBe('event');
    expect(created.eventName).toBe('board.task.review');
    // An event prompt waits for an event: it has no next time.
    expect(created.nextRunAt).toBeUndefined();
  });

  it('creates a webhook prompt without a time or event name', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      {
        params: {},
        body: {
          name: '部署通知',
          prompt: '总结这次 webhook 请求',
          triggerKind: 'webhook',
        },
      } as never,
      reply as never,
    );
    expect(state.status).toBe(201);
    const created = state.payload as {
      triggerKind?: string;
      eventName?: string;
      hourLocal?: number;
      minuteLocal?: number;
      nextRunAt?: string;
    };
    expect(created.triggerKind).toBe('webhook');
    expect(created.eventName).toBeUndefined();
    expect(created.hourLocal).toBe(0);
    expect(created.minuteLocal).toBe(0);
    expect(created.nextRunAt).toBeUndefined();
  });

  it('refuses an event name the catalog does not know', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      {
        params: {},
        body: {
          name: '评审要点',
          prompt: '写一份这张卡的评审要点',
          triggerKind: 'event',
          eventName: 'board.task.deleted',
        },
      } as never,
      reply as never,
    );
    expect(state.status).toBe(400);
    expect((state.payload as { code?: string }).code).toBe('VALIDATION_FAILED');
  });

  it('ships the event catalog with the list so the console can offer it', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    listScheduledPromptsRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { query: {} } as never,
      reply as never,
    );
    const events = (state.payload as { events?: { name: string; label: string }[] }).events ?? [];
    expect(events.map(event => event.name)).toContain('board.task.review');
    expect(events.every(event => event.label.length > 0)).toBe(true);
  });

  it('switches a prompt from the clock to an event and back', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(
      {
        organizationId: 'org:test',
        name: '每日单词',
        prompt: '列出十个单词',
        hourLocal: 20,
        minuteLocal: 0,
      },
      new Date('2026-12-01T00:00:00Z'),
    );
    const { reply, state } = fakeReply();
    patchScheduledPromptRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { params: { id: created.id }, body: { triggerKind: 'event', eventName: 'board.task.review' } } as never,
      reply as never,
    );
    expect(state.status).toBe(200);
    expect((state.payload as { triggerKind?: string }).triggerKind).toBe('event');

    const back = fakeReply();
    patchScheduledPromptRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { params: { id: created.id }, body: { triggerKind: 'schedule', eventName: null } } as never,
      back.reply as never,
    );
    expect((back.state.payload as { triggerKind?: string; eventName?: string }).triggerKind).toBe('schedule');
    expect((back.state.payload as { eventName?: string }).eventName).toBeUndefined();
  });
});

describe('scheduled run lifecycle over HTTP (P4-23)', () => {
  it('lists a run that is still working with its running status', async () => {
    const { store, prompt } = seed();
    let finish: ((value: { output: string; runtime: string; durationMs: number }) => void) | undefined;
    const fire = vi.fn(
      () =>
        new Promise<{ output: string; runtime: string; durationMs: number }>(resolve => {
          finish = resolve;
        }),
    );
    const { reply } = fakeReply();

    await runScheduledPromptRoute(
      { store, fire, defaultOrganizationId: 'org:test' },
      request({}, prompt.id),
      reply as never,
    );

    const list = fakeReply();
    listScheduledPromptRunsRoute(
      { store, fire, defaultOrganizationId: 'org:test' },
      { params: { id: prompt.id }, query: {} } as never,
      list.reply as never,
    );
    const runs = (list.state.payload as { runs: { status: string; trigger: string }[] }).runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('running');
    expect(runs[0]?.trigger).toBe('manual');

    finish?.({ output: '答案', runtime: 'doubao', durationMs: 100 });
    await vi.waitFor(() =>
      expect((store.listRuns(prompt.id)[0]?.status)).toBe('done'),
    );
  });

  it('refuses to export a run that has no answer yet', async () => {
    const { store, prompt } = seed();
    const run = store.recordRun({
      promptId: prompt.id,
      firedAt: '2026-12-24T02:32:11.095Z',
      status: 'running',
      trigger: 'manual',
    });
    const { reply, state } = fakeReply();

    exportScheduledPromptRunRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { params: { id: prompt.id, runId: run.id } } as never,
      reply as never,
    );

    expect(state.status).toBe(409);
    expect((state.payload as { code?: string }).code).toBe('SCHEDULED_RUN_RUNNING');
  });

  it('exports a finished run as before', async () => {
    const { store, prompt } = seed();
    const run = store.recordRun({
      promptId: prompt.id,
      firedAt: '2026-12-24T02:32:11.095Z',
      output: '答案正文',
      runtime: 'doubao',
      durationMs: 100,
      trigger: 'schedule',
    });
    const { reply, state } = fakeReply();

    exportScheduledPromptRunRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { params: { id: prompt.id, runId: run.id } } as never,
      reply as never,
    );

    expect(state.status).toBe(200);
    expect(String(state.payload)).toContain('答案正文');
  });
});

describe('a manual run refuses a busy prompt (P4-24)', () => {
  it('answers 409 instead of queueing behind the running fire', async () => {
    const { store, prompt } = seed();
    const guard = new ScheduledFireGuard();
    // Another fire holds the prompt.
    store.markRunning(prompt.id, { at: '2026-12-24T03:11:11.703Z' });
    const fire = vi.fn(async () => ({ output: '不该跑', runtime: 'doubao', durationMs: 1 }));
    const { reply, state } = fakeReply();

    await runScheduledPromptRoute(
      { store, fire, guard, defaultOrganizationId: 'org:test' },
      request({}, prompt.id),
      reply as never,
    );

    expect(state.status).toBe(409);
    expect((state.payload as { code?: string }).code).toBe('SCHEDULED_PROMPT_RUNNING');
    expect(fire).not.toHaveBeenCalled();
    expect(store.listRuns(prompt.id)).toHaveLength(0);
  });

  it('runs normally once the prompt is free again', async () => {
    const { store, prompt } = seed();
    const guard = new ScheduledFireGuard();
    const fire = vi.fn(async () => ({ output: '答案', runtime: 'doubao', durationMs: 1 }));
    const { reply, state } = fakeReply();

    await runScheduledPromptRoute(
      { store, fire, guard, defaultOrganizationId: 'org:test' },
      request({}, prompt.id),
      reply as never,
    );

    expect(state.status).toBe(202);
    await vi.waitFor(() => expect(store.listRuns(prompt.id)).toHaveLength(1));
    expect(store.listRuns(prompt.id)[0]?.output).toBe('答案');
  });
});

describe('run history carries the event delivery queue (6.4)', () => {
  function listRuns(store: MemoryScheduledPromptStore, id: string, query: Record<string, string> = {}) {
    const { reply, state } = fakeReply();
    listScheduledPromptRunsRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { params: { id }, query } as never,
      reply as never,
    );
    return { state };
  }

  it('ships newest-first deliveries and the pending count next to the runs', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    const older = store.enqueueEventDelivery({
      promptId: prompt.id,
      event: { name: 'board.task.review', id: 'card:1:review', at, summary: '卡片 #1 进入待评审' },
      notBefore: at,
      nowIso: at,
    });
    const newer = store.enqueueEventDelivery({
      promptId: prompt.id,
      event: { name: 'board.task.done', id: 'card:2:done', at, summary: '卡片 #2 完成' },
      notBefore: '2026-12-25T10:00:10.000Z',
      nowIso: at,
    });

    const { state } = listRuns(store, prompt.id);
    const payload = state.payload as {
      deliveries: Array<Record<string, unknown>>;
      pendingDeliveries: number;
      runs: unknown[];
    };

    expect(state.status).toBe(200);
    expect(payload.pendingDeliveries).toBe(2);
    expect(payload.deliveries.map(row => row.eventKey)).toEqual([newer.delivery.eventKey, older.delivery.eventKey]);
    expect(payload.deliveries[0]).toMatchObject({
      eventName: 'board.task.done',
      summary: '卡片 #2 完成',
      status: 'queued',
      attempts: 0,
      notBefore: '2026-12-25T10:00:10.000Z',
    });
    // The raw event payload (details, organizationId) stays on the server.
    expect(payload.deliveries[0]).not.toHaveProperty('event');
  });

  it('surfaces the dropped reason and last error on settled rows', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    store.enqueueEventDelivery({
      promptId: prompt.id,
      event: { name: 'board.task.blocked', id: 'card:3:blocked', at, summary: '卡片 #3 阻塞' },
      notBefore: at,
      status: 'dropped',
      lastError: 'queue cap reached (50)',
      nowIso: at,
    });

    const { state } = listRuns(store, prompt.id);
    const payload = state.payload as { deliveries: Array<Record<string, unknown>>; pendingDeliveries: number };

    expect(payload.pendingDeliveries).toBe(0);
    expect(payload.deliveries[0]).toMatchObject({
      eventName: 'board.task.blocked',
      status: 'dropped',
      lastError: 'queue cap reached (50)',
      settledAt: at,
    });
  });

  it('keeps the same window as the runs list when limit is given', () => {
    const { store, prompt } = seed();
    for (let i = 0; i < 3; i += 1) {
      store.enqueueEventDelivery({
        promptId: prompt.id,
        event: { name: 'board.task.started', id: `card:${i}:started`, at: '2026-12-25T10:00:00.000Z', summary: `卡片 #${i} 开始` },
        notBefore: '2026-12-25T10:00:00.000Z',
        nowIso: '2026-12-25T10:00:00.000Z',
      });
    }

    const { state } = listRuns(store, prompt.id, { limit: '2' });
    const payload = state.payload as { deliveries: Array<Record<string, unknown>> };
    expect(payload.deliveries).toHaveLength(2);
    expect(payload.deliveries[0]?.eventName).toBe('board.task.started');
    expect(payload.deliveries[0]?.summary).toBe('卡片 #2 开始');
  });
});

describe('cancel queued event deliveries (6.5)', () => {
  const deps = (store: MemoryScheduledPromptStore) =>
    ({ store, fire: vi.fn(), defaultOrganizationId: 'org:test' });

  function enqueue(store: MemoryScheduledPromptStore, promptId: string, id: string, at: string) {
    return store.enqueueEventDelivery({
      promptId,
      event: { name: 'board.task.review', id, at, summary: `卡片 ${id} 进入待评审` },
      notBefore: at,
      nowIso: at,
    }).delivery;
  }

  function one(body: { id: string; deliveryId: string }) {
    return { params: body, body: {} } as never;
  }

  it('cancels one queued delivery, answers with its view and lowers the pending count', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    const first = enqueue(store, prompt.id, 'card:1:review', at);
    const second = enqueue(store, prompt.id, 'card:2:review', at);
    const { reply, state } = fakeReply();

    const returned = cancelScheduledEventDeliveryRoute(
      deps(store),
      one({ id: prompt.id, deliveryId: first.id }),
      reply as never,
    );

    expect(returned).toBe(reply);
    expect(state.status).toBe(200);
    const payload = state.payload as { delivery: Record<string, unknown> };
    expect(payload.delivery).toMatchObject({
      id: first.id,
      eventKey: first.eventKey,
      eventName: 'board.task.review',
      status: 'cancelled',
    });
    expect(typeof payload.delivery.settledAt).toBe('string');
    // Same view shape as the 6.4 deliveries list: no raw event / prompt id.
    expect(payload.delivery).not.toHaveProperty('event');
    expect(payload.delivery).not.toHaveProperty('promptId');
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(1);
    expect(store.listEventDeliveries(prompt.id).find(row => row.id === second.id)?.status).toBe('queued');
  });

  it('refuses a running or settled delivery with 409 and unknown ids with 404', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    const running = enqueue(store, prompt.id, 'card:1:review', at);
    store.updateEventDelivery(running.id, { status: 'running', incrementAttempts: true }, at);
    const done = enqueue(store, prompt.id, 'card:2:review', at);
    store.updateEventDelivery(done.id, { status: 'done' }, at);

    const refused = fakeReply();
    cancelScheduledEventDeliveryRoute(
      deps(store),
      one({ id: prompt.id, deliveryId: running.id }),
      refused.reply as never,
    );
    expect(refused.state.status).toBe(409);
    expect(refused.state.payload).toMatchObject({ code: 'SCHEDULED_DELIVERY_NOT_CANCELLABLE' });
    expect(store.listEventDeliveries(prompt.id).find(row => row.id === running.id)?.status).toBe('running');

    const settled = fakeReply();
    cancelScheduledEventDeliveryRoute(
      deps(store),
      one({ id: prompt.id, deliveryId: done.id }),
      settled.reply as never,
    );
    expect(settled.state.status).toBe(409);

    const missing = fakeReply();
    cancelScheduledEventDeliveryRoute(
      deps(store),
      one({ id: prompt.id, deliveryId: 'sed-missing' }),
      missing.reply as never,
    );
    expect(missing.state.status).toBe(404);
    expect(missing.state.payload).toMatchObject({ code: 'SCHEDULED_DELIVERY_NOT_FOUND' });

    const noPrompt = fakeReply();
    cancelScheduledEventDeliveryRoute(
      deps(store),
      one({ id: 'sp-missing', deliveryId: done.id }),
      noPrompt.reply as never,
    );
    expect(noPrompt.state.status).toBe(404);
    expect(noPrompt.state.payload).toMatchObject({ code: 'SCHEDULED_PROMPT_NOT_FOUND' });
  });

  it('cancels only queued rows in bulk and reports how many moved', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    enqueue(store, prompt.id, 'card:1:review', at);
    enqueue(store, prompt.id, 'card:2:review', at);
    const running = enqueue(store, prompt.id, 'card:3:review', at);
    store.updateEventDelivery(running.id, { status: 'running', incrementAttempts: true }, at);
    const done = enqueue(store, prompt.id, 'card:4:review', at);
    store.updateEventDelivery(done.id, { status: 'done' }, at);

    const { reply, state } = fakeReply();
    cancelQueuedScheduledEventDeliveriesRoute(deps(store), request({}, prompt.id), reply as never);

    expect(state.status).toBe(200);
    expect(state.payload).toEqual({ cancelled: 2 });
    const statuses = Object.fromEntries(store.listEventDeliveries(prompt.id).map(row => [row.eventKey, row.status]));
    expect(statuses[`board.task.review:card:1:review`]).toBe('cancelled');
    expect(statuses[`board.task.review:card:2:review`]).toBe('cancelled');
    expect(statuses[`board.task.review:card:3:review`]).toBe('running');
    expect(statuses[`board.task.review:card:4:review`]).toBe('done');
    expect(store.countPendingEventDeliveries(prompt.id)).toBe(1);

    const empty = fakeReply();
    cancelQueuedScheduledEventDeliveriesRoute(deps(store), request({}, prompt.id), empty.reply as never);
    expect(empty.state.status).toBe(200);
    expect(empty.state.payload).toEqual({ cancelled: 0 });

    const noPrompt = fakeReply();
    cancelQueuedScheduledEventDeliveriesRoute(deps(store), request({}, 'sp-missing'), noPrompt.reply as never);
    expect(noPrompt.state.status).toBe(404);
    expect(noPrompt.state.payload).toMatchObject({ code: 'SCHEDULED_PROMPT_NOT_FOUND' });
  });
});

describe('scheduled prompt list carries pending delivery counts (6.6)', () => {
  function listPrompts(store: MemoryScheduledPromptStore) {
    const { reply, state } = fakeReply();
    listScheduledPromptsRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { query: {} } as never,
      reply as never,
    );
    return state.payload as { prompts: Array<{ id: string; pendingDeliveries?: number }> };
  }

  it('adds pendingDeliveries per prompt so a row can show a badge', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    const queued = store.enqueueEventDelivery({
      promptId: prompt.id,
      event: { name: 'board.task.review', id: 'card:1:review', at, summary: '卡片 #1 进入待评审' },
      notBefore: at,
      nowIso: at,
    }).delivery;
    store.enqueueEventDelivery({
      promptId: prompt.id,
      event: { name: 'board.task.done', id: 'card:2:done', at, summary: '卡片 #2 完成' },
      notBefore: at,
      nowIso: at,
    });
    store.updateEventDelivery(queued.id, { status: 'running', incrementAttempts: true }, at);

    const payload = listPrompts(store);
    expect(payload.prompts.find(row => row.id === prompt.id)?.pendingDeliveries).toBe(2);
  });

  it('drops back to zero once nothing is queued or running', () => {
    const { store, prompt } = seed();
    const at = '2026-12-25T10:00:00.000Z';
    const delivery = store.enqueueEventDelivery({
      promptId: prompt.id,
      event: { name: 'board.task.review', id: 'card:1:review', at, summary: '卡片 #1 进入待评审' },
      notBefore: at,
      nowIso: at,
    }).delivery;
    expect(listPrompts(store).prompts.find(row => row.id === prompt.id)?.pendingDeliveries).toBe(1);

    store.updateEventDelivery(delivery.id, { status: 'done' }, at);
    expect(listPrompts(store).prompts.find(row => row.id === prompt.id)?.pendingDeliveries).toBe(0);
  });
});

describe('scheduled prompt list carries consecutive failure counts (6.13)', () => {
  function listPrompts(store: MemoryScheduledPromptStore) {
    const { reply, state } = fakeReply();
    listScheduledPromptsRoute(
      { store, fire: vi.fn(), defaultOrganizationId: 'org:test' },
      { query: {} } as never,
      reply as never,
    );
    return state.payload as {
      prompts: Array<{ id: string; consecutiveFailures?: number }>;
      failureEscalationThreshold: number;
    };
  }

  it('ships the streak and the shared threshold so a row can raise a badge', () => {
    const { store, prompt } = seed();
    for (const at of ['2026-12-23T12:00:00.000Z', '2026-12-24T12:00:00.000Z', '2026-12-25T12:00:00.000Z']) {
      store.recordRun({ promptId: prompt.id, firedAt: at, trigger: 'schedule', status: 'failed', error: 'boom' });
    }
    const payload = listPrompts(store);
    expect(payload.failureEscalationThreshold).toBe(3);
    expect(payload.prompts.find(row => row.id === prompt.id)?.consecutiveFailures).toBe(3);
  });

  it('omits the field once a successful run resets the streak', () => {
    const { store, prompt } = seed();
    store.recordRun({ promptId: prompt.id, firedAt: '2026-12-24T12:00:00.000Z', trigger: 'schedule', status: 'failed', error: 'boom' });
    store.recordRun({ promptId: prompt.id, firedAt: '2026-12-25T12:00:00.000Z', trigger: 'schedule', status: 'done', output: 'ok' });
    const row = listPrompts(store).prompts.find(candidate => candidate.id === prompt.id);
    expect(row).toBeDefined();
    expect('consecutiveFailures' in row!).toBe(false);
  });
});

describe('monthly schedule over HTTP (6.7)', () => {
  const deps = (store: MemoryScheduledPromptStore) =>
    ({ store, fire: vi.fn(), defaultOrganizationId: 'org:test' });

  it('creates a monthly prompt and ships dayOfMonth back', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      deps(store),
      {
        params: {},
        body: { name: '月报', prompt: '写月报', hourLocal: 9, minuteLocal: 0, dayOfMonth: 15 },
      } as never,
      reply as never,
    );
    expect(state.status).toBe(201);
    const created = state.payload as { id: string; dayOfMonth?: number; weekdays?: number[]; nextRunAt?: string };
    expect(created.dayOfMonth).toBe(15);
    expect(created.weekdays).toBeUndefined();
    expect(typeof created.nextRunAt).toBe('string');

    const listed = fakeReply();
    listScheduledPromptsRoute(deps(store), { query: {} } as never, listed.reply as never);
    const rows = (listed.state.payload as { prompts: Array<{ id: string; dayOfMonth?: number }> }).prompts;
    expect(rows.find(row => row.id === created.id)?.dayOfMonth).toBe(15);
  });

  it('refuses dayOfMonth combined with weekdays and lets a patch clear it', () => {
    const store = new MemoryScheduledPromptStore();
    const created = store.create(
      { organizationId: 'org:test', name: '月报', prompt: '写月报', hourLocal: 9, minuteLocal: 0, dayOfMonth: 15 },
      new Date('2026-12-01T00:00:00Z'),
    );

    const bad = fakeReply();
    patchScheduledPromptRoute(
      deps(store),
      { params: { id: created.id }, body: { weekdays: [1] } } as never,
      bad.reply as never,
    );
    expect(bad.state.status).toBe(400);
    expect((bad.state.payload as { code?: string }).code).toBe('VALIDATION_FAILED');

    const badCreate = fakeReply();
    createScheduledPromptRoute(
      deps(store),
      {
        params: {},
        body: { name: '月报', prompt: '写月报', hourLocal: 9, minuteLocal: 0, dayOfMonth: 32 },
      } as never,
      badCreate.reply as never,
    );
    expect(badCreate.state.status).toBe(400);

    const cleared = fakeReply();
    patchScheduledPromptRoute(
      deps(store),
      { params: { id: created.id }, body: { dayOfMonth: null } } as never,
      cleared.reply as never,
    );
    expect(cleared.state.status).toBe(200);
    expect((cleared.state.payload as { dayOfMonth?: number }).dayOfMonth).toBeUndefined();
  });

  it('returns dayOfMonth from the one-sentence parser', () => {
    const { reply, state } = fakeReply();
    parseScheduledPromptTextRoute(
      deps(new MemoryScheduledPromptStore()),
      { params: {}, body: { text: '每月 1 号 09:00' } } as never,
      reply as never,
    );
    expect(state.status).toBe(200);
    expect(state.payload).toMatchObject({ hourLocal: 9, minuteLocal: 0, dayOfMonth: 1 });
  });
});

describe('interval schedule over HTTP (6.8)', () => {
  const deps = (store: MemoryScheduledPromptStore) =>
    ({ store, fire: vi.fn(), defaultOrganizationId: 'org:test' });

  it('creates an interval prompt, ships intervalMinutes and a next run', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      deps(store),
      { params: {}, body: { name: '心跳', prompt: '看板巡检', hourLocal: 0, minuteLocal: 0, intervalMinutes: 30 } } as never,
      reply as never,
    );
    expect(state.status).toBe(201);
    const created = state.payload as { id: string; intervalMinutes?: number; nextRunAt?: string };
    expect(created.intervalMinutes).toBe(30);
    expect(typeof created.nextRunAt).toBe('string');

    const listed = fakeReply();
    listScheduledPromptsRoute(deps(store), { query: {} } as never, listed.reply as never);
    const rows = (listed.state.payload as { prompts: Array<{ id: string; intervalMinutes?: number }> }).prompts;
    expect(rows.find(row => row.id === created.id)?.intervalMinutes).toBe(30);
  });

  it('refuses a cadence that does not tile a day and mixed day rules', () => {
    const store = new MemoryScheduledPromptStore();
    const bad = fakeReply();
    createScheduledPromptRoute(
      deps(store),
      { params: {}, body: { name: '心跳', prompt: '看板巡检', hourLocal: 0, minuteLocal: 0, intervalMinutes: 7 } } as never,
      bad.reply as never,
    );
    expect(bad.state.status).toBe(400);

    const created = store.create(
      { organizationId: 'org:test', name: '心跳', prompt: '看板巡检', hourLocal: 0, minuteLocal: 0, intervalMinutes: 30 },
      new Date('2026-12-01T00:00:00Z'),
    );
    const conflict = fakeReply();
    patchScheduledPromptRoute(
      deps(store),
      { params: { id: created.id }, body: { dayOfMonth: 15 } } as never,
      conflict.reply as never,
    );
    expect(conflict.state.status).toBe(400);
    expect((conflict.state.payload as { message?: string }).message).toContain('cannot be combined');
  });

  it('returns intervalMinutes from the one-sentence parser', () => {
    const { reply, state } = fakeReply();
    parseScheduledPromptTextRoute(
      deps(new MemoryScheduledPromptStore()),
      { params: {}, body: { text: '每隔 30 分钟' } } as never,
      reply as never,
    );
    expect(state.status).toBe(200);
    expect(state.payload).toMatchObject({ intervalMinutes: 30 });
  });
});

describe('cron schedule over HTTP (6.9)', () => {
  const deps = (store: MemoryScheduledPromptStore) =>
    ({ store, fire: vi.fn(), defaultOrganizationId: 'org:test' });

  it('creates a cron prompt, ships cronExpression and a next run', () => {
    const store = new MemoryScheduledPromptStore();
    const { reply, state } = fakeReply();
    createScheduledPromptRoute(
      deps(store),
      { params: {}, body: { name: '早报', prompt: '总结昨天', hourLocal: 0, minuteLocal: 0, cronExpression: '0 9 * * 1-5' } } as never,
      reply as never,
    );
    expect(state.status).toBe(201);
    const created = state.payload as { id: string; cronExpression?: string; weekdays?: number[]; nextRunAt?: string };
    expect(created.cronExpression).toBe('0 9 * * 1-5');
    expect(created.weekdays).toBeUndefined();
    expect(typeof created.nextRunAt).toBe('string');

    const listed = fakeReply();
    listScheduledPromptsRoute(deps(store), { query: {} } as never, listed.reply as never);
    const rows = (listed.state.payload as { prompts: Array<{ id: string; cronExpression?: string }> }).prompts;
    expect(rows.find(row => row.id === created.id)?.cronExpression).toBe('0 9 * * 1-5');
  });

  it('rejects an invalid expression and mixed day rules', () => {
    const store = new MemoryScheduledPromptStore();
    const bad = fakeReply();
    createScheduledPromptRoute(
      deps(store),
      { params: {}, body: { name: '早报', prompt: '总结昨天', hourLocal: 0, minuteLocal: 0, cronExpression: 'not a cron' } } as never,
      bad.reply as never,
    );
    expect(bad.state.status).toBe(400);

    const created = store.create(
      { organizationId: 'org:test', name: '早报', prompt: '总结昨天', hourLocal: 0, minuteLocal: 0, cronExpression: '0 9 * * *' },
      new Date('2026-12-01T00:00:00Z'),
    );
    const conflict = fakeReply();
    patchScheduledPromptRoute(
      deps(store),
      { params: { id: created.id }, body: { intervalMinutes: 30 } } as never,
      conflict.reply as never,
    );
    expect(conflict.state.status).toBe(400);
    expect((conflict.state.payload as { message?: string }).message).toContain('cannot be combined');
  });
});
