import { describe, expect, it } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { MemoryBoardCommentStore } from '../board/comment-store.js';
import { BoardError, type BoardService } from '../board/service.js';
import type { Employee } from '../core/org/roster.js';
import {
  createBoardTaskCommentRoute,
  listBoardTaskCommentsRoute,
  type BoardCommentRouteDeps,
} from './board-v1.js';

class FakeReply {
  statusCode = 200;
  body: unknown = undefined;
  code(status: number): this {
    this.statusCode = status;
    return this;
  }
  send(body?: unknown): this {
    this.body = body;
    return this;
  }
}

function reply(): { r: FakeReply; f: FastifyReply } {
  const r = new FakeReply();
  return { r, f: r as unknown as FastifyReply };
}

function request(input: { params?: { id: string }; body?: unknown }): FastifyRequest {
  return {
    params: input.params ?? { id: 'b-1' },
    body: input.body,
    query: {},
  } as unknown as FastifyRequest;
}

const fakeBoard = {
  get: (id: string) => {
    if (id === 'b-1') return { id };
    throw new BoardError(`board task ${id} not found`, 'BOARD_NOT_FOUND');
  },
} as unknown as BoardService;

function makeDeps(overrides: Partial<BoardCommentRouteDeps> = {}): BoardCommentRouteDeps {
  const employees: Employee[] = [
    {
      format: 'zeus-employee',
      version: 1,
      organizationId: 'org-1',
      staffId: 'ZJ-doubao',
      id: 'emp-doubao',
      name: 'doubao',
      nameNorm: 'doubao',
      type: 'agent',
      status: 'active',
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    },
  ];
  return {
    comments: new MemoryBoardCommentStore(() => new Date('2026-12-16T09:00:00.000Z')),
    employees: () => employees,
    ...overrides,
  };
}

describe('board task comments routes (T0-M9e)', () => {
  it('lists an empty thread and 404s for an unknown card', async () => {
    const deps = makeDeps();
    const { r, f } = reply();
    await listBoardTaskCommentsRoute(fakeBoard, deps, request({ params: { id: 'b-1' } }), f);
    expect(r.statusCode).toBe(200);
    expect(r.body).toEqual({ comments: [] });

    const miss = reply();
    await listBoardTaskCommentsRoute(fakeBoard, deps, request({ params: { id: 'b-404' } }), miss.f);
    expect(miss.r.statusCode).toBe(404);
    expect((miss.r.body as { code: string }).code).toBe('BOARD_NOT_FOUND');
  });

  it('a human comment defaults authorName to 我; a reply round-trips on the card', async () => {
    const deps = makeDeps();
    const post = reply();
    await createBoardTaskCommentRoute(
      fakeBoard,
      deps,
      request({ params: { id: 'b-1' }, body: { content: '  第一版看下  ', authorKind: 'human', authorId: 'operator' } }),
      post.f,
    );
    expect(post.r.statusCode).toBe(201);
    const created = post.r.body as { id: string; authorKind: string; authorName: string; content: string };
    expect(created.authorKind).toBe('human');
    expect(created.authorName).toBe('我');
    expect(created.content).toBe('第一版看下');

    const list = reply();
    await listBoardTaskCommentsRoute(fakeBoard, deps, request({ params: { id: 'b-1' } }), list.f);
    expect((list.r.body as { comments: unknown[] }).comments).toHaveLength(1);
  });

  it('an agent comment fills the display name from the roster', async () => {
    const deps = makeDeps();
    const post = reply();
    await createBoardTaskCommentRoute(
      fakeBoard,
      deps,
      request({ params: { id: 'b-1' }, body: { content: '看完了，LGTM', authorKind: 'agent', authorId: 'emp-doubao' } }),
      post.f,
    );
    expect(post.r.statusCode).toBe(201);
    expect((post.r.body as { authorName: string }).authorName).toBe('doubao');
  });

  it('rejects empty and overlong content with 400', async () => {
    const deps = makeDeps();
    const empty = reply();
    await createBoardTaskCommentRoute(
      fakeBoard,
      deps,
      request({ params: { id: 'b-1' }, body: { content: '   ' } }),
      empty.f,
    );
    expect(empty.r.statusCode).toBe(400);
    expect((empty.r.body as { code: string }).code).toBe('BOARD_VALIDATION');

    const overlong = reply();
    await createBoardTaskCommentRoute(
      fakeBoard,
      deps,
      request({ params: { id: 'b-1' }, body: { content: 'x'.repeat(4001) } }),
      overlong.f,
    );
    expect(overlong.r.statusCode).toBe(400);
  });

  it('posting to an unknown card is 404 and writes nothing', async () => {
    const deps = makeDeps();
    const post = reply();
    await createBoardTaskCommentRoute(
      fakeBoard,
      deps,
      request({ params: { id: 'b-404' }, body: { content: 'hello' } }),
      post.f,
    );
    expect(post.r.statusCode).toBe(404);
    expect(deps.comments.list('b-404')).toEqual([]);
  });
});