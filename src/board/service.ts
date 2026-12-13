/**
 * Board service: the rules of the delivery board. It owns card lifecycle and
 * participant resolution; execution lives in `exec.ts`, HTTP in
 * `src/http/board-v1.ts`.
 */

import type { OrgService } from '../core/org/org-service.js';
import type { Position } from '../core/org/types.js';
import {
  assertBoardTransition,
  isBoardStatus,
  type BoardExecution,
  type BoardStatus,
  type BoardTask,
  type ParticipantRef,
} from './model.js';
import {
  participantsFromPositions,
  parseAtRef,
  resolveParticipant,
  type ParticipantProfile,
} from './participants.js';
import type { BoardStore } from './store.js';

export class BoardError extends Error {
  constructor(
    message: string,
    readonly code: 'BOARD_NOT_FOUND' | 'BOARD_VALIDATION' | 'BOARD_CONFLICT',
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
  org?: OrgService | undefined;
  /**
   * Adapter ids the process can run. The board never offers them as assignees;
   * the list exists so a bare runtime id resolves to a targeted error instead
   * of "unknown agent".
   */
  agents?: (() => readonly string[]) | undefined;
  /**
   * Agent Profiles. A Profile is the assignable form of a runtime: the board
   * lists profiles as `agent` entries and runs them on their base agent.
   */
  profiles?: (() => Promise<readonly ParticipantProfile[]>) | undefined;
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
  private readonly org: OrgService | undefined;
  private readonly agents: (() => readonly string[]) | undefined;
  private readonly profiles: (() => Promise<readonly ParticipantProfile[]>) | undefined;
  private readonly now: () => string;

  constructor(options: BoardServiceOptions) {
    this.store = options.store;
    this.org = options.org;
    this.agents = options.agents;
    this.profiles = options.profiles;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  list(filter: { status?: BoardStatus } = {}): BoardTask[] {
    const tasks = this.store.list();
    return filter.status ? tasks.filter((task) => task.status === filter.status) : tasks;
  }

  get(id: string): BoardTask {
    const task = this.store.get(id);
    if (!task) throw new BoardError(`board task ${id} not found`, 'BOARD_NOT_FOUND');
    return task;
  }

  create(input: CreateBoardTaskInput): BoardTask {
    const title = requireString(input.title, 'title');
    if (input.status !== undefined && !isBoardStatus(input.status)) {
      throw new BoardError(`unknown board status: ${input.status}`, 'BOARD_VALIDATION');
    }
    const assignee = input.assignee;
    if (assignee) this.assertParticipant(assignee);
    const status = input.status ?? (assignee ? 'todo' : 'backlog');
    const existing = this.store.list();
    const dependsOn = input.dependsOn?.filter((id) => existing.some((task) => task.id === id));
    const at = this.now();
    const task: BoardTask = {
      format: 'zeus-board-task',
      version: 1,
      id: this.store.allocateTaskId(),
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

  async participants(): Promise<ParticipantRef[]> {
    const profiles = this.profiles ? await this.profiles() : [];
    return participantsFromPositions(this.positions(), profiles);
  }

  async resolveAssignable(raw: string): Promise<ParticipantRef> {
    let participant: ParticipantRef;
    try {
      participant = resolveParticipant(raw, await this.participants());
    } catch (error) {
      // A bare adapter is a runtime, not a role. Point at the fix instead of
      // reporting the id as unknown: "I installed the CLI, why can't I pick it".
      const { type, id } = parseAtRef(raw);
      if ((type === 'agent' || type === null) && id && this.agents?.().includes(id)) {
        throw new BoardError(
          `runtime "${id}" cannot be assigned directly; create a role based on it first`,
          'BOARD_VALIDATION',
        );
      }
      throw error;
    }
    // A bare id that matches no role falls back to a human. If that id is also
    // an installed runtime, the fallback would quietly recreate the runtime
    // assignment the roster just removed, so reject it explicitly.
    if (participant.type === 'human' && this.agents?.().includes(participant.id)) {
      throw new BoardError(
        `runtime "${participant.id}" cannot be assigned directly; create a role based on it first`,
        'BOARD_VALIDATION',
      );
    }
    this.assertParticipant(participant);
    return participant;
  }

  /** The position a card runs under, or undefined when it is human/unassigned. */
  positionForTask(task: BoardTask): Position | undefined {
    const assignee = task.assignee;
    if (!assignee) return undefined;
    if (assignee.type === 'role') return this.org?.getPosition(assignee.id);
    if (assignee.type === 'agent') {
      const matches = this.positions().filter((position) => position.agentId === assignee.id);
      if (matches.length > 1) {
        throw new BoardError(
          `profile "${assignee.id}" has ${matches.length} positions; assign @role:<positionId> to choose one`,
          'BOARD_VALIDATION',
        );
      }
      return matches[0];
    }
    return undefined;
  }

  private positions(): Position[] {
    return this.org?.listPositions() ?? [];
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
