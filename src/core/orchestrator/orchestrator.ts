import type { PushNotificationConfig, Task, TaskState } from '../../a2a/types.js';
import type { RosterVerifier } from '../signing.js';
import {
  verifyAndConsumeExecutionDelegation,
  type ExecutionDelegation,
  type ExecutionDelegationNonceLedger,
} from '../../delegation/execution-delegation.js';
import { arbitrateConflict } from './arbitration.js';
import { aggregate, extractPositions } from './aggregate.js';
import { detectConflicts } from './conflict.js';
import { judgeDecision } from './judge.js';
import { mergeBranches } from './merge.js';
import { applyConflictResolution, recomputeResult, statusFromBranches } from './resolution.js';
import { ConcurrencyMetrics, type BranchOutcomeKind } from './metrics.js';
import { QueueWaitCancelledError, Semaphore, type SlotRelease } from './semaphore.js';
import { selectTargets, formatExhausted, type SelectTargetsResult } from './diversion.js';
import { recoverChain, selectCandidates, type RecoveryAction } from './discovery.js';
import {
  advanceBudget,
  DEFAULT_MAX_BRANCHES_PER_INTENT,
  DEFAULT_MAX_CONSECUTIVE_FAILURES,
  emptyBudget,
  mayDispatch,
  settleBranch,
  type IntentBudget,
} from './termination.js';
import type { DecisionBackend } from '../../decision/types.js';
import { DomainError } from '../../util/domain-error.js';
import type { ProgressEvent } from './progress.js';
import { appendStreamFrame, emptyStreamView, type StreamView } from './stream-merge.js';
import type { DispatchRequest, DispatchResult, AuditEntry } from '../../dispatch/dispatcher.js';
import { assembleBranchContext, type ContextAssemblyEvent } from '../../context/assemble.js';
import { accumulateWatermark, estimateContextChars, watermarkDetail, type ContextWatermark } from './context-watermark.js';
import { assembleSkillInputs } from '../../context/skill-inputs.js';
import { allocateContextBudget, DEFAULT_BRANCH_CONTEXT_LIMIT } from '../../context/budget.js';
import type { MemoryStore } from '../../memory/memory-store.js';
import { buildMemoryIndex } from '../../memory/memory-index.js';
import type { RecallHit } from '../../memory/types.js';
import type {
  BranchOutcome,
  CancelBranchResult,
  Conflict,
  DispatchPort,
  OperatorResolution,
  FanOutRequest,
  FanOutResult,
  GovernanceRefusal,
  SkillGovernor,
  TargetLookup,
} from './types.js';
import type { IntentArchiveLookup } from '../../state/archive.js';
import {
  costAdmit,
  DEFAULT_COST_WINDOW_MS,
  emptyCostBudget,
  recordSettled,
  type CostAmount,
  type CostBudget,
  type CostLimit,
  type CostReadout,
} from './cost-ledger.js';

const TERMINAL_STATES = new Set<TaskState>(['completed', 'failed', 'canceled']);

/**
 * S9 V2 (design-cost-governance §5): the per-intent cost gate charges a
 * default single-unit estimate when the caller supplies none. Real token
 * pricing is deferred to deferred #9; the gate is a structural bound.
 */
const DEFAULT_COST_ESTIMATE: CostAmount = { tokens: 1 };

/**
 * S1 context engineering V1: appendix entry cap per intent. Structural guard,
 * not a calibrated performance budget — numeric calibration is deferred to
 * deferred #9 (≥3 real agents under load).
 */
const CONTEXT_APPENDIX_DEFAULT_MAX = 20;

/**
 * Lexical recall query for the memory appendix: the skill name plus the
 * textual message parameter when present (design §10.3). `params.message`
 * mirrors the intent face's message field; other parameter shapes fall back
 * to the skill name alone.
 */
function buildRecallQuery(skill: string, params: Record<string, unknown>): string {
  const message = params.message;
  return typeof message === 'string' && message.trim().length > 0
    ? `${skill} ${message.trim()}`
    : skill;
}

export type OrchestratorOptions = {
  now?: () => Date;
  newIntentId?: () => string;
  newRunId?: () => string;
  /** deferred #42: out-window intents read from the archive when the state
   *  table misses (idempotent replay / findIntentForBranchRun). Optional; the
   *  runtime itself performs no file I/O. */
  archive?: IntentArchiveLookup;
  /** Called when a fan-out ends in needs-operator; wire it to OversightDesk at assembly time. */
  onConflict?: (conflicts: Conflict[], result: FanOutResult) => void;
  /**
   * E6.1: called when a branch settles at input-required, i.e. a executor stopped
   * and is asking the operator for the parameters it lacks. Wire it to
   * `OversightDesk.ingest` at assembly time — without this the desk only ever
   * sees intent conflicts and memory disputes in a booted process (C-28).
   */
  onTaskInput?: (result: DispatchResult, request: DispatchRequest) => void;
  /**
   * S8 V3 (design-guardrails §5): called when an execute-mode intent's
   * assembled content hit a deterministic guardrail signal. Nothing was
   * dispatched; the intent settles failed with `guardrail-escalated`. Wire it
   * to `OversightDesk.ingestGuardrail` at assembly time so the crossing waits
   * on the operator (L1) instead of running automatically.
   */
  onGuardrailEscalated?: (input: {
    intentId: string;
    runId: string;
    skill: string;
    dataDomain: FanOutRequest['dataDomain'];
    dataDomainId?: string;
    executors: string[];
    boundary: string;
    signals: readonly string[];
    at: string;
  }) => void;
  /** E1.7: collect in-flight / latency / failure metrics when provided. */
  metrics?: ConcurrencyMetrics;
  /** S2: when set, unresolved splits get one backend arbitration before escalating. */
  decisionBackend?: DecisionBackend;
  /** Confidence gate for backend arbitration (default 0.8). */
  arbitrationThreshold?: number;
  /** Permit uncalibrated (LLM) confidence to conclude (default false). */
  allowUncalibratedArbitration?: boolean;
  /** Per-call timeout for the arbitration backend. */
  arbitrationMaxWaitMs?: number;
  /** E1.3: adversarially review a rule-concluded multi-stance decision when true. */
  judgeEnabled?: boolean;
  /** Confidence gate for the judge recommendation to count (default 0.8). */
  judgeThreshold?: number;
  /** Permit uncalibrated (LLM) judge confidence to count (default false). */
  allowUncalibratedJudge?: boolean;
  /** A gated high-confidence judge disagreement escalates to the operator (default true). */
  judgeEscalateOnDisagreement?: boolean;
  /** Per-call timeout for the judge backend. */
  judgeMaxWaitMs?: number;
  /** H3: publish branch lifecycle + intent-finished events to the SSE hub. */
  onProgress?: (event: ProgressEvent) => void;
  /**
   * E1.5: cap on branches in flight across every intent this orchestrator
   * serves (the long-running assembly has one orchestrator, so this is the
   * process-wide bound). Unset = unbounded, which is the historical behaviour.
   */
  maxConcurrentBranches?: number;
  /** Branches allowed to wait for a slot before one is refused. Default unbounded. */
  branchQueueLimit?: number;
  /**
   * #9 per-executor saturation cap. Distinct from `maxConcurrentBranches`: a executor
   * is saturated when its live in-flight count reaches this cap, and a saturated
   * auto-selected target is re-pointed to the best available same-skill provider
   * (see diversion.ts). MUST be set below `maxConcurrentBranches` for diversion to
   * fire — if it equalled the global cap, a saturated agent would imply the global
   * pool was full and no idle alternate could take a slot. Unset = no per-executor
   * saturation check (current behaviour, global gate unchanged).
   */
  maxConcurrentPerExecutor?: number;
  /**
   * E2.2/E2.3/E2.4: when set, auto-selected fan-out targets (by skill) are
   * filtered through the skill catalogue's active providers; a registered skill
   * with no active provider is refused. Operator-named explicit executors stay
   * ungoverned (a deliberate override). Card-advertised skills without a
   * catalogue record pass through unchanged.
   */
  skillGovernor?: SkillGovernor;
  /** Called when the skill governor refuses an auto-selected fan-out; bridge it
   *  into the audit spine at assembly time. */
  onRefusal?: (entry: { skill: string; dataDomain: FanOutRequest['dataDomain']; reason: GovernanceRefusal['reason']; detail: string; at: string }) => void;
  /**
   * S9 V2 (design-cost-governance §5): when set, the intent-level cost gate
   * admits every fan-out before dispatch — an admission that would cross the
   * window cap or an open rate circuit is refused and lands on `onCostRefused`.
   * Self-reported cost never enters the gate.
   */
  costLimit?: CostLimit;
  /** Called when the cost gate refuses an admission; bridge it into the audit
   *  spine at assembly time (decisions cost-budget-exceeded / cost-rate-circuit-open). */
  onCostRefused?: (entry: { intentId: string; skill: string; dataDomain: FanOutRequest['dataDomain']; reason: GovernanceRefusal['reason']; detail: string; at: string }) => void;
  /**
   * S4 (design-supervision §7.1): intent-level termination guard defaults. The
   * budget caps cumulative branches per intent (first fan-out N + each resume);
   * the breaker refuses auto-selected dispatch after N consecutive branch
   * failures (explicit operator-named targets stay ungoverned by the breaker).
   * Both default ON (fail-closed safety guard); unset here means the default
   * constants in termination.ts apply. Values are structural defaults, not
   * calibrated limits — real-load calibration rides the #9 trigger.
   */
  maxBranchesPerIntent?: number;
  maxConsecutiveBranchFailures?: number;
  /** S4: fired when the termination guard refuses a fan-out / resume; bridge it
   *  into the audit spine (decisions `intent-branch-budget-exceeded` /
   *  `intent-circuit-opened`). */
  onTerminationRefused?: (entry: { intentId: string; skill: string; dataDomain: FanOutRequest['dataDomain']; reason: 'budget-exceeded' | 'circuit-open'; detail: string; at: string }) => void;
  /** #9: fired when a saturated/eligible-lacking target is re-pointed to an
   *  alternate same-skill provider before dispatch; bridge into the audit spine. */
  onDiverted?: (entry: { skill: string; dataDomain: FanOutRequest['dataDomain']; from: string; to: string; at: string }) => void;
  /**
   * S11 V2 (design-tool-discovery §5): fired once per fan-out after the unified
   * candidate face is assembled from live per-executor saturation, before the
   * scored switch layer. Bridge into the audit spine as `tool-selected` so
   * "why this provider" is replayable: how many names were pinned, how large
   * the governed pool was, how many live-saturated providers the face dropped,
   * and how many targets the switch layer re-pointed.
   */
  onCandidatesSelected?: (entry: {
    intentId: string;
    skill: string;
    dataDomain: FanOutRequest['dataDomain'];
    pinned: boolean;
    namedCount: number;
    poolSize: number;
    saturatedDropped: number;
    diverted: number;
    at: string;
  }) => void;
  /**
   * S11 V3 (design-tool-discovery §5): fired once per failed branch after the
   * recovery chain has produced its fixed-order verdict (retry -> switch ->
   * degrade -> escalate). The failure itself is audited as `tool-failed`; the
   * verdict decides the `chain-*` line. In intent-level fan-out the runtime
   * holds no idempotency fact, no retry budget and no optional-step
   * declaration, and the whole candidate face is already dispatched, so the
   * verdict is escalate (the existing needs-operator semantics) — the
   * retry/switch/degrade executable actions belong to the ChainPlan/DAG step
   * face (V3 slice 2) where an un-dispatched alternate exists.
   */
  onChainRecovered?: (entry: {
    intentId: string;
    skill: string;
    dataDomain: FanOutRequest['dataDomain'];
    executor: string;
    reason: string;
    action: RecoveryAction;
    alternateProvider?: string;
    at: string;
  }) => void;
  /**
   * deferred #33: the execute-mode gate. When set, an execute-mode branch is
   * refused (no outbound dispatch) unless the supplied execution delegation
   * verifies, matches this branch's skill/executor, and is consumed exactly once.
   * When unset, execute mode fails closed with a 'no-trust-anchor' refusal — an
   * execute that cannot be authorized is not an execute.
   */
  executionDelegation?: {
    verifier: RosterVerifier;
    ledger: ExecutionDelegationNonceLedger;
    acceptedKeyIds?: string[];
    now?: () => Date;
  };
  /** deferred #33: fired when the execute gate refuses a branch; bridge into
   *  the audit spine at assembly time (decision `execution-delegation-denied`). */
  onExecutionDelegationRefused?: (entry: { skill: string; dataDomain: FanOutRequest['dataDomain']; executor: string; reason: string; at: string }) => void;
  /**
   * S1 context engineering V1 (design-context-engineering §10): the memory
   * store whose recall feeds the branch dispatch context. Narrow port — only
   * `searchRecall(reader, target, query, options)` is relied on; domain
   * isolation is enforced by that signature (reader !== target rejects), this
   * assembler never re-implements it. Optional: when absent, context assembly
   * is off — zero appendix, zero audit events, dispatch proceeds unchanged.
   */
  memoryStore?: MemoryStore;
  /** V1 tuning: appendix entry cap per intent (structural guard, default 20;
   *  numeric calibration deferred to #9 real-agent load). V2 tuning: optional
   *  relevance gate threshold (hybrid score 0..1; unset = gate off). V3
   *  tuning: per-branch total context entry budget across skill inputs, dataDomain
   *  hits and the memory appendix (structural guard, default 64, design §5). */
  contextOptions?: { maxEntries?: number; minScore?: number; maxContextEntriesPerBranch?: number };
  /**
   * S1 context engineering V2 (design-context-engineering §10.3): resolves the
   * skill-declared input shape for a skill id, so the dispatch boundary can
   * assemble declared inputs against the caller's explicit payload. Boot wires
   * this to `SkillRegistry.get(id)?.inputs`. An unset provider degrades to zero
   * skill-input assembly — exactly like an unconfigured memory store.
   */
  skillInputsProvider?: (skillId: string) => Record<string, unknown> | undefined;
  /** Receives the assembly audit events (intent-level, no single executor). */
  onContextAssembled?: (events: ContextAssemblyEvent[], entry: { intentId: string; runId: string; skill: string; dataDomain: FanOutRequest['dataDomain']; dataDomainId?: string; at: string }) => void;
  /**
   * E4.11 (design-a2a-push): Zeus's own push receiver address, attached as
   * `pushNotificationConfig` on outbound `tasks/send` for intents armed with
   * `pushNotification: true`. Arming without a receiver is refused
   * (`push-unconfigured`), never silently downgraded to streaming.
   */
  pushReceiver?: PushNotificationConfig;
  /**
   * E4.11 (design-a2a-push): governance sink for push-callback decisions
   * (`push-notification-received` / `push-notification-refused`). Boot wires
   * the same sink the dispatcher audits to, so the callback lands on one spine.
   */
  audit?: (entry: AuditEntry) => void;
  /**
   * deferred #44 (design-memory-self-evolution §2.2): the runtime write-back
   * face. Returns the active selection-weight overrides for a dataDomain; the empty
   * map is the baseline (a missing key is weight 1). Boot wires this to
   * `MemoryStore.selectionWeights(dataDomainId)`; a missing provider keeps dispatch
   * at the baseline exactly like a store with no active cards.
   */
  selectionWeightsProvider?: (dataDomainId: string) => Record<string, number>;
};

export class UnknownIntentError extends DomainError {
  constructor(message: string) {
    super(message, 'not-found');
  }
}

/** F2: a client-supplied intentId was reused for a materially different request. */
export class IntentRequestConflictError extends DomainError {
  constructor(message: string) {
    super(message, 'conflict');
  }
}

/** E5.3 persisted shape of the orchestrator's in-memory state. */
export type OrchestratorSnapshot = {
  intents: FanOutResult[];
  requests: Array<{ intentId: string; request: FanOutRequest }>;
  /** S4: per-intent termination guard state (optional; absent = fresh counters). */
  budgets?: Record<string, IntentBudget>;
};

/** S4: a resume was refused because the intent exhausted its branch budget. */
export class IntentBudgetExceededError extends DomainError {
  constructor(message: string) {
    super(message, 'conflict');
  }
}

/** One executor's membership in a resume generation: the operator params for the
 *  re-dispatch plus the fresh execution delegation required for execute intents. */
type ResumeMember = {
  executor: string;
  params: Record<string, unknown>;
  executionDelegation?: ExecutionDelegation | undefined;
};

/**
 * E6.3 / M-03: concurrent resumes of one intent merge into a generation. The
 * first resume opens it; resumes arriving in the same synchronous turn add
 * members. The generation seals after one microtask, dispatches every member
 * branch in parallel and commits one recompute shared by all callers.
 */
type ResumeGeneration = {
  sealed: boolean;
  members: Map<string, ResumeMember>;
  result: Promise<FanOutResult>;
};

/**
 * E4.11 (design-a2a-push): outcome of landing a pushed final Task on the
 * callback endpoint. `ok:true` — the branch settled (or was already settled,
 * `idempotent:true`); `ok:false` with `unknown-task` — bearer-valid push
 * naming no branch waiting for it (HTTP 404).
 */
export type PushReceiveResult =
  | { ok: true; idempotent: boolean; state: TaskState; at: string }
  | { ok: false; reason: 'unknown-task' };

/**
 * Fan-out decision runtime (PRD E1): one intent fans out to N executors in
 * parallel through the existing Dispatcher, then merges streams, aggregates
 * stances, detects conflicts and escalates unresolved splits. Governance
 * (data diode / redaction / revocation / audit) stays in Dispatcher.
 */
export class Orchestrator {
  private intents = new Map<string, FanOutResult>();
  private requests = new Map<string, FanOutRequest>();
  /**
   * S4 (design-supervision §7.1): per-intent termination guards. `used` counts
   * cumulative spawned branches (fan-out N + each resume), `failureStreak`
   * counts consecutive failed branches. Held separately from intents so the
   * guard state travels with exportState/importState but never leaks into the
   * fan-out result shape.
   */
  private budgets = new Map<string, IntentBudget>();
  /**
   * S9 V2 (design-cost-governance §5): per-intent cost ledgers, admitted at
   * the dispatch boundary and settled when the intent lands. Intent-scoped by
   * design (the dataDomain-period ledger is V3).
   */
  private costLedgers = new Map<string, CostBudget>();
  /** Admissions the cost gate refused since boot. The per-intent window is
   *  transient state; this counter is what the operator face reports. */
  private costRefusals = 0;
  /**
   * D3-2: per-run folded context watermark (entries assembled / trimmed /
   * over-budget). Folded from the intent's assembly events and emitted once as
   * the `context-watermark` audit row when the fan-out settles, so context
   * growth is observable per run instead of per intent only.
   */
  private contextWatermarks = new Map<string, ContextWatermark>();
  /** S4: resolved guard limits (options ?? structural defaults). */
  private budgetLimits: { maxBranchesPerIntent: number; maxConsecutiveBranchFailures: number };
  /**
   * A-11: intents whose fan-out is still running, registered before the first
   * branch is dispatched so a cancel arriving mid-flight resolves instead of
   * throwing UnknownIntentError. Held apart from `intents` (settled results) so
   * a replay never reads a half-built result and nothing partial is persisted.
   * Settled branches are published into the placeholder as they come back.
   */
  private inFlight = new Map<string, FanOutResult>();
  /**
   * design-fan-out §7: per-intent AbortControllers for branches whose outbound
   * A2A stream is still live. `cancelIntent` aborts these to hard-stop a running
   * branch that has no task id yet; the controller is dropped once the fan-out
   * settles. Held apart from `inFlight` (whose branches are the serializable
   * FanOutResult shape) so a controller never leaks into a result/replay.
   */
  private branchSignals = new Map<string, Map<string, AbortController>>();
  /**
   * F2 single-flight: fan-outs in flight keyed by their client-supplied intentId.
   * Without this, two concurrent calls carrying the same key both miss the result
   * cache (it is written only when the fan-out settles) and dispatch every branch
   * twice. The stored request lets the second caller be checked against the first
   * before it joins.
   */
  private pending = new Map<string, { request: FanOutRequest; work: Promise<FanOutResult> }>();
  /**
   * E6.3 single-flight / M-03 merge: at most one open resume generation per
   * intent. Resumes of different executors that arrive in the same synchronous
   * turn join one generation — their branches dispatch in parallel and the
   * intent recomputes once, so neither fresh branch is dropped by a stale
   * snapshot. A later resume waits for the generation to commit and then opens
   * the next one (a sequential resume, hence the next resume run id). A repeat
   * of a executor already in the generation joins the shared result instead of
   * dispatching twice.
   */
  private resumeGenerations = new Map<string, ResumeGeneration>();
  /**
   * S15 V2 (design-streaming §5): the per-intent incremental stream view,
   * maintained in memory for the lifetime of the fan-out and dropped when the
   * intent settles. Previews are replaceable projections, never conclusions —
   * aggregation, memory and any decision path consume only the final task.
   */
  private streamViews = new Map<string, StreamView>();
  /** S15 V2: the number of branches each live fan-out dispatches, so the
   *  partially-ready count (N of M settled) is exact rather than inferred. */
  private intentBranchTotals = new Map<string, number>();
  /**
   * E4.11 (design-a2a-push): branch settlement waiters keyed by the agent-side
   * task id. A push-armed branch registers its waiter once the ack task id is
   * known; `receivePushNotification` resolves it with the pushed final task so
   * the branch settles through the exact same classification as the SSE path.
   * `pushProcessed` answers idempotent replays — the first settlement wins.
   */
  private pushWaiters = new Map<
    string,
    { resolve: (result: DispatchResult) => void; runId: string; executor: string; skill: string; dataDomain: FanOutRequest['dataDomain'] }
  >();
  private pushProcessed = new Map<string, { state: TaskState; at: string }>();
  private readonly slots: Semaphore | null;

  constructor(
    private lookup: TargetLookup,
    private dispatcher: DispatchPort,
    private options: OrchestratorOptions = {}
  ) {
    const cap = options.maxConcurrentBranches;
    this.slots = cap === undefined || !Number.isFinite(cap)
      ? null
      : new Semaphore(cap, options.branchQueueLimit ?? Number.POSITIVE_INFINITY);
    // S4: fail-closed defaults — the guards are on unless the assembly opts out
    // by passing explicit limits. Structural defaults, not calibrated values.
    this.budgetLimits = {
      maxBranchesPerIntent: options.maxBranchesPerIntent ?? DEFAULT_MAX_BRANCHES_PER_INTENT,
      maxConsecutiveBranchFailures: options.maxConsecutiveBranchFailures ?? DEFAULT_MAX_CONSECUTIVE_FAILURES,
    };
  }  async fanOut(request: FanOutRequest): Promise<FanOutResult> {
    // F2 idempotency: a known intent replays its stored result with zero dispatch.
    // A key already in flight joins that fan-out instead of starting a second one,
    // and either way the incoming request must agree with the one already on
    // record — a reused key naming a different skill/params/dataDomain is a client bug,
    // not a replay, and silently answering it with the old result would hide it.
    if (request.intentId) {
      const cached = this.intents.get(request.intentId);
      if (cached) {
        this.assertSameRequest(request, this.requests.get(request.intentId));
        return { ...structuredClone(cached), replayed: true };
      }
      const inFlight = this.pending.get(request.intentId);
      if (inFlight) {
        this.assertSameRequest(request, inFlight.request);
        return inFlight.work.then(result => ({ ...structuredClone(result), replayed: true }));
      }
      // deferred #42: a settled intent may have left the state table for the
      // archive. Replaying the archived record keeps the F2 promise — an
      // execute intent's external write still happens exactly once.
      if (this.options.archive) {
        const archived = await this.options.archive.find(request.intentId);
        if (archived) {
          this.assertSameRequest(request, archived.request);
          return { ...structuredClone(archived.result), replayed: true };
        }
      }
    }

    const work = this.fanOutNew(request);
    if (request.intentId === undefined) return work;
    this.pending.set(request.intentId, { request, work });
    try {
      return await work;
    } finally {
      this.pending.delete(request.intentId);
    }
  }

  private async fanOutNew(request: FanOutRequest): Promise<FanOutResult> {
    const intentId = request.intentId ?? this.newIntentId();
    const runId = request.runId ?? this.newRunId();
    const explicit = request.executors && request.executors.length > 0;
    let names =
      explicit
        ? [...new Set(request.executors)]
        : this.lookup.findBySkill(request.skill).map(executor => executor.name);
    let refused: GovernanceRefusal | undefined;

    // E2.2/E2.3/E2.4 (Active work 47 §E-3): the skill catalogue governs
    // auto-selected targets. Explicit operator-named executors are a deliberate
    // override and stay ungoverned; a skill with no catalogue record (never
    // registered) is the historical pass-through.
    if (!explicit) {
      const providers = this.options.skillGovernor?.activeProviders(request.skill);
      if (providers !== undefined && providers.length === 0) {
        refused = {
          reason: 'skill-uninstalled',
          detail: `skill '${request.skill}' is registered but has no active provider (uninstalled or deprecated); refusing dispatch`,
        };
        names = [];
      } else if (providers !== undefined) {
        const governed = names.filter(name => providers.includes(name));
        if (governed.length === 0) {
          refused = {
            reason: 'no-active-provider',
            detail: `no executor of skill '${request.skill}' is an active provider per the skill catalogue (card-advertised providers are not auto-selected)`,
          };
        }
        names = governed;
      }
    }

    // E4.11 (design-a2a-push): arming push without a configured receiver is
    // refused. The caller asked for a delivery contract Zeus cannot honor —
    // silently streaming instead would change the semantics under them.
    if (request.pushNotification === true && this.options.pushReceiver === undefined) {
      refused = {
        reason: 'push-unconfigured',
        detail: `intent ${intentId} requested A2A push notification but no pushReceiver is configured (ZEUS_A2A_PUSH_URL); refusing instead of downgrading to streaming`,
      };
      names = [];
    }

    // S11 V2 (design-tool-discovery §5): the unified candidate face.
    // selectCandidates consumes the *live* per-executor in-flight counters from
    // ConcurrencyMetrics (the same source as the switch layer below), so the
    // saturation face is runtime data rather than a V1 caller-supplied fixture.
    // The trust face (tier-1 read-only narrowing, E9.4) and the capability face
    // (execute gate) are already enforced at the inbound dispatcher/delegation
    // boundary before fanOutNew, so the internal fan-out path carries the
    // tier-0/granted defaults and contributes only live saturation; re-checking
    // them here would duplicate gates with no new boundary.
    const governedPool = explicit ? undefined : this.options.skillGovernor?.activeProviders(request.skill);
    const perExecutorCap = this.options.maxConcurrentPerExecutor;
    // deferred #44 (design-memory-self-evolution §2.2): the runtime write-back
    // face. Active selection-weight overrides for the request's dataDomain re-order
    // the auto pool only (named pins stay first, missing key = weight 1). No
    // dataDomainId or no provider degrades to the baseline — dispatch unchanged.
    const selectionWeights =
      request.dataDomainId !== undefined
        ? (this.options.selectionWeightsProvider?.(request.dataDomainId) ?? {})
        : undefined;
    const face =
      names.length > 0
        ? selectCandidates(request.skill, {
            ...(explicit ? { named: [...new Set(request.executors)] } : {}),
            ...(explicit ? {} : { candidatePool: governedPool ?? names }),
            load: {
              inFlightOf: v => this.options.metrics?.inFlightByExecutorNow(v) ?? 0,
              capOf: () => perExecutorCap ?? Number.POSITIVE_INFINITY,
            },
            tier: 'tier-0',
            readOnlyTagged: true,
            capabilityGranted: true,
            ...(selectionWeights !== undefined && Object.keys(selectionWeights).length > 0
              ? { weights: selectionWeights }
              : {}),
          })
        : [];
    const pinnedNames = new Set(explicit ? request.executors ?? [] : []);
    const faceAuto = face.filter(c => !pinnedNames.has(c.provider)).map(c => c.provider);
    const autoPoolBefore = governedPool ?? (explicit ? [] : names);
    // deferred #44 (D2): without a per-executor cap the S11 candidate face is
    // the auto dispatch list — its write-back weight sort (and its pool order)
    // is what actually reaches the executors, not just the reporting. With no
    // weights the face is the lookup order, so this is zero behavior change at
    // baseline. With a per-executor cap the #9 diversion owns `names` below (it
    // needs the un-filtered list so a saturated target is re-pointed and
    // audited as `diverted`, not silently dropped by the face).
    if (!explicit && faceAuto.length > 0 && perExecutorCap === undefined) {
      names = faceAuto;
    }

    // #9 backpressure diversion (design-backpressure.md): with a per-executor
    // saturation cap configured, re-point saturated auto-selected targets to the
    // best available same-skill provider before dispatch. Explicit operator-named
    // executors stay hard-pinned (a deliberate override, §4.4). The candidate
    // pool is the S11 face (live-saturated providers already dropped); the
    // score uses historical reliability and latency from the same collector.
    let diversion: SelectTargetsResult | null = null;
    if (names.length > 0 && perExecutorCap !== undefined) {
      diversion = selectTargets({
        skill: request.skill,
        ...(explicit ? { explicitExecutors: request.executors } : {}),
        initialNames: names,
        ...(explicit ? {} : { candidatePool: faceAuto }),
        load: {
          inFlightByExecutor: v => this.options.metrics?.inFlightByExecutorNow(v) ?? 0,
          capOf: () => perExecutorCap,
        },
        metrics: {
          failureRate: v => this.options.metrics?.failureRateOf(v) ?? 0,
          p50Ms: v => this.options.metrics?.p50MsOf(v) ?? null,
        },
        health: { statusOf: v => this.lookup.statusOf?.(v) ?? 'unknown' },
      });
      names = diversion.plan.map(p => p.target);
    }

    if (names.length > 0) {
      this.options.onCandidatesSelected?.({
        intentId,
        skill: request.skill,
        dataDomain: request.dataDomain,
        pinned: explicit ?? false,
        namedCount: explicit ? names.length : 0,
        poolSize: autoPoolBefore.length,
        saturatedDropped: Math.max(0, autoPoolBefore.length - faceAuto.length),
        diverted: diversion ? diversion.plan.filter(p => p.divertedFrom !== null).length : 0,
        at: this.now().toISOString(),
      });
    }

    // S4 termination guard (design-supervision §7.1): budget + breaker checked
    // at the dispatch boundary, independent of the skill-governor refusal path.
    // A refused intent settles as failed with the refusal attached; the audit
    // bridge reports via onTerminationRefused.
    const budget = this.budgetOf(intentId);
    const gate = mayDispatch(
      budget,
      {
        maxBranchesPerIntent: this.budgetLimits.maxBranchesPerIntent,
        maxConsecutiveBranchFailures: this.budgetLimits.maxConsecutiveBranchFailures,
      },
      explicit ?? false,
    );

    let result: FanOutResult;
    // S9 V2 (design-cost-governance §5): the cost gate sits between the
    // termination guard and dispatch. An admission that would cross the window
    // cap or an open rate circuit empties `names`, so the refusal settles
    // through the same failed-result path below; the audit goes to
    // onCostRefused (not onRefusal, which carries skill-governance semantics).
    let costRefusal: GovernanceRefusal | undefined;
    if (names.length > 0 && this.options.costLimit !== undefined) {
      const now = this.now().getTime();
      const estimate = request.costEstimate ?? DEFAULT_COST_ESTIMATE;
      const current = this.costLedgers.get(intentId) ?? emptyCostBudget(now, this.options.costLimit.circuitWindowMs ?? DEFAULT_COST_WINDOW_MS);
      const admitted = costAdmit(current, this.options.costLimit, estimate, now);
      this.costLedgers.set(intentId, admitted.budget);
      if (!admitted.ok) {
        costRefusal = {
          reason: admitted.reason === 'budget-exceeded' ? 'cost-budget-exceeded' : 'cost-rate-circuit-open',
          detail: `intent ${intentId} cost ${admitted.reason === 'budget-exceeded' ? 'window cap crossed' : 'rate circuit open'} (spent ${admitted.budget.spent})`,
        };
        names = [];
      }
    }
    if (names.length === 0) {
      result = {
        intentId, runId, skill: request.skill, dataDomain: request.dataDomain,
        ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
        branches: [], stream: [],
        positions: [], decision: aggregate([], request.aggregation), conflicts: [],
        status: 'failed', createdAt: this.now().toISOString(),
        ...(refused ? { refused } : costRefusal ? { refused: costRefusal } : {}),
      };
      if (refused) {
        this.options.onRefusal?.({ skill: request.skill, dataDomain: request.dataDomain, reason: refused.reason, detail: refused.detail, at: this.now().toISOString() });
      } else if (costRefusal) {
        this.costRefusals += 1;
        this.options.onCostRefused?.({
          intentId, skill: request.skill, dataDomain: request.dataDomain,
          reason: costRefusal.reason, detail: costRefusal.detail, at: this.now().toISOString(),
        });
      }
    } else if (!gate.allowed) {
      // S4: the intent exhausted its branch budget, or its auto-selected path
      // is circuit-open after too many consecutive failures.
      const detail =
        gate.reason === 'budget-exceeded'
          ? `intent ${intentId} branch budget exhausted (used ${budget.used} / limit ${this.budgetLimits.maxBranchesPerIntent})`
          : `intent ${intentId} circuit open (${budget.failureStreak} consecutive failures / threshold ${this.budgetLimits.maxConsecutiveBranchFailures})`;
      this.options.onTerminationRefused?.({
        intentId, skill: request.skill, dataDomain: request.dataDomain,
        reason: gate.reason, detail, at: this.now().toISOString(),
      });
      result = {
        intentId, runId, skill: request.skill, dataDomain: request.dataDomain,
        ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
        branches: [], stream: [], positions: [],
        decision: aggregate([], request.aggregation), conflicts: [],
        status: 'failed', createdAt: this.now().toISOString(),
        refused: { reason: gate.reason, detail },
      };
    } else {
      // S4: charge the budget at spawn time (in-flight branches count too).
      this.budgets.set(intentId, advanceBudget(this.budgetOf(intentId), names.length));
      // S15 V2 (design-streaming §5): open the incremental stream view for this
      // fan-out before the first branch dispatches, so a working-frame delta can
      // land as soon as a peer streams one.
      this.streamViews.set(intentId, emptyStreamView());
      this.intentBranchTotals.set(intentId, names.length);
      // S1 context engineering V1 (design-context-engineering §10): assemble the
      // memory appendix once per intent at the dispatch boundary, shared
      // read-only across every branch. Query is the skill name plus the textual
      // message parameter (lexical retrieval), scoped to the dispatch dataDomain —
      // `searchRecall(reader, reader, ...)` makes cross-dataDomain reads impossible
      // at the signature level. A store-level failure or a missing dataDomainId
      // degrades exactly like an unconfigured store: zero appendix, zero audit.
      let contextAppendix: DispatchRequest['contextAppendix'] = [];
      let skillInputs: DispatchRequest['skillInputs'] = [];
      let memoryIndex: DispatchRequest['memoryIndex'];
      let contextEvents: ContextAssemblyEvent[] = [];
      if (this.options.memoryStore && request.dataDomainId !== undefined) {
        const maxEntries = this.options.contextOptions?.maxEntries ?? CONTEXT_APPENDIX_DEFAULT_MAX;
        const minScore = this.options.contextOptions?.minScore;
        let hits: RecallHit[] = [];
        try {
          hits = await this.options.memoryStore.searchRecall(
            request.dataDomainId,
            request.dataDomainId,
            buildRecallQuery(request.skill, request.params),
            { limit: maxEntries },
          );
        } catch {
          hits = [];
        }
        const assembled = assembleBranchContext({
          memoryHits: hits,
          maxEntries,
          ...(minScore !== undefined ? { minScore } : {}),
          // S8 V3: execute-bound assembly keeps an escalate verdict so the
          // content guardrail can raise the intent before any dispatch.
          destinationMode: request.mode ?? 'plan',
        });
        contextAppendix = assembled.appendix;
        contextEvents = assembled.events;
        // AM-01 (design-context-engineering §10.4): rebuild the top-level layered
        // index from the active fact store and inject it alongside the recall
        // appendix. `buildMemoryIndex` is deterministic and already carries its own
        // budget (≤200 lines / 25KiB); a store failure or a missing dataDomainId
        // degrades to `undefined` exactly like an unconfigured store. An empty fact
        // store injects nothing — an index with `factCount: 0` would only spend
        // tokens carrying a header with no links.
        try {
          const facts = this.options.memoryStore.facts(request.dataDomainId, request.dataDomainId);
          memoryIndex = facts.length > 0 ? buildMemoryIndex(request.dataDomainId, facts).index : undefined;
        } catch {
          memoryIndex = undefined;
        }
      }
      // S1 context engineering V2 (design-context-engineering §10.3): the
      // skill-declared input shape (source 2 of the assembly model) is resolved
      // through the narrow provider port and assembled against the caller's
      // explicit payload. A missing provider, a missing spec or a provider
      // failure degrades to zero skill-input assembly; only fields the skill
      // declared are judged, and a field no source can supply is marked
      // `unavailable` — never fabricated.
      if (this.options.skillInputsProvider) {
        let declared: Record<string, unknown> | undefined;
        try {
          declared = this.options.skillInputsProvider(request.skill);
        } catch {
          declared = undefined;
        }
        if (declared !== undefined) {
          const assembled = assembleSkillInputs({
            declared,
            params: request.params,
            destinationMode: request.mode ?? 'plan',
          });
          skillInputs = assembled.inputs;
          contextEvents = contextEvents.concat(assembled.events);
        }
      }
      // S1 context engineering V3 (design-context-engineering §5): allocate the
      // per-branch total context budget across the assembled sources — skill
      // inputs > dataDomain read-only hits > memory appendix; the caller's explicit
      // payload is never counted or trimmed. The lowest-priority source is
      // truncated first and every truncation is audited. The truncation acts on
      // the outbound copy: the inbound FanOutRequest (and its dataDomainHits) is
      // never mutated.
      const branchLimit = this.options.contextOptions?.maxContextEntriesPerBranch
        ?? DEFAULT_BRANCH_CONTEXT_LIMIT;
      const budgeted = allocateContextBudget({
        skillInputs,
        dataDomainHits: request.dataDomainHits ?? [],
        contextAppendix,
        limit: branchLimit,
      });
      skillInputs = budgeted.skillInputs;
      contextAppendix = budgeted.contextAppendix;
      const budgetedDataDomainHits = request.dataDomainHits && budgeted.dataDomainHits.length > 0
        ? budgeted.dataDomainHits
        : undefined;
      contextEvents = contextEvents.concat(budgeted.events);
      if (contextEvents.length > 0) {
        const contextChars = estimateContextChars({
          appendixTexts: contextAppendix.map(entry => entry.text),
          skillInputs,
          dataDomainHits: budgetedDataDomainHits ?? [],
          ...(memoryIndex !== undefined ? { memoryIndex } : {}),
        });
        this.contextWatermarks.set(runId, accumulateWatermark(this.contextWatermarks.get(runId), contextEvents, contextChars));
        this.options.onContextAssembled?.(contextEvents, {
          intentId,
          runId,
          skill: request.skill,
          dataDomain: request.dataDomain,
          ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
          at: this.now().toISOString(),
        });
      }
      // S8 V3 (design-guardrails §5): an execute-mode intent whose assembled
      // content hit a deterministic guardrail signal must not run automatically.
      // The intent is raised to the oversight queue (L1) and settles failed —
      // no outbound dispatch happens. Plan mode never produces an escalate
      // event (assembly degrades it to an annotation), so this path is
      // execute-only and the V2 plan behaviour is unchanged.
      const escalatedEvent = contextEvents.find(event => event.kind === 'guardrail-escalated');
      if (escalatedEvent && request.mode === 'execute') {
        const detail =
          `execute intent ${intentId} assembled ${escalatedEvent.entry} carrying ` +
          `${escalatedEvent.signals.join(', ')} (${escalatedEvent.boundary}); ` +
          `refusing automatic dispatch and raising to the oversight queue`;
        this.options.onGuardrailEscalated?.({
          intentId,
          runId,
          skill: request.skill,
          dataDomain: request.dataDomain,
          ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
          executors: names,
          boundary: escalatedEvent.boundary,
          signals: escalatedEvent.signals,
          at: this.now().toISOString(),
        });
        this.options.onRefusal?.({
          skill: request.skill,
          dataDomain: request.dataDomain,
          reason: 'guardrail-escalated',
          detail,
          at: this.now().toISOString(),
        });
        return {
          intentId, runId, skill: request.skill, dataDomain: request.dataDomain,
          ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
          branches: [], stream: [], positions: [],
          decision: aggregate([], request.aggregation), conflicts: [],
          status: 'failed', createdAt: this.now().toISOString(),
          refused: { reason: 'guardrail-escalated', detail },
        };
      }
      // A-11: publish the intent before the first branch is dispatched so a
      // cancel arriving during the fan-out finds it. Previously the intent was
      // only stored once every branch had settled, so an in-flight cancel always
      // threw UnknownIntentError and degraded to an after-the-fact compensation.
      // The placeholder's status is never surfaced (replay/persistence read only
      // `intents`); it exists so cancelIntent has branches to act on.
      this.inFlight.set(intentId, {
        intentId, runId, skill: request.skill, dataDomain: request.dataDomain,
        ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
        branches: names.map(name => ({
          executor: name,
          runId: this.branchRunId(runId, name, 0),
          ok: false,
          events: [],
        })),
        stream: [], positions: [], decision: aggregate([], request.aggregation),
        conflicts: [], status: 'failed', createdAt: this.now().toISOString(),
      });
      // design-fan-out §7: one controller per branch, so an in-flight cancel can
      // abort a live stream (no task id yet) instead of waiting for it to end.
      const signals = new Map(names.map(name => [name, new AbortController()]));
      this.branchSignals.set(intentId, signals);

      let branches: BranchOutcome[];
      try {
        branches = await Promise.all(
          names.map((name, i) => {
            const entry = diversion?.plan[i];
            const exhaustedNote =
              entry && diversion?.exhausted ? formatExhausted(diversion.exhausted) : null;
            return this.runTrackedBranch(
              name, request, runId, intentId, 0,
              entry?.divertedFrom ?? null,
              exhaustedNote,
              signals.get(name)?.signal,
              contextAppendix,
              skillInputs,
              memoryIndex,
              budgetedDataDomainHits,
            );
          })
        );
      } finally {
        this.inFlight.delete(intentId);
        this.branchSignals.delete(intentId);
      }

      // S11 V3 (design-tool-discovery §5): the recovery chain is wired onto the
      // failed-branch runtime. Every failed branch gets a fixed-order verdict
      // (retry -> switch -> degrade -> escalate) and the verdict is audited on
      // the spine. In intent-level fan-out the runtime holds no idempotency
      // fact, no retry budget and no optional-step declaration, and the whole
      // candidate face is already dispatched — so the verdict is escalate (the
      // existing needs-operator semantics; the failed branch settles failed
      // exactly as before). What changes here is the audit: `tool-failed` (the
      // failure) is now really emitted, and the chain verdict decides the
      // `chain-*` line. The retry/switch/degrade *actions* belong to the
      // ChainPlan/DAG step face (V3 slice 2), where a step has an
      // un-dispatched alternate, an idempotency fact and an optional-step
      // declaration.
      const tried = new Set(names);
      for (const branch of branches) {
        if (branch.ok) continue;
        const budget = this.budgetOf(intentId);
        const circuitOpen =
          this.budgetLimits.maxConsecutiveBranchFailures !== undefined &&
          budget.failureStreak >= this.budgetLimits.maxConsecutiveBranchFailures;
        const alternate = face.find(c => !tried.has(c.provider));
        const action = recoverChain({
          step: request.skill,
          idempotent: false,
          retriesLeft: 0,
          highStakes: request.mode === 'execute',
          circuitOpen,
          hasAlternateProvider: alternate !== undefined,
          requiredStep: true,
        });
        tried.add(branch.executor);
        this.options.onChainRecovered?.({
          intentId,
          skill: request.skill,
          dataDomain: request.dataDomain,
          executor: branch.executor,
          reason: branch.reason ?? 'branch failed',
          action,
          ...(alternate ? { alternateProvider: alternate.provider } : {}),
          at: this.now().toISOString(),
        });
      }
      const positions = extractPositions(branches);
      const decision = aggregate(positions, request.aggregation);
      const conflicts = detectConflicts(positions, decision);
      // C-27: settle the classification into the stored record. Every branch gets
      // `outcome`, including the ones that never reached the network and so have
      // no `state` to be read through.
      const settled = branches.map(branch => ({ ...branch, outcome: outcomeOf(branch) }));
      // S4: fold settled outcomes into the failure streak (used was charged at
      // dispatch time, so only the streak moves here).
      for (const branch of branches) {
        this.budgets.set(intentId, settleBranch(this.budgetOf(intentId), branch.ok));
      }
      result = {
        intentId, runId, skill: request.skill, dataDomain: request.dataDomain,
        ...(request.dataDomainId ? { dataDomainId: request.dataDomainId } : {}),
        branches: settled,
        stream: mergeBranches(branches), positions, decision, conflicts,
        status: statusFromBranches(branches, conflicts.length > 0),
        createdAt: this.now().toISOString(),
      };
    }

    // S2: give a configured decision backend one gated chance to arbitrate the
    // split; only a still-unresolved result reaches the human operator.
    result = await this.maybeArbitrate(result);
    // E1.3: when enabled, an independent backend adversarially reviews a
    // rule-concluded multi-stance decision; gated disagreement re-escalates.
    result = await this.maybeJudge(result);

    // Store every fan-out under its final intentId (client-supplied idempotency
    // key or server-generated id) so the operator face can read/settle intents it
    // did not name. Replay still triggers only when the client sends a known
    // intentId on the way in (the cache lookup above is gated on request.intentId).
    this.intents.set(intentId, result);
    this.requests.set(intentId, request);
    // D3-2: the run-level context watermark is a fact on the same audit spine
    // as the per-intent assembly rows, emitted once at settle (never per event).
    const watermark = this.contextWatermarks.get(runId);
    if (watermark !== undefined) {
      this.options.audit?.({
        ts: this.now().toISOString(),
        executor: '(intent)',
        runId,
        skill: result.skill,
        dataDomain: result.dataDomain,
        decision: 'context-watermark',
        detail: `intent ${intentId}: run context watermark — ${watermarkDetail(watermark, result.branches.length)}`,
      });
      this.contextWatermarks.delete(runId);
    }
    // S9 V2: settle the admitted cost when the intent lands — the in-flight
    // estimate is released, spent stays. Refused intents never reach here
    // (they settle through the failed-result path above without a ledger
    // charge beyond the admission that was already recorded).
    if (this.options.costLimit !== undefined) {
      const now = this.now().getTime();
      const current = this.costLedgers.get(intentId);
      if (current) {
        const estimate = request.costEstimate ?? DEFAULT_COST_ESTIMATE;
        this.costLedgers.set(intentId, recordSettled(current, this.options.costLimit, estimate, now));
      }
    }
    if (result.status === 'needs-operator') this.options.onConflict?.(result.conflicts, result);
    this.emit({
      type: 'intent-finished', intentId, runId: result.runId, status: result.status,
      ...(result.dataDomainId ? { dataDomainId: result.dataDomainId } : {}),
      at: this.now().toISOString(),
    });
    // S15 V2: the intent settled — the in-memory stream view (previews only)
    // is dropped with the fan-out; live SSE subscribers already saw the final
    // marker and the retained hub buffer stays bounded via release.
    this.streamViews.delete(intentId);
    this.intentBranchTotals.delete(intentId);
    // C-audit 12: the stored result is also served by getIntent()/snapshot().
    // Returning the stored reference would let the caller mutate shared nested
    // arrays (branches, positions, conflicts) through the fan-out reply and
    // corrupt later replays; the caller gets an independent copy.
    return structuredClone(result);
  }

  /** Read a stored intent result (assembly / persistence use). */
  getIntent(intentId: string): FanOutResult | undefined {
    const result = this.intents.get(intentId);
    return result ? structuredClone(result) : undefined;
  }

  /** E1.6: the original fan-out request, so a replay can show the dispatch input. */
  getRequest(intentId: string): FanOutRequest | undefined {
    const request = this.requests.get(intentId);
    return request ? structuredClone(request) : undefined;
  }

  /**
   * Table sizes for the operator face. exportState() deep-clones every stored
   * intent, which is far too heavy for something a dashboard may poll, so this
   * reports counts only.
   */
  counts(): { intents: number; requests: number } {
    return { intents: this.intents.size, requests: this.requests.size };
  }

  /**
   * S15 V3 (design-streaming §3.3): intents with no terminal result yet —
   * either a fan-out still running (in `pending`, including a branch parked on
   * a task-input escalation whose promise has not resolved) or a settled row
   * parked on `needs-operator` (blocked, awaiting an operator decision). Used by
   * the operator faces' live thinking-state view; terminal rows are excluded.
   * No deep clones — id/skill/status are scalars.
   */
  activeIntents(): Array<{ intentId: string; skill: string; status: 'running' | 'needs-operator' }> {
    const out = new Map<string, { intentId: string; skill: string; status: 'running' | 'needs-operator' }>();
    for (const [intentId, entry] of this.pending) {
      out.set(intentId, { intentId, skill: entry.request.skill, status: 'running' });
    }
    for (const [intentId, result] of this.intents) {
      if (result.status === 'needs-operator' && !out.has(intentId)) {
        out.set(intentId, { intentId, skill: result.skill, status: 'needs-operator' });
      }
    }
    return [...out.values()];
  }

  /**
   * E6.5: the cost gate's account for the operator faces. Windows are the
   * per-intent ledgers still held in memory, newest first and bounded to
   * `windowLimit` rows; `totals` covers all of them, and `refusals` counts every
   * admission the gate refused since boot. With no limit configured the gate
   * admits everything, so the readout says `configured: false` rather than
   * reporting an empty account as if it were a spent one.
   */
  costReadout(windowLimit = 20): CostReadout {
    const limit = this.options.costLimit;
    const entries = [...this.costLedgers.entries()];
    let spent = 0;
    let inFlightEstimate = 0;
    for (const budget of entries.map(([, b]) => b)) {
      spent += budget.spent;
      inFlightEstimate += budget.inFlightEstimate;
    }
    const ordered = entries
      .map(([intentId, budget]) => ({
        intentId,
        spent: budget.spent,
        inFlightEstimate: budget.inFlightEstimate,
        windowEndsAt: budget.window.windowEndsAt,
        ...(budget.rateTrippedAt !== undefined ? { rateTrippedAt: budget.rateTrippedAt } : {}),
      }))
      .sort((a, b) => b.windowEndsAt - a.windowEndsAt || (a.intentId < b.intentId ? -1 : 1));
    return {
      configured: limit !== undefined,
      refusals: this.costRefusals,
      limits: limit
        ? {
            ...(limit.maxWindowCost !== undefined ? { maxWindowCost: limit.maxWindowCost } : {}),
            ...(limit.maxRatePerWindow !== undefined ? { maxRatePerWindow: limit.maxRatePerWindow } : {}),
            ...(limit.circuitWindowMs !== undefined ? { circuitWindowMs: limit.circuitWindowMs } : {}),
          }
        : {},
      totals: { intents: entries.length, spent, inFlightEstimate },
      windows: ordered.slice(0, Math.max(0, windowLimit)),
      truncated: ordered.length > windowLimit,
    };
  }

  /** E6.3: find the intent whose branch run matches a task-input escalation.
   *  Branch runIds are `${parentRunId}:${executor}`, so the escalation's runId
   *  alone is enough to locate the stored intent. deferred #42: when the state
   *  table misses, the archive is searched too, so approve-resume keeps working
   *  after a settled intent left the window. */
  async findIntentForBranchRun(branchRunId: string, executor: string): Promise<string | undefined> {
    for (const [intentId, result] of this.intents) {
      if (result.branches.some(branch => branch.runId === branchRunId && branch.executor === executor)) {
        return intentId;
      }
    }
    if (this.options.archive) {
      return this.options.archive.findByBranch(branchRunId, executor);
    }
    return undefined;
  }

  /** deferred #42: drop settled intents (and their requests) that moved to the
   *  archive. In-flight keys are untouched — they live in `pending`, not here. */
  removeIntents(intentIds: readonly string[]): number {
    let removed = 0;
    for (const intentId of intentIds) {
      if (this.intents.delete(intentId)) removed += 1;
      this.requests.delete(intentId);
    }
    return removed;
  }

  /** E5.3: serializable snapshot of idempotent intent results plus the original
   *  requests needed to resume/re-dispatch a branch after restart. */
  exportState(): OrchestratorSnapshot {
    return {
      intents: [...this.intents.values()].map(intent => structuredClone(intent)),
      requests: [...this.requests.entries()].map(([intentId, request]) => ({ intentId, request: structuredClone(request) })),
      budgets: Object.fromEntries(this.budgets),
    };
  }

  /** E5.3: restore intents/requests from a snapshot. */
  importState(snapshot: OrchestratorSnapshot): void {
    this.intents = new Map(snapshot.intents.map(intent => [intent.intentId, structuredClone(intent)]));
    this.requests = new Map(snapshot.requests.map(({ intentId, request }) => [intentId, structuredClone(request)]));
    // S4: absent in snapshots written by older versions — fresh counters then.
    this.budgets = snapshot.budgets
      ? new Map<string, IntentBudget>(Object.entries<IntentBudget>(snapshot.budgets))
      : new Map<string, IntentBudget>();
  }

  /** E6.2: write the operator's conflict settlement back into the stored intent. */
  resolveIntent(intentId: string, operator: Omit<OperatorResolution, 'decidedAt'>): FanOutResult {
    const current = this.intents.get(intentId);
    if (!current) throw new UnknownIntentError(`unknown intent: ${intentId}`);
    const resolved = applyConflictResolution(current, { ...operator, decidedAt: this.now().toISOString() });
    this.intents.set(intentId, resolved);
    return structuredClone(resolved);
  }

  /**
   * S13 V2 (design-long-running §5): a crash-recovery verdict settles a
   * restored intent as failed or canceled. The stored result's status is
   * overwritten in place (the branch rows keep their historical outcome);
   * late readers see the settled status instead of the pre-crash one.
   */
  settleRecovered(intentId: string, status: 'failed' | 'canceled'): FanOutResult {
    const current = this.intents.get(intentId);
    if (!current) throw new UnknownIntentError(`unknown intent: ${intentId}`);
    const settled: FanOutResult = { ...current, status };
    this.intents.set(intentId, settled);
    return structuredClone(settled);
  }

  /**
   * E6.3 re-dispatch: after a executor task is approved with human-supplied
   * parameters, re-run that branch and recompute the whole intent. The other
   * branches are untouched; the new branch replaces the old one.
   *
   * Execute intents (M-02): the fan-out delegation was single-use and is
   * already consumed, so a resume must carry a freshly issued execution
   * delegation. Replaying the consumed credential is rejected before dispatch
   * instead of producing a refused branch the caller could mistake for a
   * completed approval.
   *
   * Concurrency (M-03): same-turn resumes of different executors merge into one
   * generation that dispatches every member branch in parallel and commits a
   * single recompute, instead of two recomputes racing on the same pre-resume
   * snapshot and losing one branch.
   */
  async resumeBranch(
    intentId: string,
    executor: string,
    params: Record<string, unknown>,
    executionDelegation?: ExecutionDelegation,
  ): Promise<FanOutResult> {
    for (;;) {
      const generation = this.resumeGenerations.get(intentId);
      if (!generation) {
        const created: ResumeGeneration = {
          sealed: false,
          members: new Map([[executor, { executor, params, executionDelegation }]]),
          result: undefined as never,
        };
        this.resumeGenerations.set(intentId, created);
        created.result = this.runResumeGeneration(intentId, created).finally(() => {
          if (this.resumeGenerations.get(intentId) === created) this.resumeGenerations.delete(intentId);
        });
        return created.result.then(result => structuredClone(result));
      }
      // Once sealed the member set is final. A caller that reaches a sealed
      // generation is a later, sequential resume: wait for the commit and open
      // the next generation against the fresh snapshot.
      if (generation.sealed) {
        await generation.result.catch(() => {});
        continue;
      }
      if (generation.members.has(executor)) {
        return generation.result.then(result => structuredClone(result));
      }
      generation.members.set(executor, { executor, params, executionDelegation });
      return generation.result.then(result => structuredClone(result));
    }
  }

  private async runResumeGeneration(intentId: string, generation: ResumeGeneration): Promise<FanOutResult> {
    // Seal one microtask after creation: every resume issued in the same
    // synchronous turn (e.g. Promise.all of concurrent approvals) joins before
    // any dispatch starts; anything later is a sequential resume.
    await Promise.resolve();
    generation.sealed = true;
    const members = [...generation.members.values()];

    const previous = this.intents.get(intentId);
    const original = this.requests.get(intentId);
    if (!previous || !original) throw new UnknownIntentError(`unknown intent: ${intentId}`);
    for (const member of members) {
      if (!previous.branches.some(branch => branch.executor === member.executor)) {
        throw new DomainError(
          `intent ${intentId} has no branch for executor ${member.executor}`,
          'conflict',
        );
      }
    }
    // M-02: the original delegation was consumed when the execute fan-out
    // dispatched. A resume without a fresh credential would only replay the
    // spent nonce into a refused branch, so reject the request itself.
    if (original.mode === 'execute' && members.some(member => !member.executionDelegation)) {
      throw new DomainError(
        `intent ${intentId} resume in execute mode requires a fresh execution delegation`,
        'invalid',
      );
    }
    // S4: each member spawns one branch — check and charge the full generation
    // first. The breaker does not govern resumes (an operator-driven explicit
    // re-dispatch, design-supervision §7.1); the budget applies to every spawn.
    const budget = this.budgetOf(intentId);
    if (budget.used + members.length > this.budgetLimits.maxBranchesPerIntent) {
      const detail = `intent ${intentId} branch budget exhausted (used ${budget.used} / limit ${this.budgetLimits.maxBranchesPerIntent})`;
      this.options.onTerminationRefused?.({
        intentId, skill: original.skill, dataDomain: original.dataDomain,
        reason: 'budget-exceeded', detail, at: this.now().toISOString(),
      });
      throw new IntentBudgetExceededError(detail);
    }
    this.budgets.set(intentId, advanceBudget(budget, members.length));

    const resumeRequests = members.map(member => {
      const resumeRequest: FanOutRequest = { ...original, params: { ...original.params, ...member.params } };
      // The consumed fan-out credential must not ride the spread into dispatch.
      delete resumeRequest.executionDelegation;
      if (member.executionDelegation) resumeRequest.executionDelegation = member.executionDelegation;
      return { member, resumeRequest };
    });

    const outcomes = await Promise.all(
      resumeRequests.map(({ member, resumeRequest }) =>
        this.runTrackedBranch(
          member.executor,
          resumeRequest,
          previous.runId,
          intentId,
          this.nextResumeNo(previous, member.executor),
        ),
      ),
    );
    let settledBudget = this.budgetOf(intentId);
    for (const outcome of outcomes) settledBudget = settleBranch(settledBudget, outcome.ok);
    this.budgets.set(intentId, settledBudget);

    const memberExecutors = new Set(members.map(member => member.executor));
    const others = previous.branches.filter(existing => !memberExecutors.has(existing.executor));
    const branches = [...others, ...outcomes];
    const recomputed = recomputeResult(previous, branches, original.aggregation, () => this.now());
    const arbitrated = await this.maybeArbitrate(recomputed);
    const judged = await this.maybeJudge(arbitrated);
    this.intents.set(intentId, judged);
    if (judged.status === 'needs-operator') this.options.onConflict?.(judged.conflicts, judged);
    this.emit({
      type: 'intent-finished', intentId, runId: judged.runId, status: judged.status,
      ...(judged.dataDomainId ? { dataDomainId: judged.dataDomainId } : {}),
      at: this.now().toISOString(),
    });
    // S15 V2: drop the stream view with the settled resume result.
    this.streamViews.delete(intentId);
    this.intentBranchTotals.delete(intentId);
    return structuredClone(judged);
  }

  /**
   * F3: cancel every non-terminal branch of an intent; terminal branches are skipped.
   *
   * A-11: an intent is reachable from the moment its first branch is dispatched
   * (see `inFlight`), not only once the whole fan-out settles. Settled branches
   * are cancelled through the dispatcher and the outcome is written back into the
   * branch state and the recomputed aggregate, so a cancelled stance stops
   * counting instead of surviving into the next `resumeBranch` recompute.
   *
   * design-fan-out §7: a branch whose A2A stream is still live exposes no task id,
   * but its AbortController (kept in `branchSignals`) aborts the outbound request
   * at the transport edge — the stream is closed instead of waiting for it to
   * end, and the branch settles as `canceled` the moment the abort lands.
   */
  async cancelIntent(intentId: string): Promise<{ intentId: string; results: CancelBranchResult[] }> {
    const settled = this.intents.get(intentId);
    const source = settled ?? this.inFlight.get(intentId);
    if (!source) throw new UnknownIntentError(`unknown intent: ${intentId}`);

    const liveSignals = this.branchSignals.get(intentId);
    const cancellable = source.branches.filter(
      branch =>
        !isTerminalState(branch.state) &&
        ((branch.ok && branch.taskId) || (liveSignals?.has(branch.executor) ?? false))
    );
    const results = await Promise.all(cancellable.map(branch => this.cancelBranch(intentId, branch)));
    if (settled) this.writeBackCancellations(intentId, settled, results);
    return { intentId, results };
  }

  /**
   * Cancel one branch: abort its live stream first (§7, no task id needed), then
   * forward tasks/cancel when the branch already carries a task id. A successful
   * cancel (either path) marks the branch cancelled.
   */
  private async cancelBranch(intentId: string, branch: BranchOutcome): Promise<CancelBranchResult> {
    const controller = this.branchSignals.get(intentId)?.get(branch.executor);
    if (controller) controller.abort();
    // design-fan-out §7: a branch aborted mid-stream has no task id to name; the
    // result records it as cancelled with no task reference, which is the truth
    // for a transport-level abort.
    const taskId = branch.taskId!;
    if (taskId) {
      try {
        await this.dispatcher.cancel(branch.executor, taskId);
      } catch (error) {
        return {
          executor: branch.executor,
          taskId,
          canceled: false,
          reason: error instanceof Error ? error.message : 'cancel failed',
        };
      }
    }
    branch.ok = false;
    branch.state = 'canceled';
    branch.reason = 'canceled by the operator';
    return { executor: branch.executor, taskId, canceled: true };
  }

  /**
   * A-11: re-derive the stored result after branches were cancelled, so the
   * cancelled stance leaves the aggregate and the status reflects the change.
   * No-op when nothing was actually cancelled.
   */
  private writeBackCancellations(intentId: string, settled: FanOutResult, results: CancelBranchResult[]): void {
    if (!results.some(result => result.canceled)) return;
    this.intents.set(
      intentId,
      recomputeResult(settled, settled.branches, this.requests.get(intentId)?.aggregation, () => this.now())
    );
  }

  /**
   * A-11: expose a settled branch (with its task id) to `cancelIntent` while its
   * siblings are still running. No-op for a finalized fan-out or a branch that
   * never got a task id.
   */
  private publishBranch(intentId: string, branch: BranchOutcome): void {
    const live = this.inFlight.get(intentId);
    if (!live || !branch.ok || !branch.taskId) return;
    const index = live.branches.findIndex(entry => entry.runId === branch.runId);
    if (index !== -1) live.branches[index] = branch;
  }

  private branchRunId(parentRunId: string, executor: string, resumeNo: number): string {
    return resumeNo > 0 ? `${parentRunId}:${executor}:resume${resumeNo}` : `${parentRunId}:${executor}`;
  }

  /**
   * The next resume ordinal for a branch. The stored branch's runId carries the
   * last one (`…:executor:resumeN`), so counting replacements is not enough: the
   * replaced branch is the only one kept, which is why the previous count always
   * returned 1 and a second resume reused the first one's run id — overwriting
   * the metric entry, colliding in the replay timeline and mis-targeting cancels.
   */
  private nextResumeNo(previous: FanOutResult, executor: string): number {
    const base = `${previous.runId}:${executor}`;
    const prefix = `${base}:resume`;
    let highest = 0;
    for (const branch of previous.branches) {
      if (branch.executor !== executor || !branch.runId.startsWith(prefix)) continue;
      const ordinal = Number(branch.runId.slice(prefix.length));
      if (Number.isInteger(ordinal)) highest = Math.max(highest, ordinal);
    }
    return highest + 1;
  }

  /**
   * F2: reject a reused idempotency key that names a different request, instead
   * of answering it with the first request's result. Compared on the fields that
   * select which work runs and where it runs — `skill`, `params`, `dataDomain`,
   * `dataDomainId`, `executors`. Tuning knobs (`aggregation`, `branchTimeoutMs`,
   * `dataDomainHits`) do not change the dispatched work and a replay may omit them;
   * `runId` and the key itself are transport bookkeeping.
   */
  private assertSameRequest(incoming: FanOutRequest, stored: FanOutRequest | undefined): void {
    if (!stored) return;
    const fields: Array<keyof FanOutRequest> = ['skill', 'params', 'dataDomain', 'dataDomainId', 'executors'];
    const differing = fields.filter(field => !sameValue(incoming[field], stored[field]));
    if (differing.length > 0) {
      throw new IntentRequestConflictError(
        `intent ${incoming.intentId} is already registered with a different ${differing.join(', ')}; an idempotency key must identify one request`,
      );
    }
  }

  /** runBranch plus E1.7 metric lifecycle bookkeeping. */
  /** S4: read the per-intent termination state, defaulting to a fresh counter. */
  private budgetOf(intentId: string): IntentBudget {
    return this.budgets.get(intentId) ?? emptyBudget();
  }

  /**
   * E4.11 (design-a2a-push): wait for the peer to push the final task back for
   * a push-armed branch. Registers a waiter keyed by the agent-side task id;
   * `receivePushNotification` resolves it with a synthetic DispatchResult whose
   * terminal task goes through the exact same classification as a streamed one
   * (input-required → onTaskInput, failed → branch failure, else ok).
   */
  private awaitPushSettlement(
    taskId: string,
    entry: { runId: string; executor: string; skill: string; dataDomain: FanOutRequest['dataDomain'] },
  ): Promise<DispatchResult> {
    return new Promise<DispatchResult>(resolve => {
      this.pushWaiters.set(taskId, { resolve, ...entry });
    });
  }

  /**
   * E4.11 (design-a2a-push): receive an execution agent's pushed final Task
   * snapshot on the bearer-protected callback endpoint. Idempotent per taskId
   * — the first settlement wins: a replay for an already-settled task answers
   * `{ ok:true, idempotent:true }` and never re-lands, re-audits or re-escalates.
   * A bearer-valid push naming no waiting branch is audited
   * `push-notification-refused` and refused: an authenticated caller naming an
   * unknown task is an anomaly, not transport noise.
   */
  async receivePushNotification(task: Task): Promise<PushReceiveResult> {
    const now = this.now().toISOString();
    const waiter = this.pushWaiters.get(task.id);
    if (waiter === undefined) {
      if (this.pushProcessed.has(task.id)) {
        const prior = this.pushProcessed.get(task.id)!;
        return { ok: true, idempotent: true, state: prior.state, at: prior.at };
      }
      this.options.audit?.({
        ts: now, executor: '(push)', taskId: task.id, state: task.status.state,
        decision: 'push-notification-refused',
        detail: 'no push-armed branch is waiting for this task id',
      });
      return { ok: false, reason: 'unknown-task' };
    }
    this.pushWaiters.delete(task.id);
    this.pushProcessed.set(task.id, { state: task.status.state, at: now });
    this.options.audit?.({
      ts: now, runId: waiter.runId, executor: waiter.executor, skill: waiter.skill,
      dataDomain: waiter.dataDomain, taskId: task.id, state: task.status.state,
      decision: 'push-notification-received',
    });
    waiter.resolve({ ok: true, task, events: [], injectedHits: [] });
    return { ok: true, idempotent: false, state: task.status.state, at: now };
  }

  private async runTrackedBranch(
    executor: string,
    request: FanOutRequest,
    parentRunId: string,
    intentId: string,
    resumeNo = 0,
    divertedFrom: string | null = null,
    exhaustedNote: string | null = null,
    signal?: AbortSignal,
    contextAppendix?: DispatchRequest['contextAppendix'],
    skillInputs?: DispatchRequest['skillInputs'],
    memoryIndex?: DispatchRequest['memoryIndex'],
    budgetedDataDomainHits?: DispatchRequest['dataDomainHits'],
  ): Promise<BranchOutcome> {
    const branchRunId = this.branchRunId(parentRunId, executor, resumeNo);
    const metrics = this.options.metrics;
    const metricKey = { intentId, runId: branchRunId, executor };
    metrics?.enqueue(metricKey);

    // E1.5: with a cap configured the branch waits here, which is what turns
    // queue depth from a permanent 0 into a real signal.
    let release: SlotRelease;
    try {
      release = await this.acquireSlot(signal);
    } catch (error) {
      // design-fan-out §7: a branch cancelled while still queued never reached
      // a executor; settle it as `canceled` (same shape as an aborted stream),
      // not as a generic gate refusal/failure.
      if (error instanceof QueueWaitCancelledError) {
        metrics?.dequeue(metricKey);
        return {
          executor,
          runId: branchRunId,
          ok: false,
          events: [],
          state: 'canceled',
          reason: 'canceled by the operator',
        };
      }
      // Queue limit reached: record the refusal so saturation is observable
      // instead of only appearing as a failed branch.
      metrics?.refuse(metricKey);
      const reason = error instanceof Error ? error.message : 'branch refused';
      // #9: when the target was kept (saturated, no alternate) and still refused
      // by the global gate, attach the tried-candidates audit (design §4.5).
      return {
        executor,
        runId: branchRunId,
        ok: false,
        events: [],
        reason: exhaustedNote ? `${reason} (${exhaustedNote})` : reason,
      };
    }

    // A-10: everything after a successful acquire lives inside this try, so a
    // throw from the start-of-branch bookkeeping (metrics, event emit, or the
    // onDiverted hook — boot wires onProgress to SSE broadcast + audit write +
    // memory consolidation) still returns the lease. When release() only guarded
    // runBranch, one such throw stranded the slot for the process lifetime.
    let branch: BranchOutcome;
    try {
      metrics?.branchStarted({ intentId, runId: branchRunId, executor, skill: request.skill, startedAt: this.now().toISOString() });
      this.emit({ type: 'branch-started', intentId, runId: branchRunId, executor, skill: request.skill, at: this.now().toISOString() });
      // #9: record a diversion decision alongside the branch start so the operator
      // can trace from→to on the audit/event spine (design §4.5).
      if (divertedFrom) {
        metrics?.recordDiversion();
        this.emit({ type: 'branch-diverted', intentId, runId: branchRunId, from: divertedFrom, to: executor, skill: request.skill, at: this.now().toISOString() });
        this.options.onDiverted?.({ skill: request.skill, dataDomain: request.dataDomain, from: divertedFrom, to: executor, at: this.now().toISOString() });
      }
      branch = await this.runBranch(executor, request, parentRunId, resumeNo, signal, contextAppendix, skillInputs, memoryIndex, budgetedDataDomainHits, intentId);
    } finally {
      release();
    }
    // A-11: make the settled branch (now carrying its task id) visible to a
    // cancel that arrives before the sibling branches finish.
    this.publishBranch(intentId, branch);
    metrics?.branchEnded(intentId, branchRunId, executor, outcomeOf(branch));
    const settledAt = this.now().toISOString();
    this.emit({
      type: 'branch-ended', intentId, runId: branchRunId, executor,
      // `state` is the agent's own terminal verdict and `outcome` is the dispatch
      // category; they disagree exactly where the war-room needs them apart: a
      // executor that reports `failed` and a branch whose transport never completed
      // both settle as outcome `failed`. Publishing state whenever the runtime
      // holds it - the !ok paths included - is what lets a subscriber tell those
      // two apart (same conflation class as audit C-28).
      outcome: outcomeOf(branch), ...(branch.state !== undefined ? { state: branch.state } : {}),
      at: settledAt,
    });
    // S15 V2 (design-streaming §5): settle the branch in the stream view and
    // report the partially-ready count (N of M formal outcomes) as a count
    // fact on the event spine — never content.
    const liveView = this.streamViews.get(intentId);
    if (liveView !== undefined) {
      const settled = appendStreamFrame(liveView, {
        type: 'branch-settled',
        runId: branchRunId,
        outcome: streamOutcomeOf(outcomeOf(branch)),
        at: settledAt,
      });
      this.streamViews.set(intentId, settled);
      const settledCount = Object.values(settled.branches).filter(b => b.settled).length;
      this.emit({
        type: 'intent-partial',
        intentId,
        runId: branchRunId,
        settledCount,
        totalCount: this.intentBranchTotals.get(intentId) ?? settled.order.length,
        at: settledAt,
      });
    }
    return branch;
  }

  /** Immediately-resolved lease when no cap is configured. */
  private acquireSlot(signal?: AbortSignal): Promise<SlotRelease> {
    return this.slots ? this.slots.acquire(signal ? { signal } : {}) : Promise.resolve(() => {});
  }

  /**
   * S15 V2 (design-streaming §5): a working-frame increment arrived from a
   * branch dispatch. Appended to the intent's stream view and surfaced on the
   * progress spine as preview-only content; a fan-out with no live view (e.g.
   * a resume continuation after the original settled) drops the increment —
   * previews are replaceable and never persisted, so losing one is harmless.
   */
  private handleBranchDelta(intentId: string, delta: { executor: string; runId: string; seq: number; preview: string; at: string }): void {
    const view = this.streamViews.get(intentId);
    if (view === undefined) return;
    this.streamViews.set(
      intentId,
      appendStreamFrame(view, {
        type: 'branch-delta',
        runId: delta.runId,
        seq: delta.seq,
        preview: delta.preview,
        at: delta.at,
      }),
    );
    this.emit({ type: 'branch-delta', intentId, ...delta });
  }

  private async runBranch(executor: string, request: FanOutRequest, parentRunId: string, resumeNo = 0, signal?: AbortSignal, contextAppendix?: DispatchRequest['contextAppendix'], skillInputs?: DispatchRequest['skillInputs'], memoryIndex?: DispatchRequest['memoryIndex'], budgetedDataDomainHits?: DispatchRequest['dataDomainHits'], intentId?: string): Promise<BranchOutcome> {
    const branchRunId = this.branchRunId(parentRunId, executor, resumeNo);
    // deferred #33: execute-mode gate. An execute is an irreversible external
    // write, so it must carry a verified, unconsumed execution delegation; the
    // check happens before dispatch and any failure here is a refusal that
    // never leaves the runtime. Plan (the default) is unchanged.
    if (request.mode === 'execute') {
      const anchor = this.options.executionDelegation;
      const verdict = anchor
        ? await verifyAndConsumeExecutionDelegation(request.executionDelegation, {
            verifier: anchor.verifier,
            ledger: anchor.ledger,
            executor,
            skill: request.skill,
            capability: 'execute',
            ...(anchor.acceptedKeyIds ? { acceptedKeyIds: anchor.acceptedKeyIds } : {}),
            ...(anchor.now ? { now: anchor.now } : {}),
          })
        : { ok: false as const, reason: 'no-trust-anchor' };
      if (!verdict.ok) {
        this.options.onExecutionDelegationRefused?.({
          skill: request.skill,
          dataDomain: request.dataDomain,
          executor,
          reason: verdict.reason,
          at: this.now().toISOString(),
        });
        return { executor, runId: branchRunId, ok: false, events: [], reason: `execute refused: ${verdict.reason}` };
      }
    }
    // Named once so the E6.1 hook below hands the desk exactly the request the
    // branch was dispatched with (runId/executor/skill/dataDomain), not a reconstruction.
    const dispatchRequest: DispatchRequest = {
      executor,
      skill: request.skill,
      params: request.params,
      dataDomain: request.dataDomain,
      runId: branchRunId,
      // S1 V3 (design-context-engineering §5): the budget allocation may have
      // truncated dataDomain hits for the outbound copy; on resume no budget ran and
      // the original request hits are re-dispatched unchanged.
      ...(budgetedDataDomainHits
        ? { dataDomainHits: budgetedDataDomainHits, ...(request.dataDomainHitsOrigin ? { dataDomainHitsOrigin: request.dataDomainHitsOrigin } : {}) }
        : request.dataDomainHits
          ? { dataDomainHits: request.dataDomainHits, ...(request.dataDomainHitsOrigin ? { dataDomainHitsOrigin: request.dataDomainHitsOrigin } : {}) }
          : {}),
      // S1 (design-context-engineering §10): the memory appendix assembled at
      // the dispatch boundary rides the same layer as dataDomainHits — read-only,
      // assembled once per intent, shared by every branch of this fan-out.
      ...(contextAppendix !== undefined && contextAppendix.length > 0 ? { contextAppendix } : {}),
      // AM-01 (design-context-engineering §10.4): the top-level layered index
      // rides the same read-only outbound layer — always injected when a store
      // is configured, never caller-supplied, never written back.
      ...(memoryIndex !== undefined ? { memoryIndex } : {}),
      // S1 V2 (design-context-engineering §10.3): skill-declared input
      // assembly rides the same layer — the branch sees which declared fields
      // were supplied and which were left unavailable.
      ...(skillInputs !== undefined && skillInputs.length > 0 ? { skillInputs } : {}),
      // S6 V2 (design-observability §5): propagate the runtime's own trace
      // lineage. traceId is the intent-level runId (the fan-out root), spanId
      // the branch runId — both from runId naming, so the trace tree and the
      // outbound header stay the same namespace.
      ...(parentRunId !== undefined
        ? { traceparent: `00-${parentRunId}-${branchRunId}-01` }
        : {}),
      ...(signal !== undefined ? { signal } : {}),
      // S15 V2 (design-streaming §5): surface working-frame increments on the
      // request's narrow callback; the dispatcher adds executor/runId lineage,
      // this layer adds the intent that owns the stream view.
      ...(intentId === undefined
        ? {}
        : { onBranchDelta: delta => this.handleBranchDelta(intentId, delta) }),
      // E4.11 (design-a2a-push): an armed branch carries the receiver config,
      // so the dispatcher uses plain tasks/send and the peer pushes the final
      // snapshot back; unarmed branches keep the SSE path unchanged.
      ...(request.pushNotification === true && this.options.pushReceiver !== undefined
        ? { pushNotification: this.options.pushReceiver }
        : {}),
    };
    // E4.11: a push-armed branch's plain tasks/send accepts synchronously, so
    // the ack task id is known even though the branch is still waiting for the
    // push. The timeout handler below cancels by that id directly; without it,
    // `pending` would still be hanging on the push waiter and the late cancel
    // could never name the executor-side task.
    let ackTaskId: string | undefined;
    const pending = this.dispatcher
      .dispatch(dispatchRequest)
      .then(async result => {
        if (!result.ok) return result;
        ackTaskId = result.task.id;
        if (request.pushNotification === true) {
          // E4.11 (design-a2a-push): a plain tasks/send ack is not the final
          // task — the branch settles when the peer pushes it back. Register
          // the waiter keyed by the ack task id; receivePushNotification
          // resolves it with the pushed final task, so the classification
          // below stays identical to the streaming path.
          return this.awaitPushSettlement(result.task.id, {
            runId: branchRunId,
            executor,
            skill: request.skill,
            dataDomain: request.dataDomain,
          });
        }
        return result;
      })
      .catch(error => ({
        ok: false as const,
        reason: error instanceof Error ? error.message : 'dispatch rejected',
      }));

    const timeoutMs = request.branchTimeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const settled = timeoutMs
        ? await Promise.race([
            pending.then(outcome => ({ kind: 'settled' as const, outcome })),
            new Promise<{ kind: 'timeout' }>(resolve => {
              timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
            }),
          ])
        : await pending.then(outcome => ({ kind: 'settled' as const, outcome }));

      if (settled.kind === 'timeout') {
        // Giving up on the wait does not cancel the outbound request, and the
        // timed-out branch carries no task id — so nothing the operator can reach
        // would ever cancel the executor-side task. Settle the late result in the
        // background and best-effort cancel it, instead of leaving an orphan
        // running against a executor the runtime has already stopped accounting for.
        if (request.pushNotification === true && ackTaskId !== undefined) {
          // E4.11: the ack task id is known (plain tasks/send accepted), so the
          // executor-side task is cancelled by its real id right away, and the
          // abandoned waiter is dropped — a late push then reads as refused
          // (audited) instead of resolving into nothing.
          this.pushWaiters.delete(ackTaskId);
          void this.dispatcher.cancel(executor, ackTaskId).catch(() => {});
        } else {
          void pending.then(outcome => {
            if (!outcome.ok) return;
            void this.dispatcher.cancel(executor, outcome.task.id).catch(() => {});
          });
        }
        return { executor, runId: branchRunId, ok: false, events: [], timedOut: true, reason: `branch timed out after ${timeoutMs}ms` };
      }
      const outcome = settled.outcome;
      if (outcome.ok) {
        // E6.1: the executor stopped because it lacks input, which is a question
        // for the operator. Hand the settled dispatch to the oversight desk before
        // the branch is recorded, so the escalation carries the real task id.
        if (outcome.task.status.state === 'input-required') {
          this.options.onTaskInput?.(outcome, dispatchRequest);
        }
        // S10 V2 (design-tool-discovery §5.1, pinned by the S7 eval escalation
        // family): a task that settles *failed* is a branch failure, not a
        // transport success. Returning ok:true here let the recovery chain
        // skip it (`if (branch.ok) continue`) and the aggregate read it as a
        // stance-less completed branch — the intent then settled "completed"
        // with no conclusion, no tool-failed audit and no escalation (the
        // silent-failure hole the eval case pins). A failed terminal state is
        // therefore !ok with its failure reason, so the chain runs (verdict:
        // escalate when no alternate), `tool-failed` lands on the audit spine
        // and the intent fails.
        if (outcome.task.status.state === 'failed') {
          return {
            executor, runId: branchRunId, ok: false, state: 'failed',
            taskId: outcome.task.id, task: outcome.task, events: outcome.events,
            reason: outcome.task.status.message?.message ?? 'branch task failed',
          };
        }
        return {
          executor, runId: branchRunId, ok: true, taskId: outcome.task.id,
          state: outcome.task.status.state, task: outcome.task, events: outcome.events,
        };
      }
      // design-fan-out §7: an aborted stream is the operator cancelling, not the
      // executor failing — settle the branch as `canceled` so the aggregate and the
      // Web war-room show the truth instead of a generic dispatch failure.
      const aborted = signal?.aborted ?? false;
      return {
        executor, runId: branchRunId, ok: false, events: [],
        ...(aborted ? { state: 'canceled' as const } : {}),
        reason: aborted ? 'canceled by the operator' : outcome.reason,
      };
    } catch (error) {
      return { executor, runId: branchRunId, ok: false, events: [], reason: error instanceof Error ? error.message : 'branch failed' };
    } finally {
      // The losing branch of `Promise.race` is not cancelled by the race, so an
      // uncleared timer kept the event loop alive after the intent had settled.
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private now(): Date {
    return this.options.now ? this.options.now() : new Date();
  }

  private emit(event: ProgressEvent): void {
    this.options.onProgress?.(event);
  }

  /** S2: consult the decision backend on a needs-operator split, if configured. */
  private async maybeArbitrate(result: FanOutResult): Promise<FanOutResult> {
    const backend = this.options.decisionBackend;
    if (!backend || result.status !== 'needs-operator' || result.conflicts.length === 0) return result;
    return arbitrateConflict({
      result,
      backend,
      ...(this.options.arbitrationThreshold !== undefined
        ? { threshold: this.options.arbitrationThreshold }
        : {}),
      ...(this.options.allowUncalibratedArbitration !== undefined
        ? { allowUncalibrated: this.options.allowUncalibratedArbitration }
        : {}),
      ...(this.options.arbitrationMaxWaitMs !== undefined
        ? { maxWaitMs: this.options.arbitrationMaxWaitMs }
        : {}),
      now: () => this.now(),
    });
  }

  /** E1.3: adversarially review a rule-concluded multi-stance decision, when enabled. */
  private async maybeJudge(result: FanOutResult): Promise<FanOutResult> {
    const backend = this.options.decisionBackend;
    if (!backend || !this.options.judgeEnabled) return result;
    return judgeDecision({
      result,
      backend,
      ...(this.options.judgeThreshold !== undefined ? { threshold: this.options.judgeThreshold } : {}),
      ...(this.options.allowUncalibratedJudge !== undefined
        ? { allowUncalibrated: this.options.allowUncalibratedJudge }
        : {}),
      ...(this.options.judgeEscalateOnDisagreement !== undefined
        ? { escalateOnDisagreement: this.options.judgeEscalateOnDisagreement }
        : {}),
      ...(this.options.judgeMaxWaitMs !== undefined ? { maxWaitMs: this.options.judgeMaxWaitMs } : {}),
      now: () => this.now(),
    });
  }

  private newIntentId(): string {
    return this.options.newIntentId?.() ?? `intent-${crypto.randomUUID()}`;
  }

  private newRunId(): string {
    return this.options.newRunId?.() ?? `zeus-run-${crypto.randomUUID()}`;
  }
}

/** Order-insensitive deep equality for JSON-shaped values (idempotency guard). */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return stableStringify(a) === stableStringify(b);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

/** A-11: a branch is terminal when it settled on a final state; a branch with no
 *  state yet (or cancelled) is still cancelable, which is why this tolerates
 *  `undefined` instead of demanding a state. */
function isTerminalState(state: BranchOutcome['state']): boolean {
  return state !== undefined && TERMINAL_STATES.has(state);
}

/** Map a branch outcome to an E1.7 metric category. */
function outcomeOf(branch: BranchOutcome): BranchOutcomeKind {
  if (branch.timedOut) return 'timeout';
  if (branch.state === 'canceled') return 'canceled';
  if (!branch.ok) return 'failed';
  return 'completed';
}

/** S15 V2: the stream view's settlement vocabulary uses `ok` for a completed
 *  branch; the metrics kind maps onto it (completed -> ok). */
function streamOutcomeOf(outcome: BranchOutcomeKind): 'ok' | 'failed' | 'canceled' | 'timeout' {
  return outcome === 'completed' ? 'ok' : outcome;
}
