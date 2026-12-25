import { describe, expect, it, vi } from 'vitest';
import { MemoryScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledFireGuard } from './scheduled-fire-guard.js';
import { ScheduledWebhookTrigger } from './scheduled-webhook-trigger.js';
import type { ScheduledPromptFire } from './scheduled-prompt-runner.js';
import type { ScheduledWebhookContext } from './scheduled-triggers.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');

function createWebhookPrompt(store: MemoryScheduledPromptStore, patch: Record<string, unknown> = {}) {
  return store.create(
    {
      organizationId: 'org:test',
      name: '部署通知',
      prompt: '总结这次 webhook 请求',
      triggerKind: 'webhook',
      ...patch,
    },
    NOW,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('scheduled webhook trigger', () => {
  it('accepts a webhook run and folds the payload into the trigger context', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const fire = vi.fn(async (_prompt, _context?: ScheduledWebhookContext) => ({
      output: '部署摘要',
      runtime: 'doubao',
      durationMs: 21,
    })) as unknown as ScheduledPromptFire;
    const trigger = new ScheduledWebhookTrigger({ store, fire });

    const outcome = await trigger.handle(prompt, 'Evt-1', {
      summary: '部署完成',
      details: { repo: 'zeus' },
    }, NOW);

    expect(outcome.kind).toBe('accepted');
    if (outcome.kind !== 'accepted') return;
    expect(outcome.run.trigger).toBe('webhook');
    expect(outcome.run.windowKey).toBe('webhook:Evt-1');
    expect(outcome.run.status).toBe('running');
    expect(fire).toHaveBeenCalledTimes(1);
    const context = (fire as unknown as { mock: { calls: [unknown, ScheduledWebhookContext][] } }).mock.calls[0]?.[1];
    expect(context).toMatchObject({
      trigger: 'webhook',
      key: 'Evt-1',
      at: NOW.toISOString(),
      summary: '部署完成',
      details: { repo: 'zeus' },
    });

    await vi.waitFor(() => {
      expect(store.listRuns(prompt.id)[0]?.status).toBe('done');
    });
    const settled = store.listRuns(prompt.id)[0];
    expect(settled?.output).toBe('部署摘要');
    expect(store.get(prompt.id)?.runningSince).toBeUndefined();
    expect(store.get(prompt.id)?.lastFiredKey).toBe('webhook:Evt-1');
  });

  it('treats a repeated key as a duplicate and does not fire again (case-sensitive)', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const fire = vi.fn(async () => ({ output: 'ok' })) as unknown as ScheduledPromptFire;
    const trigger = new ScheduledWebhookTrigger({ store, fire });

    const first = await trigger.handle(prompt, 'Evt-1', {}, NOW);
    const second = await trigger.handle(prompt, 'Evt-1', {}, NOW);
    const lower = await trigger.handle(prompt, 'evt-1', {}, NOW);

    expect(first.kind).toBe('accepted');
    expect(second.kind).toBe('duplicate');
    if (first.kind === 'accepted' && second.kind === 'duplicate') {
      expect(second.run.id).toBe(first.run.id);
    }
    expect(lower.kind).toBe('accepted');
    expect(fire).toHaveBeenCalledTimes(2);
  });

  it('handles concurrent requests with the same key once', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const fire = vi.fn(async () => ({ output: 'ok' })) as unknown as ScheduledPromptFire;
    const trigger = new ScheduledWebhookTrigger({ store, fire });

    const outcomes = await Promise.all([
      trigger.handle(prompt, 'same-key', {}, NOW),
      trigger.handle(prompt, 'same-key', {}, NOW),
    ]);

    expect(outcomes.filter(outcome => outcome.kind === 'accepted')).toHaveLength(1);
    expect(outcomes.filter(outcome => outcome.kind === 'duplicate')).toHaveLength(1);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('answers busy for another key while the prompt is running, without consuming that key', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const pending = deferred<{ output: string }>();
    const fire = vi.fn(() => pending.promise) as unknown as ScheduledPromptFire;
    const guard = new ScheduledFireGuard();
    const trigger = new ScheduledWebhookTrigger({ store, fire, guard });

    const accepted = await trigger.handle(prompt, 'first', {}, NOW);
    expect(accepted.kind).toBe('accepted');

    const busy = await trigger.handle(prompt, 'second', {}, NOW);
    expect(busy.kind).toBe('busy');
    const sameKey = await trigger.handle(prompt, 'first', {}, NOW);
    expect(sameKey.kind).toBe('duplicate');

    pending.resolve({ output: 'done' });
    await vi.waitFor(() => {
      expect(store.get(prompt.id)?.runningSince).toBeUndefined();
    });
    // The refused key was not consumed: retrying it after the first settles works.
    const retried = await trigger.handle(prompt, 'second', {}, NOW);
    expect(retried.kind).toBe('accepted');
    await vi.waitFor(() => {
      expect(store.listRuns(prompt.id).every(run => run.status !== 'running')).toBe(true);
    });
  });

  it('hands a settled webhook run to onRunSettled (6.10)', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const seen: Array<{ status: string; trigger: string }> = [];
    const fire = vi.fn(async () => ({ output: '部署摘要', runtime: 'doubao' })) as unknown as ScheduledPromptFire;
    const trigger = new ScheduledWebhookTrigger({
      store,
      fire,
      onRunSettled: (_prompt, run) => seen.push({ status: run.status, trigger: run.trigger }),
    });

    const accepted = await trigger.handle(prompt, 'notify-ok', {}, NOW);
    expect(accepted.kind).toBe('accepted');
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toEqual({ status: 'done', trigger: 'webhook' });
  });

  it('notifies onRunSettled when the webhook run fails too (6.10)', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const seen: Array<{ status: string; failureKind?: string | undefined }> = [];
    const fire = vi.fn(async () => {
      throw new Error('runtime "doubao" timed out after 600s');
    }) as unknown as ScheduledPromptFire;
    const trigger = new ScheduledWebhookTrigger({
      store,
      fire,
      onRunSettled: (_prompt, run) => seen.push({ status: run.status, failureKind: run.failureKind }),
    });

    const accepted = await trigger.handle(prompt, 'notify-fail', {}, NOW);
    expect(accepted.kind).toBe('accepted');
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toEqual({ status: 'failed', failureKind: 'timeout' });
  });

  it('consumes the key when the accepted run fails, so a retry returns the failed run', async () => {
    const store = new MemoryScheduledPromptStore();
    const prompt = createWebhookPrompt(store);
    const onError = vi.fn();
    const fire = vi.fn(async () => {
      throw new Error('runtime "doubao" timed out after 600s');
    }) as unknown as ScheduledPromptFire;
    const trigger = new ScheduledWebhookTrigger({ store, fire, onError });

    const accepted = await trigger.handle(prompt, 'fail-key', {}, NOW);
    expect(accepted.kind).toBe('accepted');
    await vi.waitFor(() => {
      expect(store.listRuns(prompt.id)[0]?.status).toBe('failed');
    });
    expect(store.listRuns(prompt.id)[0]?.failureKind).toBe('timeout');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(store.get(prompt.id)?.lastError).toContain('timed out');

    const duplicate = await trigger.handle(prompt, 'fail-key', {}, NOW);
    expect(duplicate.kind).toBe('duplicate');
    if (duplicate.kind === 'duplicate') expect(duplicate.run.status).toBe('failed');
    expect(fire).toHaveBeenCalledTimes(1);
  });
});
