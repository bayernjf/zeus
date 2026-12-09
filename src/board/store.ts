/**
 * Board store port + the in-memory implementation used by tests and by the
 * demo (non-durable) process. The SQLite store lives in
 * `src/core/persistence/sqlite-board-store.ts`.
 */

import type { BoardTask } from './model.js';

export interface BoardStore {
  list(): BoardTask[];
  get(id: string): BoardTask | undefined;
  put(task: BoardTask): BoardTask;
  delete(id: string): boolean;
}

export class MemoryBoardStore implements BoardStore {
  private readonly tasks = new Map<string, BoardTask>();

  list(): BoardTask[] {
    return [...this.tasks.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): BoardTask | undefined {
    return this.tasks.get(id);
  }

  put(task: BoardTask): BoardTask {
    this.tasks.set(task.id, task);
    return task;
  }

  delete(id: string): boolean {
    return this.tasks.delete(id);
  }
}
