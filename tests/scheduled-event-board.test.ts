import { describe, expect, it, vi } from 'vitest';
import { BoardService } from '../src/board/service.js';
import { MemoryBoardStore } from '../src/board/store.js';
import { MemoryScheduledPromptStore } from '../src/core/persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledEventTrigger } from '../src/core/org/scheduled-event-trigger.js';
import { boardStatusEvent } from '../src/core/org/scheduled-board-events.js';
import type { ScheduledPromptFire } from '../src/core/org/scheduled-prompt-runner.js';
import type { ScheduledEvent, ScheduledEventName } from '../src/core/org/scheduled-triggers.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');

/**
 * The whole event path in one file: a card changes column, the change becomes
 * an event, the event wakes the prompt that waits for it.
 */
function harness(eventName: ScheduledEventName = 'board.task.review') {
  const store = new MemoryScheduledPromptStore();
  const prompt = store.create(
    {
      organizationId: 'org:test',
      name: `任务-${eventName}`,
      prompt: `处理事件 ${eventName}`,
      triggerKind: 'event',
      eventName,
      runtime: 'doubao',
    },
    NOW,
  );
  const fire = vi.fn(async (_prompt: unknown, _context?: ScheduledEvent) => ({
    output: '要点：改动集中在鉴权路径',
    runtime: 'doubao',
    durationMs: 8,
  }));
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

describe('a card entering done wakes the done prompt', () => {
  it('runs the prompt and records the answer with trigger event', async () => {
    const { store, prompt, board, fire } = harness('board.task.done');
    const card = await board.create({ title: '每日巡检', organizationId: 'org:test' });

    board.setStatus(card.id, 'done');
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fire).toHaveBeenCalledTimes(1);
    // The fire mock takes (prompt, event); the event must be the done one.
    const eventArg = fire.mock.calls[0]?.[1];
    expect(eventArg?.name).toBe('board.task.done');
    const runs = store.listRuns(prompt.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.trigger).toBe('event');
  });

  it('does not wake the done prompt for a review move', async () => {
    const { board, fire } = harness('board.task.done');
    const card = await board.create({ title: '每日巡检', organizationId: 'org:test' });

    board.setStatus(card.id, 'in_review');
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(fire).not.toHaveBeenCalled();
  });
});

describe('6.3 new board event kinds', () => {
  it('wakes a board.task.started prompt on in_progress and a board.task.blocked prompt on blocked', async () => {
    const startedHarness = harness('board.task.started');
    const startedCard = await startedHarness.board.create({ title: '开工卡', organizationId: 'org:test' });
    startedHarness.board.setStatus(startedCard.id, 'in_progress');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(startedHarness.fire).toHaveBeenCalledTimes(1);
    expect(startedHarness.fire.mock.calls[0]?.[1]?.name).toBe('board.task.started');
    expect(startedHarness.fire.mock.calls[0]?.[1]?.summary).toContain('进入进行中');

    const blockedHarness = harness('board.task.blocked');
    const blockedCard = await blockedHarness.board.create({ title: '阻塞卡', organizationId: 'org:test' });
    blockedHarness.board.setStatus(blockedCard.id, 'blocked');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(blockedHarness.fire).toHaveBeenCalledTimes(1);
    expect(blockedHarness.fire.mock.calls[0]?.[1]).toMatchObject({ name: 'board.task.blocked' });
  });

  it('does not wake a started prompt for backlog or review columns', async () => {
    const { board, fire } = harness('board.task.started');
    const card = await board.create({ title: '不误触卡', organizationId: 'org:test' });
    board.setStatus(card.id, 'in_review');
    board.setStatus(card.id, 'todo');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fire).not.toHaveBeenCalled();
  });
});
