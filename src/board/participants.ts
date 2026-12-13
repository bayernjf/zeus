/**
 * Participant resolution for the board.
 *
 * The board does not keep its own roster: agents come from the runtime
 * registry, roles/positions come from the org service, teams are not modelled
 * in zeus yet. Bare ids resolve agent → role, then fall back to a human.
 */

import type { Position } from '../core/org/types.js';
import type { Employee } from '../core/org/roster.js';
import type { ParticipantRef, ParticipantType } from './model.js';

const PREFIXED_TYPES = new Set<ParticipantType>(['human', 'agent', 'role', 'team']);

/**
 * The shape the board needs from an Agent Profile. Structural on purpose: the
 * board never imports the profile store, so any provider that can answer these
 * three fields is usable.
 */
export interface ParticipantProfile {
  id: string;
  name: string;
  baseAgentId: string;
}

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
 * `role` entry (the position itself). Agent Profiles contribute an `agent`
 * entry because a profile is the only way a runtime becomes assignable.
 *
 * Bare adapters are deliberately absent. A runtime is not a person or a role:
 * the board may only assign a position or a profile built on a runtime, so an
 * installed CLI cannot be dispatched by name without someone naming the role
 * first. `BoardService.resolveAssignable` turns a bare adapter id into a
 * targeted error instead of a generic "unknown agent".
 */
export function participantsFromPositions(
  positions: readonly Position[],
  extraProfiles: readonly ParticipantProfile[] = [],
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
  }
  for (const profile of extraProfiles) {
    if (!profile.id) continue;
    agents.set(profile.id, {
      type: 'agent',
      id: profile.id,
      name: profile.name,
      baseAgentId: profile.baseAgentId,
    });
  }
  return [...agents.values(), ...roles];
}

/**
 * Build the candidate list from the roster: an `agent` employee becomes an
 * `agent` entry (its baseAgentId is the profile runtime), a `human` employee
 * becomes a `human` entry. Disabled employees are never assignable.
 *
 * This is the phase-2 projection (design-org-model-phase2.md §5.2): Position
 * and bare runtime never appear; the board only offers employees.
 */
export function participantsFromEmployees(employees: readonly Employee[]): ParticipantRef[] {
  const refs: ParticipantRef[] = [];
  for (const employee of employees) {
    if (employee.status !== 'active') continue;
    if (employee.type === 'human') {
      refs.push({ type: 'human', id: employee.staffId, name: employee.name });
    } else {
      const baseAgentId = employee.profile?.runtimeId;
      refs.push({
        type: 'agent',
        id: employee.staffId,
        name: employee.name,
        ...(baseAgentId !== undefined ? { baseAgentId } : {}),
      });
    }
  }
  return refs;
}
