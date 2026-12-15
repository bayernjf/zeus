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
      hourLocal: 20,
      minuteLocal: 0,
      timezone: 'Asia/Shanghai',
    },
    new Date('2026-12-01T00:00:00Z'),
  );
}

const answer = { output: '1. deploy — 部署 …', runtime: 'doubao', durationMs: 1200 };

describe('ScheduledPromptRunner', () => {
  it('fires a due prompt once and records the answer', async () => {
    const store = makeStore();
    const created = seed(store);
    const fire = vi.fn(async () => answer);
    const runner = new ScheduledPromptRunner({ store, fire });

    const result = await runner.tick(new Date('2026-12-15T12:00:00Z'));

    expect(result.fired).toEqual([
      { id: created.id, name: '每日英语单词', runtime: 'doubao', chars: answer.output.length },
    ]);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.get(created.id)?.lastFiredKey).toBe('2026-12-15T20:00');
    const [run] = store.listRuns(created.id);
    expect(run?.output).toBe(answer.output);
    expect(run?.runtime).toBe('doubao');
    expect(run?.durationMs).toBe(1200);
    expect(run?.trigger).toBe('schedule');
  });

  it('does not fire twice in the same window', async () => {
    const store = makeStore();
    seed(store);
    const fire = vi.fn(async () => answer);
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
      throw new Error('runtime "doubao" exited 1: quota exhausted');
    });
    const onError = vi.fn();
    const runner = new ScheduledPromptRunner({ store, fire, onError });

    const first = await runner.tick(new Date('2026-12-15T12:00:00Z'));
    const second = await runner.tick(new Date('2026-12-15T12:00:30Z'));

    expect(first.failed).toEqual([
      {
        id: created.id,
        name: '每日英语单词',
        error: 'runtime "doubao" exited 1: quota exhausted',
        // "quota exhausted" is a throttle story: the fix is to wait, not to debug.
        failureKind: 'rate_limit',
      },
    ]);
    expect(second.failed).toEqual([]);
    expect(fire).toHaveBeenCalledTimes(1);
    expect(store.get(created.id)?.lastError).toBe('runtime "doubao" exited 1: quota exhausted');
    expect(onError).toHaveBeenCalledTimes(1);
    // The failure is still a run row, so the history shows what went wrong.
    const [run] = store.listRuns(created.id);
    expect(run?.error).toContain('quota exhausted');
    expect(run?.output).toBeUndefined();
  });

  it('leaves prompts outside their window alone', async () => {
    const store = makeStore();
    seed(store);
    const fire = vi.fn(async () => answer);
    const runner = new ScheduledPromptRunner({ store, fire });

    const result = await runner.tick(new Date('2026-12-15T11:59:00Z'));

    expect(result).toEqual({ fired: [], failed: [] });
    expect(fire).not.toHaveBeenCalled();
  });

  it('skips overlapping ticks instead of firing twice on a slow runtime', async () => {
    const store = makeStore();
    seed(store);
    let release: (() => void) | undefined;
    const fire = vi.fn(
      () =>
        new Promise<typeof answer>(resolve => {
          release = () => resolve(answer);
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