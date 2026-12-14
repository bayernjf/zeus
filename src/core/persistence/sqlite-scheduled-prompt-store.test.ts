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