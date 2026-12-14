/**
 * In-memory org v1 store (M2 slice). Same durability stance as the M1 decision
 * stores: process memory, snapshot/restore through export/import; durable
 * persistence is a later deployment slice (design §5.1).
 *
 * P3-07b: departments/positions were dropped (the org → team → employee model
 * replaced them); the store now carries only organizations, tasks and goals.
 */
import type {
  Organization,
  OrgTask,
  OrgGoal,
} from './types.js';

export interface OrgSnapshot {
  organizations: Organization[];
  tasks: OrgTask[];
  /** F5.1: absent in pre-F5.1 snapshots (import treats it as empty). */
  goals?: OrgGoal[];
}

/**
 * Org store port. MemoryOrgStore is the volatile implementation (test/demo);
 * the durable SQLite implementation (T-M6-01) satisfies the same contract.
 */
export interface OrgStore {
  putOrganization(org: Organization): void;
  getOrganization(id: string): Organization | undefined;
  listOrganizations(): Organization[];

  putTask(task: OrgTask): void;
  getTask(id: string): OrgTask | undefined;
  /** Delete a task row; false when it did not exist. */
  deleteTask(id: string): boolean;
  /** T-M7-01: idempotent task lookup, unique within an organization. */
  getTaskByIdempotencyKey(organizationId: string, idempotencyKey: string): OrgTask | undefined;
  listTasks(organizationId?: string): OrgTask[];

  // F5.1 goals: recurring intent records, no OKR hierarchy.
  putGoal(goal: OrgGoal): void;
  getGoal(id: string): OrgGoal | undefined;
  listGoals(organizationId?: string): OrgGoal[];
  /** Delete a goal by id; false when it did not exist. */
  deleteGoal(id: string): boolean;

  exportSnapshot(): OrgSnapshot;
  importSnapshot(snapshot: OrgSnapshot): void;
}

export class MemoryOrgStore implements OrgStore {
  private organizations = new Map<string, Organization>();
  private tasks = new Map<string, OrgTask>();
  private goals = new Map<string, OrgGoal>();

  // Organizations
  putOrganization(org: Organization): void {
    this.organizations.set(org.id, structuredClone(org));
  }
  getOrganization(id: string): Organization | undefined {
    const v = this.organizations.get(id);
    return v ? structuredClone(v) : undefined;
  }
  listOrganizations(): Organization[] {
    return [...this.organizations.values()].map(v => structuredClone(v));
  }

  // Tasks
  putTask(task: OrgTask): void {
    this.tasks.set(task.id, structuredClone(task));
  }
  getTask(id: string): OrgTask | undefined {
    const v = this.tasks.get(id);
    return v ? structuredClone(v) : undefined;
  }
  deleteTask(id: string): boolean {
    return this.tasks.delete(id);
  }
  listTasks(organizationId?: string): OrgTask[] {
    return [...this.tasks.values()]
      .filter(t => organizationId === undefined || t.organizationId === organizationId)
      .map(v => structuredClone(v));
  }
  getTaskByIdempotencyKey(organizationId: string, idempotencyKey: string): OrgTask | undefined {
    const found = [...this.tasks.values()].find(
      t => t.organizationId === organizationId && t.idempotencyKey === idempotencyKey,
    );
    return found ? structuredClone(found) : undefined;
  }

  // Goals
  putGoal(goal: OrgGoal): void {
    this.goals.set(goal.id, structuredClone(goal));
  }
  getGoal(id: string): OrgGoal | undefined {
    const v = this.goals.get(id);
    return v ? structuredClone(v) : undefined;
  }
  listGoals(organizationId?: string): OrgGoal[] {
    return [...this.goals.values()]
      .filter(g => organizationId === undefined || g.organizationId === organizationId)
      .map(v => structuredClone(v));
  }
  deleteGoal(id: string): boolean {
    return this.goals.delete(id);
  }

  exportSnapshot(): OrgSnapshot {
    return {
      organizations: this.listOrganizations(),
      tasks: this.listTasks(),
      goals: this.listGoals(),
    };
  }

  importSnapshot(snapshot: OrgSnapshot): void {
    for (const [coll, key] of [
      ['organizations', 'id'],
      ['tasks', 'id'],
    ] as const) {
      const arr = snapshot[coll];
      if (!Array.isArray(arr)) throw new Error(`org snapshot.${coll} must be an array`);
      for (const item of arr) {
        if (!item || typeof (item as unknown as Record<string, unknown>)[key] !== 'string') {
          throw new Error(`org snapshot.${coll} contains entries without ${key}`);
        }
      }
    }
    this.organizations = new Map(snapshot.organizations.map(o => [o.id, structuredClone(o)]));
    this.tasks = new Map(snapshot.tasks.map(t => [t.id, structuredClone(t)]));
    this.goals = new Map((snapshot.goals ?? []).map(g => [g.id, structuredClone(g)]));
  }
}
