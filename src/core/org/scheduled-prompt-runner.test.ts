import { describe, expect, it, vi } from 'vitest';
import { MemoryScheduledPromptStore } from '../persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledPromptRunner } from './scheduled-prompt-runner.js';
import { ScheduledFireGuard } from './scheduled-fire-guard.js';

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

  it('hands a settled run to onRunSettled on success and failure (6.10)', async () => {
    const store = makeStore();
    const ok = seed(store);
    const seen: Array<{ promptId: string; status: string; output?: string | undefined; trigger: string }> = [];
    const runner = new ScheduledPromptRunner({
      store,
      fire: vi.fn(async () => answer),
      onRunSettled: (prompt, run) => seen.push({ promptId: prompt.id, status: run.status, output: run.output, trigger: run.trigger }),
    });
    await runner.tick(new Date('2026-12-15T12:00:00Z'));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ promptId: ok.id, status: 'done', output: answer.output, trigger: 'schedule' });

    const failStore = makeStore();
    const bad = seed(failStore);
    const failed: Array<{ promptId: string; status: string; failureKind?: string | undefined }> = [];
    const failingRunner = new ScheduledPromptRunner({
      store: failStore,
      fire: vi.fn(async () => {
        throw new Error('runtime "doubao" exited 1: quota exhausted');
      }),
      onRunSettled: (prompt, run) => failed.push({ promptId: prompt.id, status: run.status, failureKind: run.failureKind }),
    });
    await failingRunner.tick(new Date('2026-12-15T12:00:00Z'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ promptId: bad.id, status: 'failed', failureKind: 'rate_limit' });
  });

  it('does not let a throwing onRunSettled hook change the run outcome (6.10)', async () => {
    const store = makeStore();
    const created = seed(store);
    const runner = new ScheduledPromptRunner({
      store,
      fire: vi.fn(async () => answer),
      onRunSettled: () => {
        throw new Error('notifier exploded');
      },
    });

    const result = await runner.tick(new Date('2026-12-15T12:00:00Z'));

    expect(result.fired).toHaveLength(1);
    expect(result.failed).toEqual([]);
    expect(store.listRuns(created.id)[0]?.status).toBe('done');
  });

  it('leaves prompts outside their window alone', async () => {
    const store = makeStore();
    seed(store);
    const fire = vi.fn(async () => answer);
    const runner = new ScheduledPromptRunner({ store, fire });

    const result = await runner.tick(new Date('2026-12-15T11:59:00Z'));

    expect(result).toEqual({ fired: [], failed: [], skipped: [] });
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
    expect(overlapping).toEqual({ fired: [], failed: [], skipped: [] });

    release?.();
    const finished = await inFlight;
    expect(finished.fired).toHaveLength(1);
    expect(fire).toHaveBeenCalledTimes(1);
  });

  it('warns once per uncovered year when a skipHolidays prompt runs past coverage', async () => {
    const store = makeStore();
    store.create(
      {
        organizationId: 'org:test',
        name: '工作日简报',
        prompt: '生成今日简报',
        hourLocal: 9,
        minuteLocal: 0,
        timezone: 'Asia/Shanghai',
        weekdays: [1, 2, 3, 4, 5],
        skipHolidays: true,
      },
      new Date('2028-01-01T00:00:00Z'),
    );
    const onCalendarCoverageGap = vi.fn();
    const runner = new ScheduledPromptRunner({
      store,
      fire: vi.fn(async () => answer),
      onCalendarCoverageGap,
    });

    // 10:00 Shanghai, outside the 09:00 window, so nothing fires; only the
    // coverage gap is reported. The calendar carries no 2028 entries.
    await runner.tick(new Date('2028-02-16T02:00:00Z'));
    await runner.tick(new Date('2028-02-16T02:00:30Z'));

    expect(onCalendarCoverageGap).toHaveBeenCalledTimes(1);
    expect(String(onCalendarCoverageGap.mock.calls[0]?.[0])).toContain('2028');
  });
});
describe('ScheduledPromptRunner run lifecycle (P4-23)', () => {
  it('shows the run while the runtime is still working', async () => {
    const store = makeStore();
    const created = seed(store);
    let release: (() => void) | undefined;
    const fire = vi.fn(async () => {
      await new Promise<void>(resolve => {
        release = resolve;
      });
      return answer;
    });
    const runner = new ScheduledPromptRunner({ store, fire });

    const running = runner.tick(new Date('2026-12-15T12:00:00Z'));
    // The fire is in flight: the history and the prompt both say so.
    await Promise.resolve();
    expect(store.listRuns(created.id)[0]?.status).toBe('running');
    expect(store.get(created.id)?.runningSince).toBe('2026-12-15T12:00:00.000Z');

    release?.();
    await running;

    expect(store.listRuns(created.id)[0]?.status).toBe('done');
    expect(store.get(created.id)?.runningSince).toBeUndefined();
  });

  it('settles a failed run as failed, not as still running', async () => {
    const store = makeStore();
    const created = seed(store);
    const runner = new ScheduledPromptRunner({
      store,
      fire: vi.fn(async () => {
        throw new Error('runtime "doubao" timed out after 600s');
      }),
    });

    await runner.tick(new Date('2026-12-15T12:00:00Z'));

    const [run] = store.listRuns(created.id);
    expect(run?.status).toBe('failed');
    expect(run?.failureKind).toBe('timeout');
    expect(store.get(created.id)?.runningSince).toBeUndefined();
  });
});

describe('ScheduledPromptRunner single flight (P4-24)', () => {
  it('leaves a prompt alone while another fire for it is running', async () => {
    const store = makeStore();
    const created = seed(store);
    const guard = new ScheduledFireGuard();
    // Another fire holds the prompt (the row says so).
    store.markRunning(created.id, { at: '2026-12-15T11:59:00.000Z' });
    const fire = vi.fn(async () => answer);
    const runner = new ScheduledPromptRunner({ store, fire, guard });

    const result = await runner.tick(new Date('2026-12-15T12:00:00Z'));

    expect(fire).not.toHaveBeenCalled();
    expect(result.fired).toEqual([]);
    expect(result.skipped).toEqual([{ id: created.id, name: '每日英语单词' }]);
    // The window is still open: the next tick picks it up.
    expect(store.get(created.id)?.lastFiredKey).toBeUndefined();
  });

  it('takes the prompt again once the other fire finished', async () => {
    const store = makeStore();
    const created = seed(store);
    const guard = new ScheduledFireGuard();
    const fire = vi.fn(async () => answer);
    const runner = new ScheduledPromptRunner({ store, fire, guard });

    await runner.tick(new Date('2026-12-15T12:00:00Z'));

    expect(fire).toHaveBeenCalledTimes(1);
    expect(guard.isBusy(created.id)).toBe(false);
    expect(store.get(created.id)?.lastFiredKey).toBe('2026-12-15T20:00');
  });
});
