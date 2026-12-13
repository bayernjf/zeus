/**
 * Participant projection: adapters, positions and Agent Profiles land in the
 * same list, because the board has one "who runs this card" question.
 */
import { describe, expect, it } from 'vitest';
import { participantsFromPositions } from './participants.js';
import type { Position } from '../core/org/types.js';

const position = (over: Partial<Position>): Position =>
  ({
    id: 'pos-ui',
    organizationId: 'org-1',
    departmentId: 'dept-1',
    name: 'ui',
    allowedTools: ['apollo:run-codex'],
    decisionScope: 'D2',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as Position;

describe('participantsFromPositions', () => {
  it('adds profiles after adapters, carrying their base agent', () => {
    const list = participantsFromPositions(
      [position({ agentId: 'codex' })],
      ['doubao'],
      [{ id: 'reviewer', name: '代码审核员', baseAgentId: 'doubao' }],
    );
    expect(list.map((p) => p.id)).toEqual(['codex', 'doubao', 'reviewer', 'pos-ui']);
    expect(list.find((p) => p.id === 'reviewer')).toMatchObject({
      type: 'agent',
      name: '代码审核员',
      baseAgentId: 'doubao',
    });
  });

  it('keeps a real adapter when a profile reuses its id', () => {
    const list = participantsFromPositions(
      [],
      ['codebuddy'],
      [{ id: 'codebuddy', name: 'shadow', baseAgentId: 'doubao' }],
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({ type: 'agent', id: 'codebuddy', name: 'codebuddy' });
  });

  it('fills the base agent for a profile a position already bound', () => {
    const list = participantsFromPositions(
      [position({ agentId: 'reviewer' })],
      [],
      [{ id: 'reviewer', name: '代码审核员', baseAgentId: 'doubao' }],
    );
    expect(list.map((p) => p.id)).toEqual(['reviewer', 'pos-ui']);
    expect(list[0]).toMatchObject({ type: 'agent', id: 'reviewer', baseAgentId: 'doubao' });
    expect(list[1]).toMatchObject({ type: 'role', id: 'pos-ui' });
  });
});
