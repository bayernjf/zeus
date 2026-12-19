import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { acceptBoardReviewRoute, rejectBoardReviewRoute } from '../src/http/board-v1.js';
import type { BoardRunDeps } from '../src/board/exec.js';
import type { Employee } from '../src/core/org/roster.js';
import { OrgServiceError, type OrgTask } from '../src/core/org/types.js';

function emp(overrides: Partial<Employee> & { id: string; staffId: string }): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    organizationId: 'org-1',
    name: overrides.staffId,
    nameNorm: overrides.staffId,
    type: 'human',
    status: 'active',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

const owner = emp({ id: 'e-owner', staffId: 'own1', authority: { org: 'owner' } });
const leadA = emp({ id: 'e-lead-a', staffId: 'lda1', authority: { team: 'lead' }, teamId: 'team-1' });
const leadB = emp({ id: 'e-lead-b', staffId: 'ldb1', authority: { team: 'lead' }, teamId: 'team-2' });
const member = emp({ id: 'e-member', staffId: 'mem1', teamId: 'team-1' });
const executor = emp({ id: 'emp-ui', staffId: 'tst001', type: 'agent', teamId: 'team-1', profile: { runtimeId: 'codex' } });
const roster = [owner, leadA, leadB, member, executor];

const reviewTask: OrgTask = {
  format: 'zeus-org-task',
  version: 1,
  id: 'org-t-1',
  organizationId: 'org-1',
  title: 'in review',
  payload: {},
  employeeId: 'emp-ui',
  status: 'review',
  transitions: [],
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
};

function deps(
  accepted: ReturnType<typeof vi.fn>,
  rejected: ReturnType<typeof vi.fn>,
  employees: readonly Employee[] = roster,
): BoardRunDeps {
  const org = {
    getTask: () => reviewTask,
    acceptTaskReview: accepted,
    rejectTaskReview: rejected,
  };
  const board = {
    get: (id: string) => ({ id, organizationId: 'org-1', execution: { orgTaskId: 'org-t-1' } }),
    findEmployee: async (ref: string) => employees.find(e => e.staffId === ref || e.id === ref),
    listEmployees: async () => employees,
    setStatus: () => undefined,
    setEvidence: () => undefined,
  };
  return { board, org } as unknown as BoardRunDeps;
}

function reply(): { code: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; result: { status: number }; log: { error: ReturnType<typeof vi.fn> } } {
  const code = vi.fn().mockReturnThis();
  const send = vi.fn();
  return { code, send, result: { status: 0 }, log: { error: vi.fn() } };
}

describe('board review authorization (P3-03)', () => {
  it('refuses a member reviewer with 403', async () => {
    const accepted = vi.fn();
    const rejected = vi.fn();
    const r = reply() as unknown as FastifyReply;
    await acceptBoardReviewRoute(
      deps(accepted, rejected),
      { params: { id: 'b-001' }, body: { reviewer: 'mem1' } } as unknown as FastifyRequest,
      r,
    );
    expect((r as unknown as { code: ReturnType<typeof vi.fn> }).code).toHaveBeenCalledWith(403);
    expect(accepted).not.toHaveBeenCalled();
  });

  it('lets an org owner accept', async () => {
    const accepted = vi.fn();
    const rejected = vi.fn();
    const r = reply() as unknown as FastifyReply;
    await acceptBoardReviewRoute(
      deps(accepted, rejected),
      { params: { id: 'b-001' }, body: { reviewer: 'own1' } } as unknown as FastifyRequest,
      r,
    );
    expect(accepted).toHaveBeenCalledWith('org-t-1');
  });

  it('lets a same-team lead accept, refuses a cross-team lead', async () => {
    const accepted = vi.fn();
    const rejected = vi.fn();
    const rOk = reply() as unknown as FastifyReply;
    await acceptBoardReviewRoute(
      deps(accepted, rejected),
      { params: { id: 'b-001' }, body: { reviewer: 'lda1' } } as unknown as FastifyRequest,
      rOk,
    );
    expect(accepted).toHaveBeenCalledWith('org-t-1');

    const accepted2 = vi.fn();
    const rDeny = reply() as unknown as FastifyReply;
    await rejectBoardReviewRoute(
      deps(accepted2, vi.fn()),
      { params: { id: 'b-001' }, body: { reviewer: 'ldb1', note: 'wrong team' } } as unknown as FastifyRequest,
      rDeny,
    );
    expect((rDeny as unknown as { code: ReturnType<typeof vi.fn> }).code).toHaveBeenCalledWith(403);
    expect(accepted2).not.toHaveBeenCalled();
  });

  it('derives the org owner when no reviewer is named', async () => {
    const accepted = vi.fn();
    await acceptBoardReviewRoute(
      deps(accepted, vi.fn()),
      { params: { id: 'b-001' }, body: {} } as unknown as FastifyRequest,
      reply() as unknown as FastifyReply,
    );
    expect(accepted).toHaveBeenCalledWith('org-t-1');
  });

  it('keeps the open path in an org with no owner/admin', async () => {
    const accepted = vi.fn();
    await acceptBoardReviewRoute(
      deps(accepted, vi.fn(), [member, executor]),
      { params: { id: 'b-001' }, body: {} } as unknown as FastifyRequest,
      reply() as unknown as FastifyReply,
    );
    expect(accepted).toHaveBeenCalledWith('org-t-1');
  });

  it('refuses an explicit reviewer that is not on the roster', async () => {
    const accepted = vi.fn();
    const r = reply() as unknown as FastifyReply;
    await acceptBoardReviewRoute(
      deps(accepted, vi.fn()),
      { params: { id: 'b-001' }, body: { reviewer: 'nobody' } } as unknown as FastifyRequest,
      r,
    );
    expect((r as unknown as { code: ReturnType<typeof vi.fn> }).code).toHaveBeenCalledWith(400);
    expect(accepted).not.toHaveBeenCalled();
  });


  it('surfaces a blocked workspace merge as 409 TASK_CONFLICT with the merge details', async () => {
    const accepted = vi.fn(() => {
      throw new OrgServiceError('TASK_CONFLICT', 'workspace merge blocked (dirty: base checkout has uncommitted tracked changes); task stays in review', {
        details: { workspaceMerge: { status: 'dirty', baseBranch: 'dev', detail: 'base checkout has uncommitted tracked changes' } },
      });
    });
    const r = reply() as unknown as FastifyReply & { code: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> };
    await acceptBoardReviewRoute(
      deps(accepted, vi.fn()),
      { params: { id: 'b-001' }, body: { reviewer: 'own1' } } as unknown as FastifyRequest,
      r,
    );
    expect(r.code).toHaveBeenCalledWith(409);
    expect(r.send).toHaveBeenCalledWith(expect.objectContaining({
      code: 'TASK_CONFLICT',
      message: expect.stringContaining('workspace merge blocked (dirty'),
      details: { workspaceMerge: expect.objectContaining({ status: 'dirty' }) },
    }));
  });

  it('refuses a card with no linked run as 409, not a TypeError 500 (A-12)', async () => {
    const accepted = vi.fn();
    const noExec = {
      board: {
        get: () => ({ id: 'b-001', organizationId: 'org-1' }), // no execution
        findEmployee: async () => undefined,
        listEmployees: async () => roster,
      },
      org: { getTask: vi.fn(), acceptTaskReview: accepted, rejectTaskReview: vi.fn() },
    } as unknown as BoardRunDeps;
    const r = reply() as unknown as FastifyReply;
    await acceptBoardReviewRoute(
      noExec,
      { params: { id: 'b-001' }, body: { reviewer: 'own1' } } as unknown as FastifyRequest,
      r,
    );
    expect((r as unknown as { code: ReturnType<typeof vi.fn> }).code).toHaveBeenCalledWith(409);
    expect(accepted).not.toHaveBeenCalled();
  });

  it('maps an untyped throw to a fixed 500 without echoing its message', async () => {
    const accepted = vi.fn(() => {
      throw new Error('sqlite: no such table: internal_secrets at /srv/db.sqlite');
    });
    const r = reply() as unknown as FastifyReply & { code: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; log: { error: ReturnType<typeof vi.fn> } };
    await acceptBoardReviewRoute(
      deps(accepted, vi.fn()),
      { params: { id: 'b-001' }, body: { reviewer: 'own1' } } as unknown as FastifyRequest,
      r,
    );
    expect(r.code).toHaveBeenCalledWith(500);
    expect(r.send).toHaveBeenCalledWith({ code: 'BOARD_INTERNAL', message: 'internal error' });
    expect(r.log.error).toHaveBeenCalled();
  });
})
