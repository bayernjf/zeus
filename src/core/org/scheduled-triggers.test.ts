import { describe, expect, it } from 'vitest';
import {
  composeEventInstruction,
  eventKey,
  isScheduledEventName,
  normalizeEventName,
  normalizeTriggerKind,
  scheduledEventDefinition,
  SCHEDULED_EVENTS,
} from './scheduled-triggers.js';

describe('scheduled trigger kinds', () => {
  it('defaults to the wall clock and refuses anything else', () => {
    expect(normalizeTriggerKind(undefined)).toBe('schedule');
    expect(normalizeTriggerKind(null)).toBe('schedule');
    expect(normalizeTriggerKind('')).toBe('schedule');
    expect(normalizeTriggerKind('schedule')).toBe('schedule');
    expect(normalizeTriggerKind('event')).toBe('event');
    expect(() => normalizeTriggerKind('cron')).toThrow(/triggerKind/);
  });
});

describe('scheduled event catalog', () => {
  it('is closed: a known name resolves, an unknown one does not', () => {
    expect(isScheduledEventName('board.task.review')).toBe(true);
    expect(isScheduledEventName('board.task.done')).toBe(true);
    expect(isScheduledEventName('board.task.deleted')).toBe(false);
    expect(scheduledEventDefinition('board.task.review')?.label).toBeTruthy();
    expect(scheduledEventDefinition('board.task.done')?.label).toBeTruthy();
    expect(scheduledEventDefinition('board.task.deleted')).toBeUndefined();
    // The catalog is the API contract; every entry needs a label and a sentence.
    for (const event of Object.values(SCHEDULED_EVENTS)) {
      expect(event.label.length).toBeGreaterThan(0);
      expect(event.description.length).toBeGreaterThan(0);
      expect(event.name).toBeTruthy();
    }
  });
});

describe('normalizeEventName', () => {
  it('requires a registered name for an event trigger', () => {
    expect(normalizeEventName('board.task.review', 'event')).toBe('board.task.review');
    expect(normalizeEventName('  board.task.review  ', 'event')).toBe('board.task.review');
    expect(() => normalizeEventName('', 'event')).toThrow(/eventName is required/);
    expect(() => normalizeEventName(undefined, 'event')).toThrow(/eventName is required/);
    expect(() => normalizeEventName('board.task.deleted', 'event')).toThrow(/unknown scheduled event/);
  });

  it('refuses an event name on a clock trigger', () => {
    expect(normalizeEventName(undefined, 'schedule')).toBeUndefined();
    expect(normalizeEventName(null, 'schedule')).toBeUndefined();
    expect(() => normalizeEventName('board.task.review', 'schedule')).toThrow(/only valid for event/);
  });
});

describe('eventKey', () => {
  it('is stable per occurrence and differs between occurrences', () => {
    expect(eventKey({ name: 'board.task.review', id: 'b-1@2026-12-24T10:00:00.000Z' }))
      .toBe('board.task.review:b-1@2026-12-24T10:00:00.000Z');
    expect(eventKey({ name: 'board.task.review', id: 'a' }))
      .not.toBe(eventKey({ name: 'board.task.review', id: 'b' }));
  });
});

describe('composeEventInstruction', () => {
  it('keeps the operator sentence first and appends the event context', () => {
    const text = composeEventInstruction('写一份这张卡的评审要点', {
      name: 'board.task.review',
      id: 'b-1@2026-12-24T10:00:00.000Z',
      at: '2026-12-24T10:00:00.000Z',
      summary: '卡片 b-1《每日巡检》进入待评审',
      details: { 卡片: 'b-1', 标题: '每日巡检' },
    });
    expect(text.startsWith('写一份这张卡的评审要点')).toBe(true);
    expect(text).toContain('事件 / event: board.task.review');
    expect(text).toContain('摘要 / summary: 卡片 b-1《每日巡检》进入待评审');
    expect(text).toContain('卡片: b-1');
    expect(text).toContain('标题: 每日巡检');
  });

  it('drops empty detail values instead of printing "key: undefined"', () => {
    const text = composeEventInstruction('做点什么', {
      name: 'board.task.review',
      id: 'x',
      at: '2026-12-24T10:00:00.000Z',
      summary: '',
      details: { 标题: '', 卡片: 'b-2' },
    });
    expect(text).not.toContain('标题:');
    expect(text).toContain('卡片: b-2');
  });
});
