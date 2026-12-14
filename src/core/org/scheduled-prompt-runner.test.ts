import { describe, expect, it, vi } from 'vitest';
import { MemoryScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledPromptRunner } from './scheduled-prompt-runner.js';

function makeStore() {
  return new MemoryScheduledPromptStore();
}

function seed(store: MemoryScheduledPromptStore) {
  return store.create(
    {
      organizationId: 'org:test',
      name: '每日英语单词',
      prompt: '列出十个计算机行业职场英语单词并给例句',
      assignee: 'agent:emp-test',
      hourLocal: 20,
      minuteLocal: 0,
      timezone: 'Asia/Shanghai',
    },
    new Date('2026-12-01T00:00:00Z'),
  );
}

describe('ScheduledPromptRunner', () => {
  it('fires a due prompt once and records the card id', async () => {
    const store = makeStore();
    const created = seed(store);
    const fire = vi.fn(async () => 'b-100');
    const runner = new ScheduledPromptRunner({ store, fire });

    const result = await runner.tick(new Date('2026-12-15T12:00:00Z'));

    expect(result.fired).toEqual([{ id: created.id, name: '每日英语单词', cardId: 'b-100' }]);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.get(created.id)?.lastFiredKey).toBe('2026-12-15T20:00');
    expect(store.get(created.id)?.lastCardId).toBe('b-100');
  });

  it('does not fire twice in the same window', async () => {
    const store = makeStore();
    seed(store);
    const fire = vi.fn(async () => 'b-100');
    const runner = new ScheduledPromptRunner({ store, fire });

    await runner.tick(new Date('2026-12-15T12:00:30Z'));
    const second = await runner.tick(new Date('2026-12-15T12:00:45Z'));

    expect(fire).toHaveBeenCalledTimes(1);
    expect(second.fired).toEqual([]);
  });

  it('records a failure and does not retry it every tick', async () => {
    const store = makeStore();
    const created = seed(store);
    const fire = vi.fn(async () => {
      throw new Error('auriga is not assembled');
    });
    const onError = vi.fn();
    const runner = new ScheduledPromptRunner({ store, fire, onError });

    const first = await runner.tick(new Date('2026-12-15T12:00:00Z'));
    const second = await runner.tick(new Date('2026-12-15T12:00:30Z'));

    expect(first.failed).toEqual([
      { id: created.id, name: '每日英语单词', error: 'auriga is not assembled' },
    ]);
    expect(second.failed).toEqual([]);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.get(created.id)?.lastError).toBe('auriga is not assembled');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('leaves prompts outside their window alone', async () => {
    const store = makeStore();
    seed(store);
    const fire = vi.fn(async () => 'b-100');
    const runner = new ScheduledPromptRunner({ store, fire });

    const result = await runner.tick(new Date('2026-12-15T11:59:00Z'));

    expect(result).toEqual({ fired: [], failed: [] });
    expect(fire).not.toHaveBeenCalled();
  });

  it('skips overlapping ticks instead of firing twice on a slow dispatch', async () => {
    const store = makeStore();
    seed(store);
    let release: (() => void) | undefined;
    const fire = vi.fn(
      () =>
        new Promise<string>(resolve => {
          release = () => resolve('b-100');
        }),
    );
    const runner = new ScheduledPromptRunner({ store, fire });

    const inFlight = runner.tick(new Date('2026-12-15T12:00:00Z'));
    const overlapping = await runner.tick(new Date('2026-12-15T12:00:01Z'));
    expect(overlapping).toEqual({ fired: [], failed: [] });

    release?.();
    const finished = await inFlight;
    expect(finished.fired).toHaveLength(1);
    expect(fire).toHaveBeenCalledTimes(1);
  });
});