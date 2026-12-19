import { describe, expect, it } from 'vitest';
import { openSqlite, migrate } from './index.js';
import { SqliteBoardStore } from './sqlite-board-store.js';
import type { BoardTask } from '../../board/model.js';

function sample(overrides: Partial<BoardTask> = {}): BoardTask {
  return {
    format: 'zeus-board-task',
    version: 1,
    id: 'b-001',
    title: 'Board store roundtrip',
    description: 'line one\nline two',
    status: 'todo',
    assignee: { type: 'agent', id: 'codex', name: 'codex' },
    origin: { type: 'human', id: 'cli', name: 'cli' },
    acceptance: 'tests pass',
    repo: '/tmp/repo',
    evidence: 'run org-t-1 · done',
    dependsOn: ['b-000'],
    execution: { orgTaskId: 'org-t-1', repo: '/tmp/repo', baseRef: 'dev', runtimeId: 'codex' },
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:01:00.000Z',
    ...overrides,
  };
}

describe('SqliteBoardStore', () => {
  it('creates board_tasks through migration 0014', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='board_tasks'")
      .get() as { name: string } | undefined;
    expect(row?.name).toBe('board_tasks');
    const migration = db
      .prepare("SELECT id FROM schema_migrations WHERE id='0014_board_tasks'")
      .get() as { id: string } | undefined;
    expect(migration?.id).toBe('0014_board_tasks');
  });

  it('round-trips every projection', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    store.put(sample({ clientRef: 'chat-turn-1' }));

    const loaded = store.get('b-001');
    expect(loaded).toEqual(sample({ clientRef: 'chat-turn-1' }));
    expect(store.list()).toHaveLength(1);
  });

  it('keeps the card repo across a reopen', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    new SqliteBoardStore(db).put(sample());
    const reopened = new SqliteBoardStore(db);
    expect(reopened.get('b-001')?.repo).toBe('/tmp/repo');
    // A card without one must not come back with a phantom empty string.
    reopened.put(sample({ id: 'b-002', repo: undefined }));
    expect(reopened.get('b-002')?.repo).toBeUndefined();
  });

  it('upserts and deletes', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    store.put(sample());
    store.put(sample({ title: 'Renamed', status: 'done', evidence: null }));
    expect(store.get('b-001')?.title).toBe('Renamed');
    expect(store.get('b-001')?.status).toBe('done');
    expect(store.get('b-001')?.evidence).toBeNull();
    expect(store.delete('b-001')).toBe(true);
    expect(store.delete('b-001')).toBe(false);
    expect(store.get('b-001')).toBeUndefined();
  });

  it('never reuses an allocated id after deletion or reopen', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    const firstId = store.allocateTaskId();
    expect(firstId).toBe('b-001');
    store.put(sample({ id: firstId }));
    expect(store.delete(firstId)).toBe(true);
    expect(store.allocateTaskId()).toBe('b-002');

    const reopened = new SqliteBoardStore(db);
    expect(reopened.allocateTaskId()).toBe('b-003');
  });

  it('seeds the sequence from existing cards during migration', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    store.put(sample({ id: 'b-007' }));
    db.exec('DROP TABLE board_task_sequence');
    db.prepare("DELETE FROM schema_migrations WHERE id='0018_board_task_sequence'").run();
    migrate(db);
    expect(store.allocateTaskId()).toBe('b-008');
  });

  it('keeps minimal cards minimal', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    const minimal: BoardTask = {
      format: 'zeus-board-task',
      version: 1,
      id: 'b-002',
      title: 'minimal',
      status: 'backlog',
      createdAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
    };
    store.put(minimal);
    const loaded = store.get('b-002')!;
    expect(loaded.description).toBeUndefined();
    expect(loaded.assignee).toBeUndefined();
    expect(loaded.dependsOn).toBeUndefined();
    expect(loaded.execution).toBeUndefined();
    expect(loaded.clientRef).toBeUndefined();
    // SQLite cannot tell "absent" from null; the column reads back as null.
    expect(loaded.evidence).toBeNull();
  });

  it('round-trips clientRef and enforces uniqueness per organization', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    store.put(sample({ id: 'b-001', organizationId: 'org-a', clientRef: 'ref-1' }));
    store.put(sample({ id: 'b-002', organizationId: 'org-b', clientRef: 'ref-1' }));
    store.put(sample({ id: 'b-003', organizationId: 'org-a', clientRef: 'ref-2' }));
    store.put(sample({ id: 'b-004', clientRef: 'ref-1' })); // legacy no-org scope

    expect(store.findByClientRef('org-a', 'ref-1')?.id).toBe('b-001');
    expect(store.findByClientRef('org-b', 'ref-1')?.id).toBe('b-002');
    expect(store.findByClientRef('org-a', 'ref-2')?.id).toBe('b-003');
    expect(store.findByClientRef(undefined, 'ref-1')?.id).toBe('b-004');
    expect(store.findByClientRef('org-a', 'missing')).toBeUndefined();
    expect(() => store.put(sample({ id: 'b-005', organizationId: 'org-a', clientRef: 'ref-1' }))).toThrow(/UNIQUE/i);
    expect(() => store.put(sample({ id: 'b-006', clientRef: 'ref-1' }))).toThrow(/UNIQUE/i);
  });

  it('round-trips organization_id and filters the list by org', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteBoardStore(db);
    store.put(sample({ id: 'b-001', organizationId: 'org-a' }));
    store.put(sample({ id: 'b-002', organizationId: 'org-b' }));
    store.put(sample({ id: 'b-003' })); // legacy card, no org

    expect(store.get('b-001')?.organizationId).toBe('org-a');
    expect(store.list('org-a').map((t) => t.id)).toEqual(['b-001']);
    expect(store.list('org-b').map((t) => t.id)).toEqual(['b-002']);
    expect(store.list().map((t) => t.id)).toEqual(['b-001', 'b-002', 'b-003']);
  });
});
