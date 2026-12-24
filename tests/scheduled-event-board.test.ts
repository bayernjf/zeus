import { describe, expect, it, vi } from 'vitest';
import { BoardService } from '../src/board/service.js';
import { MemoryBoardStore } from '../src/board/store.js';
import { MemoryScheduledPromptStore } from '../src/core/persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledEventTrigger } from '../src/core/org/scheduled-event-trigger.js';
import { boardStatusEvent } from '../src/core/org/scheduled-board-events.js';
import type { ScheduledPromptFire } from '../src/core/org/scheduled-prompt-runner.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');

/**
 * The whole event path in one file: a card changes column, the change becomes
 * an event, the event wakes the prompt that waits for it.
 */
function harness() {
  const store = new MemoryScheduledPromptStore();
  const prompt = store.create(
    {
      organizationId: 'org:test',
      name: '评审要点',
      prompt: '写一份这张卡的评审要点',
      triggerKind: 'event',
      eventName: 'board.task.review',
      runtime: 'doubao',
    },
    NOW,
  );
  const fire = vi.fn(async () => ({ output: '要点：改动集中在鉴权路径', runtime: 'doubao', durationMs: 8 }));
  const trigger = new ScheduledEventTrigger({ store, fire: fire as unknown as ScheduledPromptFire });
  let tick = 0;
  const board = new BoardService({
    store: new MemoryBoardStore(),
    agents: () => ['doubao'],
    employees: async () => [],
    now: () => `2026-12-24T10:00:0${tick++}.000Z`,
    onStatusChange: change => {
      const event = boardStatusEvent(change);
      if (event) void trigger.handle(event);
    },
  });
  return { store, prompt, board, fire };
}

describe('a card entering review wakes the review prompt', () => {
  it('runs the prompt and records the answer', async () => {
    const { store, prompt, board, fire } = harness();
    const card = await board.create({ title: '每日巡检', organizationId: 'org:test' });

    board.setStatus(card.id, 'in_review');
    // The dispatch is detached; give it a turn to finish.
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fire).toHaveBeenCalledTimes(1);
    const runs = store.listRuns(prompt.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe('event');
    expect(runs[0]?.output).toContain('鉴权');
  });

  it('does not wake the prompt for another column', async () => {
    const { board, fire } = harness();
    const card = await board.create({ title: '每日巡检', organizationId: 'org:test' });

    board.setStatus(card.id, 'in_progress');
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fire).not.toHaveBeenCalled();
  });

  it('does not wake the prompt for a card in another organization', async () => {
    const { board, fire } = harness();
    const card = await board.create({ title: '每日巡检', organizationId: 'org:other' });

    board.setStatus(card.id, 'in_review');
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fire).not.toHaveBeenCalled();
  });

  it('wakes the prompt again when the card comes back to review', async () => {
    const { board, fire } = harness();
    const card = await board.create({ title: '每日巡检', organizationId: 'org:test' });

    board.setStatus(card.id, 'in_review');
    await new Promise(resolve => setTimeout(resolve, 0));
    board.setStatus(card.id, 'todo');
    board.setStatus(card.id, 'in_review');
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fire).toHaveBeenCalledTimes(2);
  });
});
