/**
 * Board store port + the in-memory implementation used by tests and by the
 * demo (non-durable) process. The SQLite store lives in
 * `src/core/persistence/sqlite-board-store.ts`.
 */

import { formatBoardTaskId, type BoardTask } from './model.js';

export interface BoardStore {
  list(): BoardTask[];
  get(id: string): BoardTask | undefined;
  /** Reserve a never-reused card id, even after the previous card is deleted. */
  allocateTaskId(): string;
  put(task: BoardTask): BoardTask;
  delete(id: string): boolean;
}

export class MemoryBoardStore implements BoardStore {
  private readonly tasks = new Map<string, BoardTask>();
  private sequence = 0;

  list(): BoardTask[] {
    return [...this.tasks.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): BoardTask | undefined {
    return this.tasks.get(id);
  }

  allocateTaskId(): string {
    this.sequence += 1;
    return formatBoardTaskId(this.sequence);
  }

  put(task: BoardTask): BoardTask {
    this.tasks.set(task.id, task);
    const match = /^b-(\d+)$/.exec(task.id);
    if (match) this.sequence = Math.max(this.sequence, Number(match[1]));
    return task;
  }

  delete(id: string): boolean {
    return this.tasks.delete(id);
  }
}
