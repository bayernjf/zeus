import { describe, expect, it } from 'vitest';
import {
  BOARD_TRANSITIONS,
  assertBoardTransition,
  mapOrgTaskStatus,
  nextBoardTaskId,
  type BoardTask,
} from './model.js';
import { parseAtRef, participantsFromPositions, resolveParticipant } from './participants.js';
import type { Position } from '../core/org/types.js';

function task(id: string): BoardTask {
  return {
    format: 'zeus-board-task',
    version: 1,
    id,
    title: id,
    status: 'backlog',
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
  };
}

function position(overrides: Partial<Position> = {}): Position {
  return {
    format: 'zeus-position',
    version: 1,
    id: 'pos-ui',
    organizationId: 'org-1',
    departmentId: 'dep-1',
    name: 'UI Engineer',
    responsibilities: [],
    requiredSkills: [],
    allowedTools: [],
    decisionScope: 'D1',
    createdAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

describe('board model', () => {
  it('keeps apollo six-state transitions', () => {
    expect(BOARD_TRANSITIONS.backlog).toEqual(['todo']);
    expect(BOARD_TRANSITIONS.done).toEqual([]);
    expect(() => assertBoardTransition('todo', 'done')).toThrow(/illegal/);
    expect(() => assertBoardTransition('in_review', 'done')).not.toThrow();
    expect(() => assertBoardTransition('done', 'todo')).toThrow(/illegal/);
  });

  it('maps org task states without inventing a shared machine', () => {
    expect(mapOrgTaskStatus('pending')).toBe('todo');
    expect(mapOrgTaskStatus('running')).toBe('in_progress');
    expect(mapOrgTaskStatus('awaiting_decision')).toBe('in_review');
    expect(mapOrgTaskStatus('done')).toBe('done');
    expect(mapOrgTaskStatus('failed')).toBe('blocked');
    expect(mapOrgTaskStatus('cancelled')).toBe('todo');
    expect(() => mapOrgTaskStatus('elsewhere')).toThrow(/unknown/);
  });

  it('continues the b-### sequence', () => {
    expect(nextBoardTaskId([])).toBe('b-001');
    expect(nextBoardTaskId([task('b-001'), task('b-007')])).toBe('b-008');
    expect(nextBoardTaskId([{ ...task('b-010'), id: 'x' }])).toBe('b-001');
  });
});

describe('board participants', () => {
  it('parses typed and bare @ refs', () => {
    expect(parseAtRef('@agent:codex')).toEqual({ type: 'agent', id: 'codex' });
    expect(parseAtRef('@role:pos-ui')).toEqual({ type: 'role', id: 'pos-ui' });
    expect(parseAtRef('@human:jiang')).toEqual({ type: 'human', id: 'jiang' });
    expect(parseAtRef('@weird:value')).toEqual({ type: null, id: 'weird:value' });
    expect(parseAtRef('pos-ui')).toEqual({ type: null, id: 'pos-ui' });
  });

  it('resolves agent before role', () => {
    const candidates = [
      { type: 'agent' as const, id: 'codex', name: 'codex' },
      { type: 'role' as const, id: 'pos-ui', name: 'UI Engineer · codex' },
    ];
    expect(resolveParticipant('@codex', candidates)).toEqual(candidates[0]);
    expect(resolveParticipant('@pos-ui', candidates)).toEqual(candidates[1]);
    expect(resolveParticipant('@agent:codex', candidates)).toEqual(candidates[0]);
    expect(resolveParticipant('@role:pos-ui', candidates)).toEqual(candidates[1]);
    expect(() => resolveParticipant('@agent:nope', candidates)).toThrow(/unknown agent/);
  });

  it('falls back to a human for unknown bare ids', () => {
    expect(resolveParticipant('@alice', [])).toEqual({ type: 'human', id: 'alice', name: 'alice' });
  });

  it('derives agents and roles from positions without duplicates', () => {
    const participants = participantsFromPositions([
      position({ id: 'pos-a', name: 'A', agentId: 'codex' }),
      position({ id: 'pos-b', name: 'B', agentId: 'codex' }),
      position({ id: 'pos-c', name: 'C' }),
    ]);
    expect(participants.filter((p) => p.type === 'agent')).toEqual([
      { type: 'agent', id: 'codex', name: 'codex' },
    ]);
    expect(participants.filter((p) => p.type === 'role')).toHaveLength(3);
    expect(participants[1]?.name).toBe('A · codex');
  });
});
