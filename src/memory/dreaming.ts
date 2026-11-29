import { stableStringify } from './consolidate.js';
import type { FactRecord } from './types.js';

/**
 * AM-02 offline consolidation / dreaming (deterministic half).
 *
 * Compares what a transcript asserts against the current fact store and emits a
 * reviewable diff of proposed memory operations. This is deliberately
 * deterministic: it only recognises exact (subject, predicate) matches and
 * object inequality — semantic "does this contradict" judgment is out of scope
 * (model-based, later). `supersede` is folded into `correct` (both are "the
 * transcript carries a different object for the same subject/predicate").
 */

/** One assertion a transcript makes, with its source location for auditing. */
export interface TranscriptClaim {
  subject: string;
  predicate: string;
  object: unknown;
  occurredAt: string;
  /** Which record/page the claim came from, for the diff's evidence column. */
  transcriptRef: string;
}

export type DreamOperation =
  | { type: 'merge'; subject: string; predicate: string; object: unknown; transcriptRef: string }
  | { type: 'correct'; subject: string; predicate: string; from: unknown; to: unknown; transcriptRef: string }
  | { type: 'promote'; subject: string; predicate: string; factId: string; transcriptRef: string };

export interface DreamDiff {
  operations: DreamOperation[];
  transcriptClaims: number;
}

/**
 * Produce the diff. Rules, in order per transcript claim:
 *   - no memory fact shares (subject, predicate) → `merge` (new fact);
 *   - a fact shares (subject, predicate, object) and is quarantined → `promote`;
 *   - a fact shares (subject, predicate, object) and is already active → no-op;
 *   - a fact shares (subject, predicate) but a different object → `correct`.
 */
export function computeDreamDiff(facts: FactRecord[], claims: TranscriptClaim[]): DreamDiff {
  const operations: DreamOperation[] = [];
  for (const claim of claims) {
    const sameKey = facts.filter(
      f => f.subject === claim.subject && f.predicate === claim.predicate,
    );
    if (sameKey.length === 0) {
      operations.push({
        type: 'merge',
        subject: claim.subject,
        predicate: claim.predicate,
        object: claim.object,
        transcriptRef: claim.transcriptRef,
      });
      continue;
    }
    const matching = sameKey.find(f => stableStringify(f.object) === stableStringify(claim.object));
    if (matching) {
      if (matching.status === 'quarantined') {
        operations.push({
          type: 'promote',
          subject: claim.subject,
          predicate: claim.predicate,
          factId: matching.factId,
          transcriptRef: claim.transcriptRef,
        });
      }
      continue;
    }
    operations.push({
      type: 'correct',
      subject: claim.subject,
      predicate: claim.predicate,
      from: sameKey[0]!.object,
      to: claim.object,
      transcriptRef: claim.transcriptRef,
    });
  }
  return { operations, transcriptClaims: claims.length };
}
