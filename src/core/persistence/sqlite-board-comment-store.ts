/**
 * Durable implementation of `BoardCommentStore` (migration 0032: board_task_comments).
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AddBoardTaskCommentInput,
  BoardCommentStore,
  BoardTaskComment,
  CommentAuthorKind,
} from '../../board/comment-store.js';

type Row = Record<string, unknown>;

function rowToComment(row: Row): BoardTaskComment {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    authorKind: String(row.author_kind) as CommentAuthorKind,
    authorId: String(row.author_id),
    authorName: String(row.author_name),
    content: String(row.content),
    createdAt: String(row.created_at),
  };
}

export class SqliteBoardCommentStore implements BoardCommentStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(taskId: string): BoardTaskComment[] {
    const rows = this.db
      .prepare('SELECT * FROM board_task_comments WHERE task_id = ? ORDER BY created_at ASC, id ASC')
      .all(taskId) as Row[];
    return rows.map(rowToComment);
  }

  add(input: AddBoardTaskCommentInput): BoardTaskComment {
    const comment: BoardTaskComment = {
      id: `cmt_${randomUUID()}`,
      taskId: input.taskId,
      authorKind: input.authorKind,
      authorId: input.authorId,
      authorName: input.authorName,
      content: input.content,
      createdAt: this.now().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO board_task_comments
          (id, task_id, author_kind, author_id, author_name, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        comment.id,
        comment.taskId,
        comment.authorKind,
        comment.authorId,
        comment.authorName,
        comment.content,
        comment.createdAt,
      );
    return comment;
  }
}