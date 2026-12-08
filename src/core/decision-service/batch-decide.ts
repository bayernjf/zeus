// Batch decision parsing for the review queue.
//
// A review queue decides many halted runs at once, and two failure shapes must
// stay distinct: a malformed body is a hard 400 for the whole request, while a
// well-formed body naming an unknown run is reported per item so the other rows
// still settle. This parser owns the first half only — it never touches storage.
//
// Ported from the source product's `parseDecisions`, including two details that
// look incidental and are not: non-string entries in `approveTools` are dropped
// rather than rejecting the item, and the error names the offending row so an
// operator with 40 queued runs knows which one to look at.

import type { HaltAction } from './types.js';

export const MAX_DECISIONS_PER_CALL = 50;

const ACTIONS: readonly HaltAction[] = ['approve', 'edit', 'reject', 'scrap'];

export type BatchDecision = {
  runId: string;
  action: HaltAction;
  /** Operator-corrected payload, per node id. */
  editOutput?: Record<string, string>;
  /** Tools the operator clears for this run. */
  approveTools?: string[];
};

export type BatchDecideParse = {
  decisions?: BatchDecision[];
  error?: string;
};

function asStringMap(value: unknown): Record<string, string> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') out[key] = entry;
  }
  return out;
}

export function parseDecisionBatch(body: unknown): BatchDecideParse {
  if (!Array.isArray(body)) return { error: 'body must be an array of decisions' };
  if (body.length === 0) return { error: 'at least one decision is required' };
  if (body.length > MAX_DECISIONS_PER_CALL) {
    return { error: `at most ${String(MAX_DECISIONS_PER_CALL)} decisions per call, got ${String(body.length)}` };
  }

  const decisions: BatchDecision[] = [];
  for (let index = 0; index < body.length; index += 1) {
    const item = body[index] as Record<string, unknown> | null | undefined;
    const at = `decision ${String(index + 1)}`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `${at}: expected an object` };
    }
    const runId = item['runId'];
    if (typeof runId !== 'string' || runId.length === 0) {
      return { error: `${at}: runId must be a non-empty string` };
    }
    const action = item['action'];
    if (typeof action !== 'string' || !ACTIONS.includes(action as HaltAction)) {
      return { error: `${at}: action must be one of ${ACTIONS.join(' / ')}` };
    }
    const editOutput = asStringMap(item['editOutput']);
    const approveTools = Array.isArray(item['approveTools'])
      ? item['approveTools'].filter((entry): entry is string => typeof entry === 'string')
      : undefined;
    decisions.push({
      runId,
      action: action as HaltAction,
      ...(editOutput !== undefined && Object.keys(editOutput).length > 0 ? { editOutput } : {}),
      ...(approveTools !== undefined ? { approveTools } : {}),
    });
  }
  return { decisions };
}
