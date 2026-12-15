/**
 * Board service: the rules of the delivery board. It owns card lifecycle and
 * participant resolution; execution lives in `exec.ts`, HTTP in
 * `src/http/board-v1.ts`.
 */

import type { Employee } from '../core/org/roster.js';
import {
  assertBoardTransition,
  isBoardStatus,
  type BoardExecution,
  type BoardStatus,
  type BoardTask,
  type ParticipantRef,
} from './model.js';
import {
  participantsFromEmployees,
  parseAtRef,
  resolveParticipant,
} from './participants.js';
import type { BoardStore } from './store.js';

export class BoardError extends Error {
  constructor(
    message: string,
    readonly code: 'BOARD_NOT_FOUND' | 'BOARD_VALIDATION' | 'BOARD_CONFLICT' | 'BOARD_FORBIDDEN',
  ) {
    super(message);
    this.name = 'BoardError';
  }
}

export interface CreateBoardTaskInput {
  title: string;
  description?: string | undefined;
  acceptance?: string | undefined;
  repo?: string | undefined;
  status?: BoardStatus | undefined;
  assignee?: ParticipantRef | undefined;
  origin?: ParticipantRef | undefined;
  dependsOn?: string[] | undefined;
  /** Phase-2: the org the card belongs to; legacy cards may omit it. */
  organizationId?: string | undefined;
}

export interface UpdateBoardTaskInput {
  title?: string | undefined;
  description?: string | null | undefined;
  acceptance?: string | null | undefined;
  repo?: string | null | undefined;
  assignee?: ParticipantRef | null | undefined;
}

export interface BoardServiceOptions {
  store: BoardStore;
  /**
   * Adapter ids the process can run. The board never offers them as assignees;
   * the list exists so a bare runtime id resolves to a targeted error instead
   * of "unknown agent".
   */
  agents?: (() => readonly string[]) | undefined;
  /**
   * Roster employees. The board lists them as `human`/`agent` participants and
   * runs cards on an agent employee's profile runtime; Position and bare
   * runtime never appear. `organizationId` scopes the list to one org.
   */
  employees?: ((organizationId?: string) => Promise<readonly Employee[]>) | undefined;
  /**
   * Org a card lands in when neither the request nor the assignee names one.
   * Without this a card with no org is invisible: the page always scopes to a
   * single organization, so the card exists in the API and nowhere in the UI.
   */
  defaultOrganizationId?: (() => string | undefined) | undefined;
  now?: (() => string) | undefined;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BoardError(`${field} must be a non-empty string`, 'BOARD_VALIDATION');
  }
  return value.trim();
}

export class BoardService {
  private readonly store: BoardStore;
  private readonly agents: (() => readonly string[]) | undefined;
  private readonly employees: ((organizationId?: string) => Promise<readonly Employee[]>) | undefined;
  private readonly defaultOrganizationId: (() => string | undefined) | undefined;
  private readonly now: () => string;

  constructor(options: BoardServiceOptions) {
    this.store = options.store;
    this.agents = options.agents;
    this.employees = options.employees;
    this.defaultOrganizationId = options.defaultOrganizationId;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  list(filter: { status?: BoardStatus } = {}, organizationId?: string): BoardTask[] {
    const tasks = this.store.list(organizationId);
    return filter.status ? tasks.filter((task) => task.status === filter.status) : tasks;
  }

  get(id: string): BoardTask {
    const task = this.store.get(id);
    if (!task) throw new BoardError(`board task ${id} not found`, 'BOARD_NOT_FOUND');
    return task;
  }

  async create(input: CreateBoardTaskInput): Promise<BoardTask> {
    const title = requireString(input.title, 'title');
    if (input.status !== undefined && !isBoardStatus(input.status)) {
      throw new BoardError(`unknown board status: ${input.status}`, 'BOARD_VALIDATION');
    }
    const assignee = input.assignee;
    const organizationId = await this.resolveOrganization(input.organizationId, assignee);
    if (assignee) {
      this.assertParticipant(assignee);
      await this.assertParticipantInOrg(assignee, organizationId);
    }
    if (input.origin) this.assertParticipant(input.origin);
    const status = input.status ?? (assignee ? 'todo' : 'backlog');
    const existing = this.store.list(organizationId);
    const dependsOn = input.dependsOn?.filter((id) => existing.some((task) => task.id === id));
    const at = this.now();
    const task: BoardTask = {
      format: 'zeus-board-task',
      version: 1,
      id: this.store.allocateTaskId(),
      ...(organizationId ? { organizationId } : {}),
      title,
      status,
      createdAt: at,
      updatedAt: at,
      ...(input.description ? { description: input.description } : {}),
      ...(input.acceptance ? { acceptance: input.acceptance } : {}),
      ...(input.repo?.trim() ? { repo: input.repo.trim() } : {}),
      ...(assignee ? { assignee } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
      ...(dependsOn && dependsOn.length ? { dependsOn } : {}),
    };
    return this.store.put(task);
  }

  /**
   * The org a new card belongs to.
   *
   * An unowned card is invisible: the board page always scopes to a single
   * organization, so a card with no org exists in the API and nowhere the
   * operator can see it. Resolve from the assignee first — that employee's org
   * is where the work actually lives — then from the process default.
   */
  private async resolveOrganization(
    raw: string | undefined,
    assignee: ParticipantRef | undefined,
  ): Promise<string | undefined> {
    if (raw !== undefined) {
      const trimmed = raw.trim();
      if (!trimmed) {
        throw new BoardError('organizationId must be a non-empty string', 'BOARD_VALIDATION');
      }
      return trimmed;
    }
    if (assignee && this.employees) {
      const employees = await this.employees();
      const match = employees.find(
        (employee) => employee.id === assignee.id || employee.staffId === assignee.id,
      );
      if (match) return match.organizationId;
    }
    return this.defaultOrganizationId?.();
  }

  update(id: string, patch: UpdateBoardTaskInput): BoardTask {
    const task = this.get(id);
    const next: BoardTask = { ...task, updatedAt: this.now() };
    if (patch.title !== undefined) next.title = requireString(patch.title, 'title');
    if (patch.description !== undefined) {
      if (patch.description === null) delete next.description;
      else next.description = patch.description;
    }
    if (patch.acceptance !== undefined) {
      if (patch.acceptance === null) delete next.acceptance;
      else next.acceptance = patch.acceptance;
    }
    if (patch.repo !== undefined) {
      const repo = patch.repo === null ? '' : patch.repo.trim();
      if (repo) next.repo = repo;
      else delete next.repo;
    }
    if (patch.assignee !== undefined) {
      if (patch.assignee === null) delete next.assignee;
      else {
        this.assertParticipant(patch.assignee);
        next.assignee = patch.assignee;
      }
    }
    return this.store.put(next);
  }

  /** Operator-initiated move across the six columns; transitions are strict. */
  move(id: string, to: BoardStatus): BoardTask {
    if (!isBoardStatus(to)) {
      throw new BoardError(`unknown board status: ${to}`, 'BOARD_VALIDATION');
    }
    const task = this.get(id);
    if (task.status === to) return task;
    try {
      assertBoardTransition(task.status, to);
    } catch (error) {
      throw new BoardError((error as Error).message, 'BOARD_CONFLICT');
    }
    return this.store.put({ ...task, status: to, updatedAt: this.now() });
  }

  /** Projection from a run: sync is allowed to jump columns (e.g. todo → done). */
  setStatus(id: string, to: BoardStatus): BoardTask {
    if (!isBoardStatus(to)) {
      throw new BoardError(`unknown board status: ${to}`, 'BOARD_VALIDATION');
    }
    const task = this.get(id);
    if (task.status === to) return task;
    return this.store.put({ ...task, status: to, updatedAt: this.now() });
  }

  setEvidence(id: string, evidence: string | null): BoardTask {
    const task = this.get(id);
    // The board polls sync every few seconds while a run is live. Writing the
    // same summary again would bump updatedAt on every tick and make an idle
    // card look edited.
    if (task.evidence === evidence) return task;
    return this.store.put({ ...task, evidence, updatedAt: this.now() });
  }

  linkExecution(id: string, execution: BoardExecution): BoardTask {
    const task = this.get(id);
    const next: BoardTask = { ...task, execution, updatedAt: this.now() };
    if (task.status === 'backlog') next.status = 'todo';
    return this.store.put(next);
  }

  delete(id: string): void {
    if (!this.store.delete(id)) {
      throw new BoardError(`board task ${id} not found`, 'BOARD_NOT_FOUND');
    }
  }

  async participants(organizationId?: string): Promise<ParticipantRef[]> {
    const employees = this.employees ? await this.employees(organizationId) : [];
    return participantsFromEmployees(employees);
  }

  async resolveAssignable(raw: string, organizationId?: string): Promise<ParticipantRef> {
    const scoped = await this.participants(organizationId);
    let participant: ParticipantRef;
    try {
      participant = resolveParticipant(raw, scoped);
    } catch (error) {
      // A bare adapter is a runtime, not an employee. Point at the fix instead of
      // reporting the id as unknown: "I installed the CLI, why can't I pick it".
      const { type, id } = parseAtRef(raw);
      if ((type === 'agent' || type === null) && id && this.agents?.().includes(id)) {
        throw new BoardError(
          `runtime "${id}" cannot be assigned directly; create an agent employee with that runtime first`,
          'BOARD_VALIDATION',
        );
      }
      // An employee that exists but was filtered out by the org scope belongs
      // to another organization; say so instead of "unknown".
      if (organizationId) {
        let elsewhere: ParticipantRef | undefined;
        try {
          elsewhere = resolveParticipant(raw, await this.participants());
        } catch {
          elsewhere = undefined;
        }
        if (elsewhere) {
          throw new BoardError(
            `employee ${elsewhere.id} belongs to another organization; cards may only name employees in ${organizationId}`,
            'BOARD_VALIDATION',
          );
        }
      }
      if (error instanceof BoardError) throw error;
      throw new BoardError(error instanceof Error ? error.message : String(error), 'BOARD_VALIDATION');
    }
    // A bare id that matches no employee falls back to a human. If that is also
    // an installed runtime, the fallback would quietly recreate the runtime
    // assignment the roster just removed, so reject it explicitly.
    if (participant.type === 'human' && this.agents?.().includes(participant.id)) {
      throw new BoardError(
        `runtime "${participant.id}" cannot be assigned directly; create an agent employee with that runtime first`,
        'BOARD_VALIDATION',
      );
    }
    if (organizationId && !scoped.some((p) => p.type === participant.type && p.id === participant.id)) {
      const global = await this.participants();
      if (global.some((p) => p.type === participant.type && p.id === participant.id)) {
        throw new BoardError(
          `employee ${participant.id} belongs to another organization; cards may only name employees in ${organizationId}`,
          'BOARD_VALIDATION',
        );
      }
      throw new BoardError(`unknown ${participant.type}: ${participant.id}`, 'BOARD_VALIDATION');
    }
    this.assertParticipant(participant);
    return participant;
  }

  /**
   * The roster employee a card runs under. Phase 2: only an employee may own a
   * card — an agent employee executes it, a human employee reviews it. Legacy
   * `role`/`team` cards resolve to undefined so `exec.ts` can report them as
   * "reassign to an employee" instead of silently falling back to a runtime.
   *
   * Lookup accepts the internal employee id as well as the staffId; the API
   * writes staffIds, while cards created before the roster existed may carry
   * an internal id. When the card belongs to an organization, resolution is
   * scoped to it so a card cannot run under another org's employee.
   */
  async employeeForTask(task: BoardTask): Promise<Employee | undefined> {
    const assignee = task.assignee;
    if (!assignee) return undefined;
    if (assignee.type !== 'agent' && assignee.type !== 'human') return undefined;
    return this.findEmployee(assignee.id, task.organizationId);
  }

  /** Full roster employees for an org, backing reportTo escalation walks. */
  async listEmployees(organizationId?: string): Promise<readonly Employee[]> {
    return this.employees ? await this.employees(organizationId) : [];
  }

  /** Resolve one employee by staffId, then by internal id, optionally in one org. */
  async findEmployee(ref: string, organizationId?: string): Promise<Employee | undefined> {
    const employees = this.employees ? await this.employees(organizationId) : [];
    return employees.find((employee) => employee.staffId === ref)
      ?? employees.find((employee) => employee.id === ref);
  }

  /**
   * Service-level guard for cards created by direct callers, not only HTTP:
   * an org-scoped card may only name a human/agent employee in that org.
   * Legacy `role`/`team` refs stay readable and are not checked here.
   */
  private async assertParticipantInOrg(
    participant: ParticipantRef,
    organizationId?: string,
  ): Promise<void> {
    if (!organizationId) return;
    if (participant.type !== 'agent' && participant.type !== 'human') return;
    const scoped = await this.participants(organizationId);
    if (scoped.some((p) => p.type === participant.type && p.id === participant.id)) return;
    // Cards created before the roster used the internal employee id; accept it
    // as long as the employee itself lives in this org and has the right type.
    const employee = await this.findEmployee(participant.id, organizationId);
    if (employee) {
      if (employee.type === participant.type) return;
      throw new BoardError(
        `employee ${employee.staffId} is ${employee.type}, not ${participant.type}`,
        'BOARD_VALIDATION',
      );
    }
    if (this.agents?.().includes(participant.id)) {
      throw new BoardError(
        `runtime "${participant.id}" cannot be assigned directly; create an agent employee with that runtime first`,
        'BOARD_VALIDATION',
      );
    }
    const elsewhere = await this.findEmployee(participant.id);
    const global = await this.participants();
    if (elsewhere || global.some((p) => p.type === participant.type && p.id === participant.id)) {
      throw new BoardError(
        `employee ${participant.id} belongs to another organization; cards may only name employees in ${organizationId}`,
        'BOARD_VALIDATION',
      );
    }
    throw new BoardError(`unknown ${participant.type}: ${participant.id}`, 'BOARD_VALIDATION');
  }

  private assertParticipant(participant: ParticipantRef): void {
    if (!['human', 'agent', 'role', 'team'].includes(participant.type)) {
      throw new BoardError(`unknown participant type: ${participant.type}`, 'BOARD_VALIDATION');
    }
    if (!participant.id.trim()) {
      throw new BoardError('participant id must be non-empty', 'BOARD_VALIDATION');
    }
  }
}
