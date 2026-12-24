import { describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryScheduledPromptStore } from '../src/core/persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledFireGuard } from '../src/core/org/scheduled-fire-guard.js';
import { ScheduledWebhookTrigger } from '../src/core/org/scheduled-webhook-trigger.js';
import type { ScheduledPromptFire } from '../src/core/org/scheduled-prompt-runner.js';

const TOKEN = 'operator-secret';
const WEBHOOK_TOKEN = 'webhook-token-0123456789abcdef'; // >= 24 chars
const NOW = new Date('2026-12-24T10:00:00.000Z');

async function setup(options: {
  fire?: ScheduledPromptFire;
  webhookToken?: string;
  promptPatch?: Record<string, unknown>;
} = {}) {
  const store = new MemoryScheduledPromptStore();
  const prompt = store.create(
    {
      organizationId: 'org:test',
      name: '部署通知',
      prompt: '总结这次 webhook 请求',
      triggerKind: 'webhook',
      ...options.promptPatch,
    },
    NOW,
  );
  const schedulePrompt = store.create(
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
  const fire = options.fire ?? vi.fn(async () => ({ output: 'webhook answer', runtime: 'doubao', durationMs: 5 }));
  const guard = new ScheduledFireGuard();
  const webhookTrigger = new ScheduledWebhookTrigger({ store, fire, guard, clock: () => NOW });
  const webhookToken = options.webhookToken === undefined ? WEBHOOK_TOKEN : options.webhookToken;
  const app: FastifyInstance = await createHttpServer({
    registry: new ExecutorRegistry(async () => new Response('not found', { status: 404 })),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    scheduledPrompts: {
      store,
      fire,
      guard,
      defaultOrganizationId: 'org:test',
      ...(webhookToken ? { webhookToken, webhookTrigger } : {}),
    },
  });
  return { app, store, prompt, schedulePrompt, fire };
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'x-zeus-scheduled-webhook-token': WEBHOOK_TOKEN,
    'idempotency-key': 'Evt-1',
    ...extra,
  };
}

describe('POST /api/v1/scheduled-webhooks/:promptId', () => {
  it('202s on first delivery and 200 duplicate on the same Idempotency-Key', async () => {
    const { app, store, prompt, fire } = await setup();

    const first = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers(),
      payload: { summary: '部署完成', details: { repo: 'zeus' } },
    });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({
      accepted: true,
      duplicate: false,
      promptId: prompt.id,
      key: 'Evt-1',
      status: 'running',
      runId: expect.any(String),
      firedAt: NOW.toISOString(),
    });

    const duplicate = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers(),
      payload: { summary: '部署完成' },
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toMatchObject({
      accepted: false,
      duplicate: true,
      promptId: prompt.id,
      key: 'Evt-1',
      runId: first.json().runId,
    });
    expect(fire).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(store.listRuns(prompt.id)[0]?.status).toBe('done'));
  });

  it('requires the webhook token before looking up prompts', async () => {
    const { app, prompt, store } = await setup();
    const missing = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: { 'idempotency-key': 'Evt-1' },
    });
    expect(missing.statusCode).toBe(401);
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/v1/scheduled-webhooks/sp-nope',
      headers: headers({ 'x-zeus-scheduled-webhook-token': 'wrong-token' }),
    });
    expect(wrong.statusCode).toBe(401);
    expect(store.listRuns(prompt.id)).toEqual([]);
  });

  it('is not mounted (404) when ZEUS_SCHEDULED_WEBHOOK_TOKEN is unset', async () => {
    const { app, prompt } = await setup({ webhookToken: '' });
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers(),
    });
    expect(res.statusCode).toBe(404);
  });

  it('404s unknown prompts and prompts of another trigger kind', async () => {
    const { app, schedulePrompt } = await setup();
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/scheduled-webhooks/sp-nope',
      headers: headers(),
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().code).toBe('SCHEDULED_WEBHOOK_NOT_FOUND');

    const wrongKind = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${schedulePrompt.id}`,
      headers: headers(),
    });
    expect(wrongKind.statusCode).toBe(404);
    expect(wrongKind.json().code).toBe('SCHEDULED_WEBHOOK_NOT_FOUND');
  });

  it('refuses a disabled prompt with 409 and does not consume the key', async () => {
    const { app, prompt, store } = await setup({ promptPatch: { enabled: false } });
    const res = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers(),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('SCHEDULED_PROMPT_DISABLED');
    expect(store.listRuns(prompt.id)).toEqual([]);
  });

  it('400s a missing/invalid Idempotency-Key or invalid body without writing a run', async () => {
    const { app, prompt, store } = await setup();
    const missingKey = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: { 'x-zeus-scheduled-webhook-token': WEBHOOK_TOKEN },
    });
    expect(missingKey.statusCode).toBe(400);
    expect(missingKey.json().code).toBe('VALIDATION_FAILED');

    const badKey = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers({ 'idempotency-key': 'bad key' }),
    });
    expect(badKey.statusCode).toBe(400);

    const unknownField = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers(),
      payload: { prompt: 'override' },
    });
    expect(unknownField.statusCode).toBe(400);
    expect(unknownField.json().code).toBe('VALIDATION_FAILED');
    expect(store.listRuns(prompt.id)).toEqual([]);
  });

  it('409 SCHEDULED_PROMPT_RUNNING while busy, without consuming the new key', async () => {
    let finish: ((value: { output: string }) => void) | undefined;
    const fire = vi.fn(() => new Promise<{ output: string }>(resolve => {
      finish = resolve;
    }));
    const { app, prompt, store } = await setup({ fire });

    const first = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers({ 'idempotency-key': 'first' }),
    });
    expect(first.statusCode).toBe(202);

    const busy = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers({ 'idempotency-key': 'second' }),
    });
    expect(busy.statusCode).toBe(409);
    expect(busy.json().code).toBe('SCHEDULED_PROMPT_RUNNING');

    finish?.({ output: 'done' });
    await vi.waitFor(() => expect(store.get(prompt.id)?.runningSince).toBeUndefined());
    const retried = await app.inject({
      method: 'POST',
      url: `/api/v1/scheduled-webhooks/${prompt.id}`,
      headers: headers({ 'idempotency-key': 'second' }),
    });
    expect(retried.statusCode).toBe(202);
  });

});
