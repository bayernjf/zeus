/**
 * In-process asynchronous task worker (T-M7-01/#11). Decouples claiming a
 * task (HTTP request: match → dispatched → running, persisted) from executing
 * it (the hardened runner, which may block on retries or decision checkpoints).
 *
 * Concurrency model (F1.1, phase 2.4): the queue is split into one FIFO bucket
 * per employee (phase 2), falling back to per-position for legacy tasks, so
 * tasks of the same employee/position keep submission order while different
 * buckets run in parallel. A bucket's concurrency is
 * `min(org.concurrencyLimit, employee.profile.concurrency)` for an employee
 * (default 2, range 1–5) and 1 for a legacy position; total concurrency stays
 * bounded by `concurrencyLimit` on the organization (default 2; 1 reproduces
 * the original serial drain). A task is never enqueued twice (queued or
 * active). On start the worker recovers every task left in `running` (a claimed
 * task interrupted by a crash) and re-runs it; durable action/decision
 * idempotency prevents duplicate side effects.
 *
 * Known limitation: the hardened runner settles retries inside `runClaimed`,
 * so a task waiting on retry backoff still holds its slot. Releasing the slot
 * across backoff is a later slice; the acceptance criteria for F1.1 cover
 * per-bucket ordering and the bounded parallel window only.
 *
 * Scope: this is a single-process scheduler. Multi-process leasing / fencing
 * (locked_by, locked_at with TTL) is a later hardening slice; for now run one
 * worker per deployment.
 */
import type { OrgService } from './org-service.js';
import type { OrgTaskExecutor } from './org-service.js';
import { DEFAULT_AGENT_CONCURRENCY } from './roster.js';

export interface TaskWorkerDeps {
  org: OrgService;
  executor: OrgTaskExecutor;
  /** Interval for the periodic drain/recovery sweep (ms). */
  intervalMs?: number;
  /** F1.1: fallback concurrency when the task's organization sets none (default 2). */
  concurrencyLimit?: number;
  /** Notified when a queued task fails to settle; the task itself is failed. */
  onError?: (taskId: string, error: unknown) => void;
  /**
   * Called after a task leaves the worker, whatever the outcome.
   *
   * The board projects an org task's state onto its card, but only when
   * somebody asks: the page syncs on load. A card started from nudge or curl
   * therefore sat in `in_progress` forever while its org task had long since
   * reached `review` — the work was finished and invisible. This hook is where
   * that projection gets pushed instead of pulled.
   */
  onSettled?: (taskId: string) => void;
  /** Clock/queueing hooks, primarily for tests. */
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (handle: ReturnType<typeof setInterval>) => void;
}

const DEFAULT_INTERVAL_MS = 1000;
const DEFAULT_CONCURRENCY = 2;
/**
 * Prefix for tasks whose employee/position cannot be resolved. Each such task
 * gets its own bucket: a shared bucket would let a later enqueue overwrite
 * the earlier task's limit and serialize unrelated failures.
 */
const UNASSIGNED = '__unassigned__';

export class TaskWorker {
  private readonly org: OrgService;
  private readonly executor: OrgTaskExecutor;
  private readonly intervalMs: number;
  private readonly defaultLimit: number;
  private readonly onError: ((taskId: string, error: unknown) => void) | undefined;
  private readonly onSettled: ((taskId: string) => void) | undefined;
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void;

  /** Per-position FIFO buckets; a bucket holds only queued task ids. */
  private readonly buckets = new Map<string, string[]>();
  /** Every queued or active task id, for duplicate suppression. */
  private readonly known = new Set<string>();
  /** Task id → effective concurrency limit of its organization. */
  private readonly limitByTask = new Map<string, number>();
  /** Bucket → max concurrent tasks allowed to run in that bucket (2.4). */
  private readonly limitByBucket = new Map<string, number>();
  private readonly active = new Set<string>();
  /** Tasks currently executing per bucket; >0 keeps the bucket out of the pump. */
  private readonly activeByBucket = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private pumping = false;
  private started = false;

  constructor(deps: TaskWorkerDeps) {
    this.org = deps.org;
    this.executor = deps.executor;
    this.intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.defaultLimit = deps.concurrencyLimit ?? DEFAULT_CONCURRENCY;
    this.onError = deps.onError;
    this.onSettled = deps.onSettled;
    this.setIntervalFn = deps.setIntervalFn ?? setInterval;
    this.clearIntervalFn = deps.clearIntervalFn ?? clearInterval;
  }

  get isStarted(): boolean {
    return this.started;
  }

  /** Number of tasks queued but not yet executing (tests/observability). */
  get pending(): number {
    let total = 0;
    for (const ids of this.buckets.values()) total += ids.length;
    return total;
  }

  get activeCount(): number {
    return this.active.size;
  }

  /**
   * Start the worker: recover interrupted tasks and begin draining. Idempotent.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.recover();
    this.timer = this.setIntervalFn(() => {
      void this.pump();
    }, this.intervalMs);
    // Do not keep the process alive solely for the sweep timer.
    (this.timer as { unref?: () => void })?.unref?.();
    void this.pump();
  }

  stop(): void {
    this.started = false;
    if (this.timer) {
      this.clearIntervalFn(this.timer);
      this.timer = undefined;
    }
  }

  /** Enqueue a claimed task for execution; duplicate enqueues are ignored. */
  enqueue(taskId: string): void {
    if (this.known.has(taskId)) return;
    this.schedule(taskId);
    if (this.started) void this.pump();
  }

  /** Re-enqueue every task left in `running` (crash recovery). */
  recover(): void {
    for (const task of this.org.listTasks()) {
      if (task.status === 'running' && !this.known.has(task.id)) this.schedule(task.id);
    }
  }

  /** Place one task into its concurrency bucket and resolve both limits. */
  private schedule(taskId: string): void {
    let task;
    try {
      task = this.org.getTask(taskId);
    } catch {
      // Unknown id: queue it anyway so the failed runClaimed surfaces through
      // onError instead of being silently dropped.
      this.enqueueInto(this.unassignedBucket(taskId), taskId, this.defaultLimit, this.defaultLimit);
      return;
    }
    const orgLimit = this.org.getOrganization(task.organizationId).concurrencyLimit ?? this.defaultLimit;

    // Phase-2 concurrency key: the employee.
    const bucket = task.employeeId ?? this.unassignedBucket(taskId);
    if (task.employeeId) {
      const employee = this.org.getEmployee(task.employeeId);
      if (!employee) {
        // Roster row gone (or no roster assembled): park under its own bucket
        // so the runClaimed failure surfaces through onError without sharing a
        // pool with unrelated tasks.
        this.enqueueInto(this.unassignedBucket(taskId), taskId, orgLimit, this.defaultLimit);
        return;
      }
      // An employee pool runs up to its profile concurrency (1–5, default 2),
      // never above the organization's own ceiling.
      const profileLimit = employee.profile?.concurrency ?? DEFAULT_AGENT_CONCURRENCY;
      this.enqueueInto(bucket, taskId, orgLimit, Math.min(orgLimit, profileLimit));
      return;
    }
    this.enqueueInto(this.unassignedBucket(taskId), taskId, orgLimit, this.defaultLimit);
  }

  private unassignedBucket(taskId: string): string {
    return `${UNASSIGNED}:${taskId}`;
  }

  /** Add one task to a bucket and record its org-level and bucket-level limits. */
  private enqueueInto(bucket: string, taskId: string, orgLimit: number, bucketLimit: number): void {
    const bucketQueue = this.buckets.get(bucket) ?? [];
    bucketQueue.push(taskId);
    this.buckets.set(bucket, bucketQueue);
    this.known.add(taskId);
    this.limitByTask.set(taskId, orgLimit);
    this.limitByBucket.set(bucket, bucketLimit);
  }

  /** Effective bound: never exceed any involved organization's own limit. */
  private limit(): number {
    let limit = this.defaultLimit;
    for (const taskId of this.known) {
      const taskLimit = this.limitByTask.get(taskId);
      if (taskLimit !== undefined && taskLimit < limit) limit = taskLimit;
    }
    return limit;
  }

  /** Max concurrent tasks allowed in a bucket; falls back to the default. */
  private bucketLimit(bucket: string): number {
    return this.limitByBucket.get(bucket) ?? this.defaultLimit;
  }

  /**
   * Launch every runnable task, then return. Each settlement re-enters the
   * pump, so the sweep timer and completions both drive progress.
   */
  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      let launched = true;
      while (launched) {
        launched = false;
        if (this.active.size >= this.limit()) break;
        for (const [bucket, ids] of this.buckets) {
          if (this.active.size >= this.limit()) break;
          if ((this.activeByBucket.get(bucket) ?? 0) >= this.bucketLimit(bucket)) continue; // bucket pool full
          const taskId = ids.shift();
          if (taskId === undefined) {
            this.buckets.delete(bucket);
            continue;
          }
          if (ids.length === 0) this.buckets.delete(bucket);
          if (this.active.has(taskId)) continue;
          this.active.add(taskId);
          this.activeByBucket.set(bucket, (this.activeByBucket.get(bucket) ?? 0) + 1);
          launched = true;
          void this.execute(taskId, bucket);
        }
      }
    } finally {
      this.pumping = false;
    }
  }

  private async execute(taskId: string, bucket: string): Promise<void> {
    try {
      // A task cancelled (or otherwise settled) while it sat in the queue must
      // never be run: skip it silently instead of surfacing a status conflict
      // through onError. runClaimed still guards the running case.
      if (this.org.getTask(taskId).status !== 'running') return;
      await this.org.runClaimed(taskId, this.executor);
    } catch (error) {
      this.onError?.(taskId, error);
    } finally {
      this.active.delete(taskId);
      const remaining = (this.activeByBucket.get(bucket) ?? 1) - 1;
      if (remaining > 0) this.activeByBucket.set(bucket, remaining);
      else {
        this.activeByBucket.delete(bucket);
        // Do not keep a stale per-bucket limit after the pool empties; a later
        // employee profile change must take effect on the next enqueue.
        if (!this.buckets.has(bucket)) this.limitByBucket.delete(bucket);
      }
      this.known.delete(taskId);
      this.limitByTask.delete(taskId);
      // Push the settled state back before the pump refills the slot: whoever
      // can see the card should see the outcome, not "running" forever.
      try {
        this.onSettled?.(taskId);
      } catch (error) {
        // A projection failure must never be mistaken for a task failure.
        this.onError?.(taskId, error);
      }
      // A settlement frees a slot; re-enter the pump on the microtask queue so
      // the running loop always finishes its own bookkeeping first.
      if (this.started) queueMicrotask(() => void this.pump());
    }
  }

  /**
   * Test/helper: wait until the queue is empty and no task is executing.
   * Because pump schedules work on the microtask/await chain, poll on the
   * event loop until settled.
   */
  async drain(): Promise<void> {
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    for (;;) {
      if (this.pending === 0 && this.active.size === 0 && !this.pumping) return;
      await sleep(2);
    }
  }
}
