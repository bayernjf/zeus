/**
 * 6.10 / P4-43: scheduled run notifications.
 *
 * Pins the payload builder (status filter, truncation, optional fields) and the
 * notifier's delivery contract (active subscriptions only, same signature and
 * delivery-id headers as decision webhooks, fail-soft on registry/network
 * errors). Arrival at the four settlement paths is asserted in each path's own
 * test file.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  MemoryDecisionWebhookStore,
  signWebhookBody,
  signWebhookPayload,
} from '../decision-service/webhook.js';
import type { ScheduledPromptRun } from '../persistence/sqlite-scheduled-prompt-store.js';
import {
  SCHEDULED_RUN_ERROR_MAX_CHARS,
  SCHEDULED_RUN_OUTPUT_PREVIEW_CHARS,
  ScheduledRunNotifier,
  scheduledRunDeliveryId,
  scheduledRunNotification,
} from './scheduled-run-notify.js';

const prompt = { id: 'sp_1', name: '每日英语单词', organizationId: 'org:test' };

function run(overrides: Partial<ScheduledPromptRun> = {}): ScheduledPromptRun {
  return {
    id: 'run_1',
    promptId: 'sp_1',
    firedAt: '2026-12-25T12:00:00.000Z',
    trigger: 'schedule',
    status: 'done',
    ...overrides,
  };
}

describe('scheduledRunNotification', () => {
  it('returns undefined while the run is still running', () => {
    expect(scheduledRunNotification(prompt, run({ status: 'running' }), '2026-12-25T12:00:05.000Z')).toBeUndefined();
  });

  it('builds a done notification with runtime, duration and an answer preview', () => {
    const n = scheduledRunNotification(
      prompt,
      run({ status: 'done', output: '1. deploy — 部署', runtime: 'doubao', durationMs: 1200 }),
      '2026-12-25T12:00:05.000Z',
    );
    expect(n).toEqual({
      type: 'scheduled.run',
      runId: 'run_1',
      promptId: 'sp_1',
      promptName: '每日英语单词',
      organizationId: 'org:test',
      trigger: 'schedule',
      status: 'done',
      firedAt: '2026-12-25T12:00:00.000Z',
      settledAt: '2026-12-25T12:00:05.000Z',
      runtime: 'doubao',
      durationMs: 1200,
      outputPreview: '1. deploy — 部署',
    });
  });

  it('omits the preview when the output is empty', () => {
    const n = scheduledRunNotification(prompt, run({ status: 'done', output: '' }), '2026-12-25T12:00:05.000Z');
    expect(n).toBeDefined();
    expect('outputPreview' in n!).toBe(false);
  });

  it('truncates a long answer to the preview cap', () => {
    const n = scheduledRunNotification(
      prompt,
      run({ status: 'done', output: 'x'.repeat(SCHEDULED_RUN_OUTPUT_PREVIEW_CHARS + 50) }),
      '2026-12-25T12:00:05.000Z',
    );
    expect(n?.outputPreview).toHaveLength(SCHEDULED_RUN_OUTPUT_PREVIEW_CHARS);
  });

  it('builds a failed notification with failureKind and a capped error', () => {
    const n = scheduledRunNotification(
      prompt,
      run({
        status: 'failed',
        error: `quota exhausted: ${'e'.repeat(SCHEDULED_RUN_ERROR_MAX_CHARS)}`,
        failureKind: 'rate_limit',
        runtime: 'doubao',
        trigger: 'manual',
      }),
      '2026-12-25T12:00:05.000Z',
    );
    expect(n).toMatchObject({ status: 'failed', failureKind: 'rate_limit', trigger: 'manual', runtime: 'doubao' });
    expect(n?.error).toHaveLength(SCHEDULED_RUN_ERROR_MAX_CHARS);
    expect('outputPreview' in n!).toBe(false);
  });
});

describe('scheduledRunDeliveryId', () => {
  it('is deterministic per run settlement, so done and failed never collide', () => {
    expect(scheduledRunDeliveryId({ runId: 'run_1', status: 'done' })).toBe('scheduled:run_1:done');
    expect(scheduledRunDeliveryId({ runId: 'run_1', status: 'failed' })).toBe('scheduled:run_1:failed');
  });
});

describe('ScheduledRunNotifier', () => {
  type Call = { url: string; headers: Record<string, string>; body: string };

  function stubFetch(calls: Call[], response: (() => Response | Promise<Response>) = () => ({ ok: true, status: 200 } as Response)) {
    return (async (url: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
      calls.push({ url: String(url), headers: init?.headers ?? {}, body: init?.body ?? '' });
      return response();
    }) as unknown as typeof fetch;
  }

  const settled = run({ status: 'done', output: 'ok', runtime: 'doubao' });
  const at = new Date('2026-12-25T12:00:05.000Z');

  it('posts a signed scheduled.run body to every active subscription', async () => {
    const store = new MemoryDecisionWebhookStore();
    store.add({ id: 'wh-1', url: 'http://127.0.0.1:9/a', secret: 'top-secret-value-16', active: true });
    store.add({ id: 'wh-2', url: 'http://127.0.0.1:9/b', secret: 'another-secret-16-chars', active: true });
    store.add({ id: 'wh-3', url: 'http://127.0.0.1:9/off', secret: 'disabled-secret-16ch', active: false });
    const calls: Call[] = [];
    const notifier = new ScheduledRunNotifier({
      store,
      fetch: stubFetch(calls),
      sleep: async () => undefined,
      clock: () => at,
    });

    notifier.notify(prompt, settled);
    await vi.waitFor(() => expect(calls).toHaveLength(2));

    expect(calls.map(c => c.url).sort()).toEqual(['http://127.0.0.1:9/a', 'http://127.0.0.1:9/b']);
    const [first] = calls.filter(c => c.url.endsWith('/a'));
    expect(first!.headers['content-type']).toBe('application/json');
    expect(first!.headers['x-zeus-delivery-id']).toBe('scheduled:run_1:done');
    expect(first!.headers['x-zeus-signature']).toBe(signWebhookBody('top-secret-value-16', first!.body));
    const ts = first!.headers['x-zeus-webhook-timestamp']!;
    const nonce = first!.headers['x-zeus-webhook-nonce']!;
    expect(first!.headers['x-zeus-webhook-signature']).toBe(
      signWebhookPayload('top-secret-value-16', ts, nonce, first!.body),
    );
    expect(JSON.parse(first!.body)).toMatchObject({
      type: 'scheduled.run',
      runId: 'run_1',
      promptId: 'sp_1',
      status: 'done',
      settledAt: '2026-12-25T12:00:05.000Z',
      outputPreview: 'ok',
    });
  });

  it('does nothing when no subscription is active', async () => {
    const store = new MemoryDecisionWebhookStore();
    store.add({ id: 'wh-off', url: 'http://127.0.0.1:9/off', secret: 'disabled-secret-16ch', active: false });
    const calls: Call[] = [];
    const notifier = new ScheduledRunNotifier({ store, fetch: stubFetch(calls), clock: () => at });

    notifier.notify(prompt, settled);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(0);
  });

  it('is a no-op for an empty registry', async () => {
    const calls: Call[] = [];
    const notifier = new ScheduledRunNotifier({
      store: new MemoryDecisionWebhookStore(),
      fetch: stubFetch(calls),
      clock: () => at,
    });
    notifier.notify(prompt, settled);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(0);
  });

  it('never throws when the registry or the receiver fails', async () => {
    const broken = {
      list: () => {
        throw new Error('registry offline');
      },
      add: () => undefined,
      remove: () => false,
    };
    const notifier = new ScheduledRunNotifier({
      store: broken as unknown as MemoryDecisionWebhookStore,
      fetch: stubFetch([], () => ({ ok: false, status: 500 } as Response)),
      sleep: async () => undefined,
      maxAttempts: 1,
      clock: () => at,
    });
    expect(() => notifier.notify(prompt, settled)).not.toThrow();

    const store = new MemoryDecisionWebhookStore();
    store.add({ id: 'wh-1', url: 'http://127.0.0.1:9/down', secret: 'top-secret-value-16', active: true });
    const calls: Call[] = [];
    const down = new ScheduledRunNotifier({
      store,
      fetch: stubFetch(calls, () => {
        throw new Error('ECONNREFUSED');
      }),
      sleep: async () => undefined,
      maxAttempts: 2,
      clock: () => at,
    });
    expect(() => down.notify(prompt, settled)).not.toThrow();
    await vi.waitFor(() => expect(calls).toHaveLength(2)); // bounded retry, then silence
  });

  it('ignores runs that are still running', async () => {
    const store = new MemoryDecisionWebhookStore();
    store.add({ id: 'wh-1', url: 'http://127.0.0.1:9/a', secret: 'top-secret-value-16', active: true });
    const calls: Call[] = [];
    const notifier = new ScheduledRunNotifier({ store, fetch: stubFetch(calls), clock: () => at });
    notifier.notify(prompt, run({ status: 'running' }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(0);
  });
});
describe('ScheduledRunNotifier consecutive-failure escalation (6.13)', () => {
  type Call = { url: string; headers: Record<string, string>; body: string };

  function stubFetch(calls: Call[]) {
    return (async (url: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
      calls.push({ url: String(url), headers: init?.headers ?? {}, body: init?.body ?? '' });
      return { ok: true, status: 200 } as Response;
    }) as unknown as typeof fetch;
  }

  function storeWithOneActive() {
    const store = new MemoryDecisionWebhookStore();
    store.add({ id: 'wh-1', url: 'http://127.0.0.1:9/a', secret: 'top-secret-value-16', active: true });
    return store;
  }

  const at = new Date('2026-12-25T12:00:05.000Z');

  function failed(id: string, firedAt: string, overrides: Partial<ScheduledPromptRun> = {}) {
    return run({ id, firedAt, status: 'failed', error: `boom ${id}`, ...overrides });
  }

  it('sends one escalation when a failed settle brings the streak to the threshold', async () => {
    const calls: Call[] = [];
    const history = [
      failed('run_3', '2026-12-25T12:00:00.000Z', { failureKind: 'rate_limit', runtime: 'doubao' }),
      failed('run_2', '2026-12-24T12:00:00.000Z'),
      failed('run_1', '2026-12-23T12:00:00.000Z'),
    ];
    const notifier = new ScheduledRunNotifier({
      store: storeWithOneActive(),
      fetch: stubFetch(calls),
      listRuns: promptId => (promptId === 'sp_1' ? history : []),
      clock: () => at,
    });

    notifier.notify(prompt, history[0]!);
    await vi.waitFor(() => expect(calls).toHaveLength(2));

    const runCall = calls.find(c => JSON.parse(c.body).type === 'scheduled.run');
    const escCall = calls.find(c => JSON.parse(c.body).type === 'scheduled.failure-escalation');
    expect(runCall?.headers['x-zeus-delivery-id']).toBe('scheduled:run_3:failed');
    expect(escCall).toBeDefined();
    expect(escCall!.headers['x-zeus-delivery-id']).toBe('scheduled:run_1:failure-escalation');
    expect(escCall!.headers['x-zeus-signature']).toBe(signWebhookBody('top-secret-value-16', escCall!.body));
    expect(JSON.parse(escCall!.body)).toMatchObject({
      type: 'scheduled.failure-escalation',
      promptId: 'sp_1',
      promptName: '每日英语单词',
      organizationId: 'org:test',
      consecutiveFailures: 3,
      threshold: 3,
      firstFailedRunId: 'run_1',
      lastRunId: 'run_3',
      failureKind: 'rate_limit',
      runtime: 'doubao',
      escalatedAt: '2026-12-25T12:00:05.000Z',
    });
  });

  it('stays with the per-run event below the threshold', async () => {
    const calls: Call[] = [];
    const history = [failed('run_2', '2026-12-25T12:00:00.000Z'), failed('run_1', '2026-12-24T12:00:00.000Z')];
    const notifier = new ScheduledRunNotifier({
      store: storeWithOneActive(),
      fetch: stubFetch(calls),
      listRuns: () => history,
      clock: () => at,
    });
    notifier.notify(prompt, history[0]!);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.body).type).toBe('scheduled.run');
  });

  it('does not re-send when the streak is already past the threshold', async () => {
    const calls: Call[] = [];
    const history = [
      failed('run_4', '2026-12-25T12:00:00.000Z'),
      failed('run_3', '2026-12-24T12:00:00.000Z'),
      failed('run_2', '2026-12-23T12:00:00.000Z'),
      failed('run_1', '2026-12-22T12:00:00.000Z'),
    ];
    const notifier = new ScheduledRunNotifier({
      store: storeWithOneActive(),
      fetch: stubFetch(calls),
      listRuns: () => history,
      clock: () => at,
    });
    notifier.notify(prompt, history[0]!);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.body).type).toBe('scheduled.run');
  });

  it('never escalates on a successful settle, even with listRuns wired', async () => {
    const calls: Call[] = [];
    const notifier = new ScheduledRunNotifier({
      store: storeWithOneActive(),
      fetch: stubFetch(calls),
      listRuns: () => [run({ id: 'run_1', status: 'failed' })],
      clock: () => at,
    });
    notifier.notify(prompt, run({ id: 'run_5', status: 'done', output: 'ok' }));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.body).type).toBe('scheduled.run');
  });

  it('keeps the per-run event when the run history cannot be read', async () => {
    const calls: Call[] = [];
    const notifier = new ScheduledRunNotifier({
      store: storeWithOneActive(),
      fetch: stubFetch(calls),
      listRuns: () => {
        throw new Error('run history offline');
      },
      clock: () => at,
    });
    const failedRun = failed('run_9', '2026-12-25T12:00:00.000Z');
    expect(() => notifier.notify(prompt, failedRun)).not.toThrow();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(JSON.parse(calls[0]!.body).type).toBe('scheduled.run');
  });

  it('honours a custom escalation threshold', async () => {
    const calls: Call[] = [];
    const history = [failed('run_2', '2026-12-25T12:00:00.000Z'), failed('run_1', '2026-12-24T12:00:00.000Z')];
    const notifier = new ScheduledRunNotifier({
      store: storeWithOneActive(),
      fetch: stubFetch(calls),
      listRuns: () => history,
      escalationThreshold: 2,
      clock: () => at,
    });
    notifier.notify(prompt, history[0]!);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls.filter(c => JSON.parse(c.body).type === 'scheduled.failure-escalation')).toHaveLength(1);
  });
});
