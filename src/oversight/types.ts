import type { DataDomainType } from '../a2a/types.js';
import type { Conflict } from '../core/orchestrator/types.js';
import type { InterruptLevel } from './interrupt.js';

/** A executor task stopped at input-required and is asking the human operator to decide. */
export type EscalationStatus = 'pending' | 'approved' | 'rejected';

/** task-input: one executor task paused at input-required (E6.1).
 *  intent-conflict: the fan-out split across stances and the rule could not conclude (E6.2).
 *  memory-dispute: consolidation found contradictory facts it could not rule on.
 *  delegation-limit: an unattended watch fire hit a delegation-contract ceiling
 *  (self-host loop §4.2): no outbound dispatch happened; the operator answers by
 *  issuing a new contract or switching the watch intent to plan.
 *  guardrail-content (S8 V3, design-guardrails §5): an execute-mode intent's
 *  assembled content hit an external-url / credential signal. No outbound
 *  dispatch happened; the operator decides whether the crossing may proceed. */
export type EscalationKind = 'task-input' | 'intent-conflict' | 'memory-dispute' | 'delegation-limit' | 'guardrail-content';

export type Escalation = {
  id: string;
  kind: EscalationKind;
  runId: string;
  /** task-input: the pausing executor; intent-conflict: '(intent)' (no single executor). */
  executor: string;
  skill: string;
  /** task-input only: the executor-side task to cancel on rejection. */
  taskId?: string;
  dataDomain: DataDomainType;
  /** Why the executor escalated: taken from the terminal input-required event's
   *  x-zeus-escalation payload, with a neutral fallback. */
  reason: string;
  /** task-input: executor-offered options; intent-conflict: the competing stances. */
  options: string[];
  status: EscalationStatus;
  createdAt: string;
  decidedAt?: string;
  decisionNote?: string;
  /**
   * S10 V2 (design-hil §6): the interruption level assigned by the fixed
   * classification chain. Queue rows are L1 by construction (async entry,
   * never blocks other intents); L2 marks a stall that synchronously blocks on
   * the operator (no automatic path and downstream work depends on it). L0
   * never reaches the queue. Absent on rows recorded before V2.
   */
  interruptLevel?: InterruptLevel;
  /** intent-conflict only. */
  intentId?: string;
  stances?: Conflict['stances'];
  /** Set when an intent-conflict is approved: the stance the operator accepted. */
  decidedStance?: string;
  /** memory-dispute only. */
  factId?: string;
  conflictingFacts?: string[];
  /** memory-dispute only: the connected dataDomain the disputed facts belong to, so
   *  the reliability write-back can resolve authors without a cross-domain scan. */
  dataDomainId?: string;
  /** delegation-limit only: the watch whose fire was refused. */
  watchId?: string;
  /** delegation-limit only: the delegation contract the fire derived from. */
  delegationId?: string;
  /** delegation-limit only: which ceiling/guard refused the child ticket. */
  limitReason?: string;
  /** guardrail-content only: the deterministic signals that escalated the intent. */
  signals?: string[];
  /** guardrail-content only: the data boundary the content carried. */
  boundary?: string;
};

export type OversightAuditEntry = {
  ts: string;
  escalationId: string;
  runId: string;
  executor: string;
  action: 'escalated' | 'approved' | 'rejected';
  note?: string;
  /** Set when a rejection's downstream task cancel failed. */
  detail?: string;
  /** Set when an intent-conflict is decided. */
  decidedStance?: string;
  /** S10 V2: interruption level carried on the `escalated` action. */
  interruptLevel?: InterruptLevel;
};

/** Rejection cancels the executor-side task; wired to Dispatcher.cancel in production. */
export type CancelTaskFn = (executor: string, taskId: string) => Promise<unknown>;
