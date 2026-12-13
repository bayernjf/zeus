/**
 * Participant resolution for the board.
 *
 * The board does not keep its own roster: agents come from the runtime
 * registry, roles/positions come from the org service, teams are not modelled
 * in zeus yet. Bare ids resolve agent → role, then fall back to a human.
 */

import type { Position } from '../core/org/types.js';
import type { ParticipantRef, ParticipantType } from './model.js';

const PREFIXED_TYPES = new Set<ParticipantType>(['human', 'agent', 'role', 'team']);

export interface ParsedAtRef {
  type: ParticipantType | null;
  id: string;
}

/** Split `@agent:codex` / `@role:ui` / `@claude-code` into type + id. */
export function parseAtRef(raw: string): ParsedAtRef {
  const value = raw.startsWith('@') ? raw.slice(1) : raw;
  const colon = value.indexOf(':');
  if (colon > 0) {
    const head = value.slice(0, colon);
    const id = value.slice(colon + 1);
    if (PREFIXED_TYPES.has(head as ParticipantType)) {
      return { type: head as ParticipantType, id };
    }
  }
  return { type: null, id: value };
}

/** Resolve an @ reference against candidates ordered agent → role. */
export function resolveParticipant(
  raw: string,
  candidates: readonly ParticipantRef[],
): ParticipantRef {
  const { type, id } = parseAtRef(raw);
  if (!id) throw new Error(`empty @ reference: ${raw}`);
  if (type === 'human') return { type: 'human', id, name: id };
  if (type) {
    const found = candidates.find((c) => c.type === type && c.id === id);
    if (found) return found;
    throw new Error(`unknown ${type}: ${id}`);
  }
  const found = candidates.find((c) => c.id === id);
  if (found) return found;
  // Unknown bare id falls back to a human — the board keeps no human roster.
  return { type: 'human', id, name: id };
}

/**
 * Build the candidate list from bound positions: each position contributes a
 * `role` entry (the position itself) and an `agent` entry (its bound agent).
 * Agents are de-duplicated by id, first position wins.
 */
export function participantsFromPositions(
  positions: readonly Position[],
  extraAgents: readonly string[] = [],
): ParticipantRef[] {
  const agents = new Map<string, ParticipantRef>();
  const roles: ParticipantRef[] = [];
  for (const position of positions) {
    const agent = position.agentId;
    roles.push({
      type: 'role',
      id: position.id,
      name: agent ? `${position.name} · ${agent}` : position.name,
    });
    if (agent && !agents.has(agent)) {
      agents.set(agent, { type: 'agent', id: agent, name: agent });
    }
  }
  // The board offers every adapter the process can run, not only the ones a
  // position already binds: a runtime with no position yet is exactly the case
  // "I installed the CLI, where is it in the dropdown". The first run provisions
  // a position for it (see exec.ensurePositionForAgent), so the entry is
  // actionable rather than decorative.
  for (const agent of extraAgents) {
    if (agent && !agents.has(agent)) agents.set(agent, { type: 'agent', id: agent, name: agent });
  }
  return [...agents.values(), ...roles];
}
