/**
 * Participant resolution for the board.
 *
 * The board does not keep its own roster: candidates come from the org roster
 * (human and agent employees). Bare ids resolve employee first, then fall back
 * to a human so legacy free-text assignees stay readable.
 */

import type { Employee } from '../core/org/roster.js';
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
