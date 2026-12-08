/**
 * Halt reviews — the operator side of a run that stopped and needs a decision.
 *
 * agent-world had a dedicated `reviews` queue: human / tool / gate / degraded
 * halts, four settle actions, and a content preview. zeus already has the
 * queue plumbing (decision-service: awaiting_approval, SLA, audit chain,
 * approve/reject, webhook), so nothing here is a second store — this module
 * only supplies the pure parts: classification, preview truncation, and
 * request validation.
 *
 * The four actions are deliberately wider than approve/reject. `edit` accepts
 * an operator-corrected payload, and `scrap` throws the run's work away; both
 * settle the review but neither is a plain accept or reject.
 */

import type { HaltAction, HaltKind } from './types.js';

/**
 * Preview cap: a pending review can be a whole document and the queue lists
 * many at once. Same value agent-world used, so operator muscle memory and
 * existing screenshots still line up.
 */
export const PREVIEW_CHARS = 1200;

/**
 * Derive the halt kind from the reason the engine recorded. The prefixes are
 * the contract with the halt sites; anything unrecognized is a gate halt
 * (a quality verdict), which is the safest default since it never auto-accepts.
 */
export function classifyHalt(reason: string | null | undefined): HaltKind {
  if (!reason) return 'gate';
  if (reason.startsWith('human:')) return 'human';
  if (reason.startsWith('dangerous-tool:')) return 'tool';
  if (reason.startsWith('degraded:')) return 'degraded';
  return 'gate';
}

/** Truncate the content an operator is being asked to judge. */
export function previewContent(
  content: string | null | undefined,
  limit: number = PREVIEW_CHARS,
): { preview: string | null; truncated: boolean } {
  if (content === null || content === undefined) return { preview: null, truncated: false };
  if (content.length <= limit) return { preview: content, truncated: false };
  return { preview: content.slice(0, limit), truncated: true };
}

/** What a caller must supply to park a run in the queue. */
export type HaltRaiseRequest = {
  runId: string;
  dagId: string;
  /** Node the run stopped on; omit for whole-run halts. */
  nodeId?: string | null;
  attempt?: number;
  /** Stated outright, or derived from `reason` when absent. */
  kind?: HaltKind;
  reason?: string | null;
  /** Content awaiting the decision (a human node's upstream output). */
  content?: string | null;
  domain?: string;
  intent?: string;
  requester?: string;
  idempotencyKey?: string;
};

const HALT_KINDS: readonly HaltKind[] = ['human', 'tool', 'gate', 'degraded'];
const HALT_ACTIONS: readonly HaltAction[] = ['approve', 'edit', 'reject', 'scrap'];

/** Validate a raise request. Returns every issue found, not just the first. */
export function validateHaltRaiseRequest(value: unknown): string[] {
  const out: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ['halt request: expected an object'];
  }
  const body = value as Record<string, unknown>;
  if (typeof body['runId'] !== 'string' || body['runId'] === '') out.push('halt.runId: expected a non-empty string');
  if (typeof body['dagId'] !== 'string' || body['dagId'] === '') out.push('halt.dagId: expected a non-empty string');
  if (body['nodeId'] !== undefined && body['nodeId'] !== null && typeof body['nodeId'] !== 'string') {
    out.push('halt.nodeId: expected a string or null');
  }
  if (body['attempt'] !== undefined && (typeof body['attempt'] !== 'number' || !Number.isInteger(body['attempt']) || body['attempt'] < 1)) {
    out.push('halt.attempt: expected an integer >= 1');
  }
  if (body['kind'] !== undefined && !HALT_KINDS.includes(body['kind'] as HaltKind)) {
    out.push(`halt.kind: expected ${HALT_KINDS.join('/')}`);
  }
  if (body['reason'] !== undefined && body['reason'] !== null && typeof body['reason'] !== 'string') {
    out.push('halt.reason: expected a string or null');
  }
  if (body['content'] !== undefined && body['content'] !== null && typeof body['content'] !== 'string') {
    out.push('halt.content: expected a string or null');
  }
  return out;
}

/** How an operator settles a halt. */
export type HaltResolution = {
  action: HaltAction;
  approver: string;
  comment?: string;
  /**
   * Required for `edit`: the content that should replace what the run produced.
   * Ignored for the other three actions.
   */
  editedContent?: string;
};

/** Validate a resolve request. */
export function validateHaltResolution(value: unknown): string[] {
  const out: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ['halt resolution: expected an object'];
  }
  const body = value as Record<string, unknown>;
  if (!HALT_ACTIONS.includes(body['action'] as HaltAction)) {
    out.push(`resolution.action: expected ${HALT_ACTIONS.join('/')}`);
  }
  if (typeof body['approver'] !== 'string' || body['approver'] === '') {
    out.push('resolution.approver: expected a non-empty string');
  }
  if (body['comment'] !== undefined && typeof body['comment'] !== 'string') {
    out.push('resolution.comment: expected a string');
  }
  if (body['action'] === 'edit') {
    if (typeof body['editedContent'] !== 'string' || body['editedContent'].trim() === '') {
      out.push('resolution.editedContent: required and non-empty when action is edit');
    }
  } else if (body['editedContent'] !== undefined) {
    out.push('resolution.editedContent: only valid when action is edit');
  }
  return out;
}

/**
 * The coarse approve/reject axis an `HaltAction` maps onto.
 *
 * `edit` is an approval: the operator accepted the work after fixing it.
 * `scrap` is a rejection: the work is thrown away. Keeping this mapping
 * explicit is what lets halt reviews reuse the existing verdict machinery.
 */
export function verdictForAction(action: HaltAction): 'approve' | 'reject' {
  return action === 'approve' || action === 'edit' ? 'approve' : 'reject';
}

/** Whether the action lets the run resume (as opposed to ending it). */
export function actionResumesRun(action: HaltAction): boolean {
  return action === 'approve' || action === 'edit';
}
