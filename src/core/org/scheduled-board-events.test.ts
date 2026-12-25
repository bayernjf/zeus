import { describe, expect, it } from 'vitest';
import { boardStatusEvent } from './scheduled-board-events.js';
import type { BoardStatusChangeLike } from './scheduled-board-events.js';

function change(overrides: Partial<BoardStatusChangeLike> = {}): BoardStatusChangeLike {
  return {
    task: { id: 'b-032', title: '每日巡检', organizationId: 'org:test' },
    from: 'todo',
    to: 'in_review',
    at: '2026-12-24T10:00:00.000Z',
    ...overrides,
  };
}

describe('boardStatusEvent', () => {
  it('maps a card entering review to the review event', () => {
    const event = boardStatusEvent(change());
    expect(event).toBeDefined();
    expect(event?.name).toBe('board.task.review');
    expect(event?.id).toBe('b-032@2026-12-24T10:00:00.000Z');
    expect(event?.summary).toBe('卡片 b-032《每日巡检》进入待评审');
    expect(event?.organizationId).toBe('org:test');
    expect(event?.details).toEqual({ 卡片: 'b-032', 标题: '每日巡检', 列: 'in_review' });
  });

  it('maps a card entering done to the done event', () => {
    const event = boardStatusEvent(change({ to: 'done' }));
    expect(event).toBeDefined();
    expect(event?.name).toBe('board.task.done');
    expect(event?.summary).toBe('卡片 b-032《每日巡检》已完成');
    expect(event?.details).toEqual({ 卡片: 'b-032', 标题: '每日巡检', 列: 'done' });
  });

  it('produces nothing for a column that no event cares about', () => {
    expect(boardStatusEvent(change({ to: 'backlog' }))).toBeUndefined();
    expect(boardStatusEvent(change({ to: 'todo' }))).toBeUndefined();
  });

  it('maps a card entering in_progress to board.task.started and blocked to board.task.blocked (6.3)', () => {
    const started = boardStatusEvent(change({ to: 'in_progress' }));
    expect(started?.name).toBe('board.task.started');
    expect(started?.summary).toBe('卡片 b-032《每日巡检》进入进行中');
    expect(started?.details).toEqual({ 卡片: 'b-032', 标题: '每日巡检', 列: 'in_progress' });
    const blocked = boardStatusEvent(change({ to: 'blocked' }));
    expect(blocked?.name).toBe('board.task.blocked');
    expect(blocked?.summary).toBe('卡片 b-032《每日巡检》进入阻塞');
    expect(blocked?.details).toEqual({ 卡片: 'b-032', 标题: '每日巡检', 列: 'blocked' });
  });

  it('produces nothing for a card without an organization', () => {
    expect(
      boardStatusEvent(change({ task: { id: 'b-032', title: '每日巡检' }, to: 'in_review' })),
    ).toBeUndefined();
    expect(
      boardStatusEvent(change({ task: { id: 'b-032', title: '每日巡检' }, to: 'done' })),
    ).toBeUndefined();
  });

  it('makes a second entry into the same column a new occurrence', () => {
    const first = boardStatusEvent(change({ to: 'done', at: '2026-12-24T10:00:00.000Z' }));
    const second = boardStatusEvent(change({ to: 'done', at: '2026-12-24T11:00:00.000Z' }));
    expect(first?.id).toBe('b-032@2026-12-24T10:00:00.000Z');
    expect(second?.id).toBe('b-032@2026-12-24T11:00:00.000Z');
    expect(first?.id).not.toBe(second?.id);
  });
});
