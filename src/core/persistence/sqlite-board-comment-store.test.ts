import { describe, expect, it } from 'vitest';
import { openSqlite, migrate } from './index.js';
import { SqliteBoardCommentStore } from './sqlite-board-comment-store.js';

describe('SqliteBoardCommentStore', () => {
  it('applies migration 0032 and creates the comments table', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='board_task_comments'")
      .get() as { name: string } | undefined;
    expect(table?.name).toBe('board_task_comments');
    const migration = db
      .prepare("SELECT id FROM schema_migrations WHERE id='0032_board_task_comments'")
      .get() as { id: string } | undefined;
    expect(migration?.id).toBe('0032_board_task_comments');
  });

  it('round-trips human and agent comments in order, isolated per card', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    let now = new Date('2026-12-16T09:00:00.000Z');
    const store = new SqliteBoardCommentStore(db, () => now);

    const first = store.add({
      taskId: 'b-1',
      authorKind: 'human',
      authorId: 'operator',
      authorName: '我',
      content: '第一版看下',
    });
    now = new Date('2026-12-16T09:05:00.000Z');
    const second = store.add({
      taskId: 'b-1',
      authorKind: 'agent',
      authorId: 'emp-doubao',
      authorName: 'doubao',
      content: '看完了，LGTM',
    });
    store.add({
      taskId: 'b-2',
      authorKind: 'human',
      authorId: 'operator',
      authorName: '我',
      content: '另一张卡',
    });

    const list = store.list('b-1');
    expect(list.map(c => c.id)).toEqual([first.id, second.id]);
    expect(list[0]).toMatchObject({ authorKind: 'human', authorName: '我', content: '第一版看下' });
    expect(list[1]).toMatchObject({
      authorKind: 'agent',
      authorId: 'emp-doubao',
      authorName: 'doubao',
      createdAt: '2026-12-16T09:05:00.000Z',
    });
    expect(store.list('b-2')).toHaveLength(1);
    expect(store.list('missing')).toEqual([]);
  });
});