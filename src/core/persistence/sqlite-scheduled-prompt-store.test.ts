import { describe, expect, it } from 'vitest';
import { MemoryScheduledPromptStore } from './sqlite-scheduled-prompt-store.js';
import type { CreateScheduledPromptInput } from '../org/scheduled-prompts.js';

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
