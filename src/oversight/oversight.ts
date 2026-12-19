import type { A2AEvent } from '../a2a/types.js';
import type { DispatchRequest, DispatchResult } from '../dispatch/dispatcher.js';
import type { Conflict } from '../core/orchestrator/types.js';
import { DomainError } from '../util/domain-error.js';
import type { CancelTaskFn, Escalation, EscalationKind, EscalationStatus, OversightAuditEntry } from './types.js';
import { classifyInterruption, type InterruptLevel } from './interrupt.js';

const FALLBACK_REASON = 'executor requests human input';

/**
 * S10 V2 default level for queue rows. Every escalation reaching the desk is by
 * construction an async entry (L1): it pends without occupying a concurrency
 * slot or blocking other intents. L2 rows are created only when a caller
 * supplies the classifier's stall verdict (no automatic path, downstream
 * depends on the result); L0 never reaches the queue.
 */
const QUEUE_DEFAULT_LEVEL: InterruptLevel = 1;

export class OversightError extends DomainError {}

export type OversightOptions = {
  now?: () => Date;
  newId?: () => string;
  cancelTask?: CancelTaskFn;
  audit?: (entry: OversightAuditEntry) => void;
  /** Fired after a operator decision is recorded (memory reliability write-back). */
  onDecided?: (escalation: Escalation) => void;
};

/**
 * Minimal oversight deck (A4): collects input-required escalations from executor
 * dispatches and lets the human operator approve or reject. Reject cancels the
 * executor-side task; approve records the decision so the caller can re-dispatch
 * with the human-supplied parameters (re-dispatch itself is the caller's job).
 */
export class OversightDesk {
  private escalations = new Map<string, Escalation>();
  private taskIndex = new Map<string, string>(); // taskId -> escalationId
  private conflictIndex = new Map<string, string>(); // intentId (or runId+skill) -> escalationId

  constructor(private options: OversightOptions = {}) {}

  private now(): Date {
    return this.options.now ? this.options.now() : new Date();
  }

  private newId(): string {
    return this.options.newId?.() ?? `esc-${crypto.randomUUID()}`;
  }

  /** Pull an escalation out of a finished dispatch. Idempotent per taskId:
   *  re-ingesting the same input-required task returns the existing record. */
  ingest(result: DispatchResult, request: DispatchRequest): Escalation | null {
    if (!result.ok) return null;
    if (result.task.status.state !== 'input-required') return null;

    const existingId = this.taskIndex.get(result.task.id);
    if (existingId) return this.get(existingId) ?? null;

    const { reason, options } = extractEscalation(result.events);
    const escalation: Escalation = {
      id: this.newId(),
      kind: 'task-input',
      runId: request.runId ?? result.task.metadata?.['x-zeus-runId']?.toString() ?? 'unknown',
      executor: request.executor ?? result.task.metadata?.['executor']?.toString() ?? '(auto)',
      skill: request.skill,
      taskId: result.task.id,
      dataDomain: request.dataDomain,
      reason,
      options,
      status: 'pending',
      createdAt: this.now().toISOString(),
      // S10 V2: a missing task input the skill declaration cannot complete is
      // an async queue entry by the fixed classification chain (design-hil §4).
      interruptLevel: classifyInterruption({ kind: 'task-input-missing' }),
    };
    this.escalations.set(escalation.id, escalation);
    this.taskIndex.set(escalation.taskId!, escalation.id);
    this.audit(escalation, 'escalated');
    return structuredClone(escalation);
  }

  /**
   * E6.2: accept an unresolved intent-level conflict (fan-out split the rule
   * could not conclude). Idempotent per intent (keyed by intentId when present,
   * else runId+skill): re-ingesting the same split returns the existing record.
   */
  ingestConflict(input: {
    intentId?: string;
    runId: string;
    skill: string;
    dataDomain: Escalation['dataDomain'];
    conflict: Conflict;
  }): Escalation {
    const key = input.intentId ?? `${input.runId}::${input.skill}`;
    const existingId = this.conflictIndex.get(key);
    if (existingId) return this.get(existingId)!;

    const escalation: Escalation = {
      id: this.newId(),
      kind: 'intent-conflict',
      runId: input.runId,
      executor: '(intent)',
      skill: input.skill,
      dataDomain: input.dataDomain,
      reason: input.conflict.reason,
      options: input.conflict.stances.map(stance => stance.stance),
      status: 'pending',
      createdAt: this.now().toISOString(),
      // S10 V2: only conflicts the arbitration rules cannot resolve reach this
      // desk (auto-resolvable splits are L0 and never ingested).
      interruptLevel: classifyInterruption({ kind: 'intent-conflict', autoResolvable: false }),
      ...(input.intentId ? { intentId: input.intentId } : {}),
      stances: structuredClone(input.conflict.stances),
    };
    this.escalations.set(escalation.id, escalation);
    this.conflictIndex.set(key, escalation.id);
    this.audit(escalation, 'escalated');
    return structuredClone(escalation);
  }

  /**
   * Memory P1: accept a dispute produced by consolidation. The id is the
   * consolidator's deterministic escalation id, so re-consolidating the same
   * dispute (same facts) returns the existing record.
   */
  ingestMemoryDispute(input: {
    id: string;
    runId: string;
    dataDomain: Escalation['dataDomain'];
    dataDomainId?: string;
    factId: string;
    conflictingFacts: string[];
    reason: string;
  }): Escalation {
    const existing = this.get(input.id);
    if (existing) return existing;

    const escalation: Escalation = {
      id: input.id,
      kind: 'memory-dispute',
      runId: input.runId,
      executor: '(memory)',
      skill: '(memory)',
      dataDomain: input.dataDomain,
      reason: input.reason,
      options: input.conflictingFacts,
      status: 'pending',
      createdAt: this.now().toISOString(),
      // S10 V2: a reliability dispute waits for an async ruling and never
      // blocks other intents; the classifier's signal set has no memory-dispute
      // variant (design-hil §5), so the queue default L1 applies by semantics.
      interruptLevel: QUEUE_DEFAULT_LEVEL,
      factId: input.factId,
      conflictingFacts: [...input.conflictingFacts],
      ...(input.dataDomainId ? { dataDomainId: input.dataDomainId } : {}),
    };
    this.escalations.set(escalation.id, escalation);
    this.audit(escalation, 'escalated');
    return structuredClone(escalation);
  }

  /**
   * Self-host loop §4.2: a watch's execute fire hit a delegation-contract
   * ceiling (no contract, revoked/window-ended, or a ticket/concurrency limit).
   * Nothing was dispatched. Idempotent per (watchId, delegationId, limitReason,
   * tickSeq): the same refused tick, replayed after a restart, must not flood
   * the desk with a new row every time.
   */
  ingestDelegationLimit(input: {
    watchId: string;
    delegationId?: string;
    skill: string;
    dataDomain: Escalation['dataDomain'];
    dataDomainId?: string;
    limitReason: string;
    tickSeq: number;
    /** S10 V2: level from the watch tick's classifier run; defaults to the
     *  no-covering-contract verdict (L1, design-hil §4). */
    interruptLevel?: InterruptLevel;
  }): Escalation {
    const key = `${input.watchId}::${input.delegationId ?? '(none)'}::${input.limitReason}::${input.tickSeq}`;
    const existingId = this.conflictIndex.get(key);
    if (existingId) return this.get(existingId)!;

    const escalation: Escalation = {
      id: this.newId(),
      kind: 'delegation-limit',
      runId: `watch:${input.watchId}:${input.tickSeq}`,
      executor: '(watch)',
      skill: input.skill,
      dataDomain: input.dataDomain,
      reason:
        `watch ${input.watchId} execute fire refused by delegation ` +
        `${input.delegationId ?? '(none)'}: ${input.limitReason}. ` +
        `Issue a new contract or switch the watch intent to plan.`,
      options: [],
      status: 'pending',
      createdAt: this.now().toISOString(),
      interruptLevel: input.interruptLevel
        ?? classifyInterruption({ kind: 'delegation-limit-hit', coveredByContract: false }),
      intentId: `watch:${input.watchId}:${input.tickSeq}`,
      watchId: input.watchId,
      ...(input.delegationId ? { delegationId: input.delegationId } : {}),
      limitReason: input.limitReason,
      ...(input.dataDomainId ? { dataDomainId: input.dataDomainId } : {}),
    };
    this.escalations.set(escalation.id, escalation);
    this.conflictIndex.set(key, escalation.id);
    this.audit(escalation, 'escalated');
    return structuredClone(escalation);
  }

  /**
   * S8 V3 (design-guardrails §5): an execute-mode intent's assembled content
   * hit a deterministic guardrail signal. Nothing was dispatched; the operator
   * decides whether the crossing may proceed. L1 by construction (an async
   * queue entry that never blocks other intents). Idempotent per intentId: the
   * same escalated execute intent, replayed, returns the existing record.
   */
  ingestGuardrail(input: {
    intentId: string;
    runId: string;
    skill: string;
    dataDomain: Escalation['dataDomain'];
    dataDomainId?: string;
    executors: string[];
    boundary: string;
    signals: readonly string[];
  }): Escalation {
    const key = `guardrail:${input.intentId}`;
    const existingId = this.conflictIndex.get(key);
    if (existingId) return this.get(existingId)!;

    const executorList = input.executors.length > 0 ? input.executors.join(',') : '(intent)';
    const escalation: Escalation = {
      id: this.newId(),
      kind: 'guardrail-content',
      runId: input.runId,
      executor: executorList,
      skill: input.skill,
      dataDomain: input.dataDomain,
      reason:
        `execute intent ${input.intentId} assembled content that must not run ` +
        `automatically (${input.boundary}): the deterministic signals ` +
        `${input.signals.join(', ') || '(none)'} were found. No outbound dispatch ` +
        `happened; approve to re-dispatch with operator judgment.`,
      options: ['approve', 'reject'],
      status: 'pending',
      createdAt: this.now().toISOString(),
      // L1 by construction (design-hil §6): an async queue entry, the operator
      // decides without blocking other intents.
      interruptLevel: QUEUE_DEFAULT_LEVEL,
      intentId: input.intentId,
      signals: [...input.signals],
      boundary: input.boundary,
      ...(input.dataDomainId ? { dataDomainId: input.dataDomainId } : {}),
    };
    this.escalations.set(escalation.id, escalation);
    this.conflictIndex.set(key, escalation.id);
    this.audit(escalation, 'escalated');
    return structuredClone(escalation);
  }

  /**
   * Queue view, optionally narrowed by status and/or kind. The kind filter
   * matters to the operator because a missing-parameter request and a memory
   * dispute arrive in one queue but demand completely different answers.
   */
  list(status?: EscalationStatus, kind?: EscalationKind): Escalation[] {
    const all = [...this.escalations.values()].map(entry => structuredClone(entry));
    return all.filter(entry =>
      (status === undefined || entry.status === status) &&
      (kind === undefined || entry.kind === kind));
  }

  /** E5.3: serializable snapshot of the escalation queue. */
  exportState(): Escalation[] {
    return [...this.escalations.values()].map(entry => structuredClone(entry));
  }

  /** E5.3: replace the queue from a snapshot, rebuilding the task/conflict indexes. */
  importState(escalations: Escalation[]): void {
    this.escalations = new Map();
    this.taskIndex = new Map();
    this.conflictIndex = new Map();
    for (const original of escalations) {
      const entry = structuredClone(original);
      this.escalations.set(entry.id, entry);
      if (entry.kind === 'task-input' && entry.taskId) {
        this.taskIndex.set(entry.taskId, entry.id);
      } else if (entry.kind === 'intent-conflict') {
        const key = entry.intentId ?? `${entry.runId}::${entry.skill}`;
        this.conflictIndex.set(key, entry.id);
      }
      // memory-dispute rows are keyed directly by their deterministic id.
      // delegation-limit rows rebuild their (watch, contract, reason, seq) key.
      if (entry.kind === 'delegation-limit' && entry.watchId) {
        const seqPart = entry.runId.split(':').pop() ?? '0';
        const key = `${entry.watchId}::${entry.delegationId ?? '(none)'}::${entry.limitReason ?? 'unknown'}::${seqPart}`;
        this.conflictIndex.set(key, entry.id);
      }
      // guardrail-content rows rebuild their per-intent key so a replay of the
      // same escalated execute intent resolves to the existing record.
      if (entry.kind === 'guardrail-content' && entry.intentId) {
        this.conflictIndex.set(`guardrail:${entry.intentId}`, entry.id);
      }
    }
  }

  get(id: string): Escalation | undefined {
    const entry = this.escalations.get(id);
    return entry ? structuredClone(entry) : undefined;
  }

  /** Operator approves continuing. note may carry the human-supplied parameters;
   *  the caller is responsible for the follow-up dispatch. */
  approve(id: string, note?: string): Escalation {
    return this.decide(id, 'approved', note);
  }

  /** E6.2: operator settles an intent-conflict by accepting one of the stances.
   *  The accepted stance is returned for the orchestrator to write back into the
   *  aggregated decision (applyConflictResolution). */
  decideConflict(id: string, stance: string, note?: string): Escalation {
    const current = this.requirePending(id);
    if (current.kind !== 'intent-conflict') {
      throw new OversightError(`escalation ${id} is ${current.kind}; use approve/reject`);
    }
    if (!current.stances?.some(entry => entry.stance === stance)) {
      throw new OversightError(`stance "${stance}" is not one of the conflict options: ${current.options.join(', ')}`);
    }
    const decided: Escalation = {
      ...current,
      status: 'approved',
      decidedAt: this.now().toISOString(),
      decidedStance: stance,
      ...(note !== undefined ? { decisionNote: note } : {}),
    };
    this.escalations.set(id, decided);
    this.audit(decided, 'approved', note, undefined, stance);
    this.options.onDecided?.(decided);
    return structuredClone(decided);
  }

  /** Operator rejects: record the decision. For a task-input escalation the
   *  executor-side task is cancelled; an intent-conflict has no single task to
   *  cancel (cancelling the whole intent is the orchestrator's job), so only the
   *  decision is recorded. If the cancel call fails the escalation stays pending. */
  async reject(id: string, note?: string): Promise<Escalation> {
    const current = this.requirePending(id);
    if (current.kind === 'task-input' && this.options.cancelTask && current.taskId) {
      try {
        await this.options.cancelTask(current.executor, current.taskId);
      } catch (error) {
        // C-audit 22: a failed downstream cancel is governance-relevant (the
        // executor-side task is still alive), so it must reach the audit trail
        // instead of dying with the thrown error. The escalation stays pending:
        // the caller can retry the rejection.
        const reason = error instanceof Error ? error.message : String(error);
        this.audit(current, 'rejected', note, `task cancel failed: ${reason}`);
        throw new OversightError(
          `cannot reject ${id}: task cancel failed (${reason}); escalation stays pending`,
          'conflict',
        );
      }
    }
    const decided: Escalation = {
      ...current,
      status: 'rejected',
      decidedAt: this.now().toISOString(),
      ...(note !== undefined ? { decisionNote: note } : {}),
    };
    this.escalations.set(id, decided);
    this.audit(decided, 'rejected', note);
    this.options.onDecided?.(decided);
    return structuredClone(decided);
  }

  private decide(id: string, status: Extract<EscalationStatus, 'approved'>, note?: string): Escalation {
    const current = this.requirePending(id);
    const decided: Escalation = {
      ...current,
      status,
      decidedAt: this.now().toISOString(),
      ...(note !== undefined ? { decisionNote: note } : {}),
    };
    this.escalations.set(id, decided);
    this.audit(decided, status, note);
    this.options.onDecided?.(decided);
    return structuredClone(decided);
  }

  private requirePending(id: string): Escalation {
    const entry = this.escalations.get(id);
    if (!entry) throw new OversightError(`unknown escalation: ${id}`, 'not-found');
    if (entry.status !== 'pending') {
      throw new OversightError(`escalation ${id} already ${entry.status}`, 'conflict');
    }
    return entry;
  }

  private audit(escalation: Escalation, action: OversightAuditEntry['action'], note?: string, detail?: string, decidedStance?: string): void {
    this.options.audit?.({
      ts: this.now().toISOString(),
      escalationId: escalation.id,
      runId: escalation.runId,
      executor: escalation.executor,
      action,
      ...(note ? { note } : {}),
      ...(detail ? { detail } : {}),
      ...(decidedStance ? { decidedStance } : {}),
      // S10 V2: the level rides the escalated action so the audit trail shows
      // whether a row pended asynchronously (L1) or blocked on the operator (L2).
      ...(action === 'escalated' && escalation.interruptLevel !== undefined
        ? { interruptLevel: escalation.interruptLevel }
        : {}),
    });
  }
}

/**
 * Assembly helper: bridge an Orchestrator's onConflict callback into the desk so
 * unresolved splits enter the oversight queue automatically. The orchestrator
 * never imports the desk (design: governance is injected, not hard-wired):
 *   new Orchestrator(lookup, dispatcher, { onConflict: conflictsToDesk(desk) })
 */
export function conflictsToDesk(
  desk: OversightDesk
): (conflicts: Conflict[], result: { intentId: string; runId: string; skill: string; dataDomain: Escalation['dataDomain'] }) => void {
  return (conflicts, result) => {
    for (const conflict of conflicts) {
      desk.ingestConflict({ intentId: result.intentId, runId: result.runId, skill: result.skill, dataDomain: result.dataDomain, conflict });
    }
  };
}

/** Find the terminal input-required status event and read its escalation payload. */
export function extractEscalation(events: A2AEvent[]): { reason: string; options: string[] } {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (!event) continue; // loop bound guarantees existence; defensive skip
    if (event.kind === 'status-update' && event.status.state === 'input-required') {
      const payload = event['x-zeus-escalation'];
      if (payload) {
        return { reason: payload.reason || FALLBACK_REASON, options: payload.options ?? [] };
      }
      return { reason: FALLBACK_REASON, options: [] };
    }
  }
  return { reason: FALLBACK_REASON, options: [] };
}
