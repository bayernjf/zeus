/**
 * Durable board store (migration 0014). JSON columns carry the participant and
 * execution projections; `format`/`version` are reattached on read like the
 * org store does.
 */

import type { DatabaseSync } from 'node:sqlite';
import { formatBoardTaskId, type BoardExecution, type BoardStatus, type BoardTask, type ParticipantRef } from '../../board/model.js';
import type { BoardStore } from '../../board/store.js';

const opt = <T>(value: T | undefined): T | null => value ?? null;

function parseJson<T>(value: unknown): T | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    return undefined;
  }
}

function parseList(value: unknown): string[] | undefined {
  const parsed = parseJson<unknown>(value);
  if (!Array.isArray(parsed)) return undefined;
  const cleaned = parsed.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  return cleaned.length ? cleaned : undefined;
}

interface BoardRow {
  id: string;
  organization_id: string | null;
  title: string;
  description: string | null;
  status: string;
  assignee_json: string | null;
  origin_json: string | null;
  acceptance: string | null;
  repo: string | null;
  evidence: string | null;
  depends_on_json: string;
  execution_json: string | null;
  client_ref: string | null;
  created_at: string;
  updated_at: string;
}

export class SqliteBoardStore implements BoardStore {
  constructor(private readonly db: DatabaseSync) {}

  list(organizationId?: string): BoardTask[] {
    const rows = (organizationId === undefined
      ? this.db.prepare('SELECT * FROM board_tasks ORDER BY created_at ASC, id ASC').all()
      : this.db
          .prepare('SELECT * FROM board_tasks WHERE organization_id = ? ORDER BY created_at ASC, id ASC')
          .all(organizationId)) as unknown as BoardRow[];
    return rows.map((row) => this.toTask(row));
  }

  get(id: string): BoardTask | undefined {
    const row = this.db.prepare('SELECT * FROM board_tasks WHERE id = ?').get(id) as
      | BoardRow
      | undefined;
    return row ? this.toTask(row) : undefined;
  }

  findByClientRef(organizationId: string | undefined, clientRef: string): BoardTask | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM board_tasks
         WHERE client_ref = ? AND COALESCE(organization_id, '') = ?
         LIMIT 1`,
      )
      .get(clientRef, organizationId ?? '') as BoardRow | undefined;
    return row ? this.toTask(row) : undefined;
  }

  allocateTaskId(): string {
    const row = this.db
      .prepare(
        `INSERT INTO board_task_sequence (id, value) VALUES (1, 1)
         ON CONFLICT(id) DO UPDATE SET value = value + 1
         RETURNING value`,
      )
      .get() as { value: number } | undefined;
    if (!row) throw new Error('failed to allocate board task id');
    return formatBoardTaskId(Number(row.value));
  }

  put(task: BoardTask): BoardTask {
    this.db
      .prepare(
        `INSERT INTO board_tasks (
           id, organization_id, title, description, status, assignee_json, origin_json, acceptance,
           repo, evidence, depends_on_json, execution_json, client_ref, created_at, updated_at
         ) VALUES (
           @id, @organization_id, @title, @description, @status, @assignee, @origin, @acceptance,
           @repo, @evidence, @depends_on, @execution, @client_ref, @created_at, @updated_at
         )
         ON CONFLICT(id) DO UPDATE SET
           organization_id=@organization_id, title=@title, description=@description, status=@status,
           assignee_json=@assignee, origin_json=@origin, acceptance=@acceptance,
           repo=@repo, evidence=@evidence, depends_on_json=@depends_on,
           execution_json=@execution, client_ref=@client_ref, updated_at=@updated_at`,
      )
      .run({
        id: task.id,
        organization_id: opt(task.organizationId),
        title: task.title,
        description: opt(task.description),
        status: task.status,
        assignee: task.assignee ? JSON.stringify(task.assignee) : null,
        origin: task.origin ? JSON.stringify(task.origin) : null,
        acceptance: opt(task.acceptance),
        repo: opt(task.repo),
        evidence: opt(task.evidence),
        depends_on: JSON.stringify(task.dependsOn ?? []),
        execution: task.execution ? JSON.stringify(task.execution) : null,
        client_ref: opt(task.clientRef),
        created_at: task.createdAt,
        updated_at: task.updatedAt,
      });
    return this.get(task.id)!;
  }

  delete(id: string): boolean {
    const res = this.db.prepare('DELETE FROM board_tasks WHERE id = ?').run(id);
    return Number(res.changes ?? 0) > 0;
  }

  private toTask(row: BoardRow): BoardTask {
    const assignee = parseJson<ParticipantRef>(row.assignee_json);
    const origin = parseJson<ParticipantRef>(row.origin_json);
    const execution = parseJson<BoardExecution>(row.execution_json);
    const dependsOn = parseList(row.depends_on_json);
    return {
      format: 'zeus-board-task',
      version: 1,
      id: row.id,
      ...(row.organization_id !== null ? { organizationId: row.organization_id } : {}),
      title: row.title,
      ...(row.description !== null ? { description: row.description } : {}),
      status: row.status as BoardStatus,
      ...(assignee ? { assignee } : {}),
      ...(origin ? { origin } : {}),
      ...(row.acceptance !== null ? { acceptance: row.acceptance } : {}),
      ...(row.repo !== null ? { repo: row.repo } : {}),
      evidence: row.evidence,
      ...(dependsOn ? { dependsOn } : {}),
      ...(execution ? { execution } : {}),
      ...(row.client_ref !== null ? { clientRef: row.client_ref } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
