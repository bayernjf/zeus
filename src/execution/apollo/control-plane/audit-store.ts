/**
 * Apollo control plane — kernel audit store (P0 port).
 *
 * Apollo's `audit_events` is an append-only, store-wide sequence of model
 * changes and human gate decisions. It is deliberately separate from zeus's
 * signed decision audit chain: the decision chain records policy/approval
 * events; this table records kernel lifecycle (task/run/role/team/budget)
 * events and is exported with a task's evidence.
 *
 * The table is created by migration 0015 in `core/persistence/schema.ts`. The
 * store itself is hand-written SQL on `node:sqlite`, matching the run-evidence
 * slice, so it stays usable without drizzle.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type KernelAuditActor = 'operator' | 'system';

export type KernelAuditEventType =
  | 'role.created'
  | 'role.updated'
  | 'role.deleted'
  | 'team.created'
  | 'team.updated'
  | 'team.deleted'
  | 'task.created'
  | 'task.updated'
  | 'task.deleted'
  | 'task.cancelled'
  | 'task.final_lane.selected'
  | 'run.accepted'
  | 'run.rejected'
  | 'pipeline.step.approved'
  | 'pipeline.step.rejected'
  | 'pipeline.retried'
  | 'pipeline.rerun'
  | 'pipeline.planned'
  | 'pipeline.dag.executed'
  | 'pipeline.dag.paused'
  | 'pipeline.dag.resumed'
  | 'parallel.executed'
  | 'budget.blocked'
  | 'run.rerun'
  | 'handoff.recorded';

export type KernelAuditEvent = {
  id: string;
  seq: number;
  taskId: string | null;
  teamId: string | null;
  actor: KernelAuditActor;
  type: KernelAuditEventType;
  data: Record<string, unknown>;
  at: string;
};

export type AppendKernelAuditInput = {
  type: KernelAuditEventType;
  taskId?: string | null;
  teamId?: string | null;
  actor?: KernelAuditActor;
  data?: Record<string, unknown>;
  at?: string;
};

export type ListKernelAuditFilter = {
  taskId?: string;
  teamId?: string;
  type?: KernelAuditEventType;
  /** Newest N; default 200, capped at 1000. */
  limit?: number;
};

interface AuditRow {
  id: string;
  seq: number;
  task_id: string;
  team_id: string;
  actor: string;
  type: string;
  data_json: string;
  at: string;
}

function parseData(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function rowToEvent(row: AuditRow): KernelAuditEvent {
  return {
    id: row.id,
    seq: row.seq,
    taskId: row.task_id || null,
    teamId: row.team_id || null,
    actor: row.actor === 'system' ? 'system' : 'operator',
    type: row.type as KernelAuditEventType,
    data: parseData(row.data_json),
    at: row.at,
  };
}

/** `node:sqlite` implementation of apollo's kernel audit log. */
export class SqliteKernelAuditStore {
  constructor(private readonly db: DatabaseSync) {}

  append(input: AppendKernelAuditInput): KernelAuditEvent {
    const event: KernelAuditEvent = {
      id: randomUUID(),
      seq: this.nextSeq(),
      taskId: input.taskId ?? null,
      teamId: input.teamId ?? null,
      actor: input.actor ?? 'operator',
      type: input.type,
      data: input.data ?? {},
      at: input.at ?? new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO apollo_audit_events
          (id, seq, task_id, team_id, actor, type, data_json, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.id,
        event.seq,
        event.taskId ?? '',
        event.teamId ?? '',
        event.actor,
        event.type,
        JSON.stringify(event.data),
        event.at,
      );
    return event;
  }

  /** Audit events in store order; filters are additive; `limit` keeps the newest N. */
  list(filter: ListKernelAuditFilter = {}): KernelAuditEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM apollo_audit_events ORDER BY seq ASC')
      .all() as unknown as AuditRow[];
    const events = rows
      .map(rowToEvent)
      .filter(
        event =>
          (!filter.taskId || event.taskId === filter.taskId) &&
          (!filter.teamId || event.teamId === filter.teamId) &&
          (!filter.type || event.type === filter.type),
      );
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 1000);
    return events.length > limit ? events.slice(events.length - limit) : events;
  }

  nextSeq(): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM apollo_audit_events')
      .get() as { seq?: number } | undefined;
    return Number(row?.seq ?? 1);
  }
}
