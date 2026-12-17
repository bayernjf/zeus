/**
 * T0-M9e: task-card comments — the card's own thread.
 *
 * A comment is left by a human or by an agent employee; both sit on the same
 * footing, so the type only records who wrote it (`authorKind` + `authorId`),
 * not a permission tier. The table lives in migration `0032_board_task_comments`;
 * `MemoryBoardCommentStore` backs tests, `SqliteBoardCommentStore` is durable.
 */
import { randomUUID } from 'node:crypto';

export type CommentAuthorKind = 'human' | 'agent';

export interface BoardTaskComment {
  id: string;
  taskId: string;
  authorKind: CommentAuthorKind;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface AddBoardTaskCommentInput {
  taskId: string;
  authorKind: CommentAuthorKind;
  authorId: string;
  authorName: string;
  content: string;
}

export interface BoardCommentStore {
  list(taskId: string): BoardTaskComment[];
  add(input: AddBoardTaskCommentInput): BoardTaskComment;
}

export const BOARD_COMMENT_MAX_CHARS = 4000;

export class MemoryBoardCommentStore implements BoardCommentStore {
  private readonly comments = new Map<string, BoardTaskComment[]>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  list(taskId: string): BoardTaskComment[] {
    return [...(this.comments.get(taskId) ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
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
    const list = this.comments.get(input.taskId) ?? [];
    list.push(comment);
    this.comments.set(input.taskId, list);
    return comment;
  }
}