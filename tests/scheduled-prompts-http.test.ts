import { describe, expect, it, vi } from 'vitest';
import { MemoryScheduledPromptStore } from '../src/core/persistence/sqlite-scheduled-prompt-store.js';
import {
  createScheduledPromptRoute,
  parseScheduledPromptTextRoute,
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
  const state: { status: number; payload: unknown } = { status: 200, payload: undefined };
  const reply = {
    code(status: number) {
      state.status = status;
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
    expect(store.listRuns(prompt.id)).toEqual([]);
    expect(returned).toBe(reply);

    finish?.({ output: '1. deploy — 部署', runtime: 'doubao', durationMs: 900 });
    await vi.waitFor(() => expect(store.listRuns(prompt.id)).toHaveLength(1));
    expect(store.listRuns(prompt.id)[0]?.output).toBe('1. deploy — 部署');
    expect(store.listRuns(prompt.id)[0]?.trigger).toBe('manual');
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
