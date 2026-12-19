/**
 * Board store port + the in-memory implementation used by tests and by the
 * demo (non-durable) process. The SQLite store lives in
 * `src/core/persistence/sqlite-board-store.ts`.
 */

import { formatBoardTaskId, type BoardTask } from './model.js';

export interface BoardStore {
  /** List cards; `organizationId` filters by org (undefined = all). */
  list(organizationId?: string): BoardTask[];
  get(id: string): BoardTask | undefined;
  /** Find the card created with an idempotency key in one org (undefined = legacy no-org scope). */
  findByClientRef(organizationId: string | undefined, clientRef: string): BoardTask | undefined;
  /** Reserve a never-reused card id, even after the previous card is deleted. */
  allocateTaskId(): string;
  put(task: BoardTask): BoardTask;
  delete(id: string): boolean;
}

export class MemoryBoardStore implements BoardStore {
  private readonly tasks = new Map<string, BoardTask>();
  private sequence = 0;

  list(organizationId?: string): BoardTask[] {
    return [...this.tasks.values()]
      .filter((task) => organizationId === undefined || task.organizationId === organizationId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): BoardTask | undefined {
    return this.tasks.get(id);
  }

  findByClientRef(organizationId: string | undefined, clientRef: string): BoardTask | undefined {
    for (const task of this.tasks.values()) {
      if (task.clientRef === clientRef && (task.organizationId ?? undefined) === (organizationId ?? undefined)) {
        return task;
      }
    }
    return undefined;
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
