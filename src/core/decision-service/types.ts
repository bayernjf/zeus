import type { Grade, Impact, Reversibility } from '../types.js';
import type { Amount } from '../grading/policy.js';

/** Lifecycle status of a decision record (design §4.2). */
export type DecisionStatus = 'decided' | 'awaiting_approval' | 'blocked' | 'rejected';

/**
 * Where the record came from. `graded` (the default, and what older rows mean)
 * came through the policy grading path; `halt` was raised because a DAG run
 * stopped and needs an operator. A halt record carries no meaningful grade —
 * `kind` is the only honest discriminator, so reporting must filter on it
 * rather than counting halts into the D1-D3 bands.
 */
export type DecisionKind = 'graded' | 'halt';

/** Why a run is waiting, derived from the halt reason prefix or stated outright. */
export type HaltKind = 'human' | 'tool' | 'gate' | 'degraded';

/**
 * What an operator did about a halt. Deliberately wider than
 * `ApprovalVerdict`: `edit` and `scrap` both settle a review, but they settle
 * it differently from a plain approve/reject, and collapsing them would lose
 * that.
 */
export type HaltAction = 'approve' | 'edit' | 'reject' | 'scrap';

export type HaltInfo = {
  kind: HaltKind;
  runId: string;
  dagId: string;
  /** Node the run is parked on; null when the halt is not node-scoped. */
  nodeId: string | null;
  attempt?: number;
  reason: string | null;
  /** Text awaiting the decision, truncated to keep the queue listable. */
  preview?: string;
  previewTruncated?: boolean;
};

/** Processing mode derived from the grade (design §4.1). */
export type DecisionMode = 'auto' | 'approve-async' | 'approve-sync' | 'human-led';

export type ApprovalVerdict = 'approve' | 'reject';

/** How a decision finally settled. */
export type DecisionOutcome = 'auto' | 'approved' | 'rejected' | 'timed-out';

/** One approval action against a decision. */
export interface DecisionApprovalRecord {
  approver: string;
  verdict: ApprovalVerdict;
  comment?: string;
  at: string;
  /**
   * Halt reviews only: the fine-grained action. `verdict` stays the coarse
   * approve/reject axis so old readers keep working; this records whether the
   * operator accepted as-is, accepted after editing, rejected, or scrapped.
   */
  haltAction?: HaltAction;
  /** Content the operator substituted when the action was `edit`. */
  editedContent?: string;
}

/** Final settlement attached once a decision leaves the waiting states. */
export interface DecisionResult {
  outcome: DecisionOutcome;
  at: string;
  approver?: string;
  comment?: string;
}

/**
 * A graded business decision and its full lifecycle. Append-only approvals;
 * status transitions go through DecisionService so the SLA and audit chain
 * stay consistent.
 */
export interface DecisionRecord {
  id: string;
  intent: string;
  domain: string;
  amount?: Amount;
  riskTags?: string[];
  impact: Impact;
  reversibility: Reversibility;
  /** Opaque candidate proposal the agent already formed (D1+). */
  proposal?: unknown;
  idempotencyKey?: string;

  /** `graded` when absent (rows written before halts existed). */
  kind?: DecisionKind;
  /** Present exactly when `kind === 'halt'`. */
  halt?: HaltInfo;

  grade: Grade;
  mode: DecisionMode;
  status: DecisionStatus;
  ruleId: string;
  gradeReason: string;
  policyVersion: number;
  slaHours?: number;

  createdAt: string;
  updatedAt: string;
  /** Seq of the latest audit entry for this decision. */
  auditSeq: number;
  decidedAt?: string;
  /** Waiting records with an SLA first enter the pending-but-late window at
   *  this time: the record stays awaiting_approval/blocked and remains
   *  approvable/rejectable until the late-grace window closes it as
   *  timed-out. Absent on records that never breached their SLA. */
  lateAt?: string;
  /** Waiting records with an SLA expire at this ISO time. */
  timeoutAt?: string;
  result?: DecisionResult;
  approvals: DecisionApprovalRecord[];
}

/** Body of POST /api/v1/decisions/:id/approval. */
export interface ApprovalRequest {
  decision: ApprovalVerdict;
  approver: string;
  comment?: string;
}

/** Filters for GET /api/v1/decisions. */
export interface DecisionListFilter {
  domain?: string;
  status?: DecisionStatus;
}
