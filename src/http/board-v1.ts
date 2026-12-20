/**
 * Board HTTP API (v1). Mounted under `/api/v1/board` only when the durable
 * assembly has an org service; the same operator bearer or a service
 * credential with `zeus:board:read|write` authorizes it.
 */

import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  BoardExecutionError,
  runBoardTask,
  syncBoardTask,
  type BoardRunDeps,
} from '../board/exec.js';
import {
  BOARD_SEARCH_MAX_LIMIT,
  isBoardStatus,
  type BoardStatus,
  type ParticipantRef,
} from '../board/model.js';
import { boardDiagnosticsForTask, type BoardDiagnosticsDeps } from '../board/insight.js';
import type { OrgTask } from '../core/org/types.js';
import { OrgServiceError } from '../core/org/types.js';
import { defaultReviewer, reviewPermission } from '../core/org/authority.js';
import { BoardError, type BoardService } from '../board/service.js';
import { statusForOrgError } from './org-v1.js';
import {
  BOARD_COMMENT_MAX_CHARS,
  type BoardCommentStore,
  type BoardTaskComment,
  type CommentAuthorKind,
} from '../board/comment-store.js';
import type { Employee } from '../core/org/roster.js';

function sendBoardError(reply: FastifyReply, thrown: unknown): unknown {
  if (thrown instanceof BoardError) {
    const status =
      thrown.code === 'BOARD_NOT_FOUND' ? 404
        : thrown.code === 'BOARD_CONFLICT' ? 409
          : thrown.code === 'BOARD_FORBIDDEN' ? 403
            : 400;
    return reply.code(status).send({ code: thrown.code, message: thrown.message });
  }
  if (thrown instanceof BoardExecutionError) {
    const status = thrown.code === 'BOARD_EXEC_UNCONFIGURED' ? 503 : thrown.code === 'BOARD_EXEC_CONFLICT' ? 409 : 400;
    return reply.code(status).send({ code: thrown.code, message: thrown.message });
  }
  // Review/reject go through the org layer, so a card that cannot be settled
  // surfaces as TASK_CONFLICT (archived, wrong state). Without this branch it
  // fell through to Fastify as a 500 and read like the service was down.
  if (thrown instanceof OrgServiceError) {
    return reply.code(statusForOrgError(thrown.code)).send({
      code: thrown.code,
      message: thrown.message,
      retryable: thrown.retryable,
      ...(thrown.details !== undefined ? { details: thrown.details } : {}),
    });
  }
  // An untyped throw is a server bug: surface a fixed 500 without echoing its
  // message (paths, operator text) and log it server-side.
  reply.log.error({ err: thrown }, 'unhandled board error');
  return reply.code(500).send({ code: 'BOARD_INTERNAL', message: 'internal error' });
}

function normalizeAssignee(
  board: BoardService,
  value: unknown,
  mode: 'assignee' | 'origin' = 'assignee',
  organizationId?: string,
): Promise<ParticipantRef | undefined | null> | ParticipantRef | undefined | null {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'string') return board.resolveAssignable(value, organizationId);
  if (typeof value === 'object') {
    const ref = value as Partial<ParticipantRef>;
    if (typeof ref.type !== 'string' || typeof ref.id !== 'string') {
      throw new BoardError('assignee must be an @ref string or {type,id,name}', 'BOARD_VALIDATION');
    }
    // Origin describes where a card came from, not who may run it: an external
    // producer need not exist in the roster. Assignees go through the role
    // check so a hand-written request cannot pick a bare adapter.
    if (mode === 'origin') {
      return { type: ref.type as ParticipantRef['type'], id: ref.id, name: ref.name ?? ref.id };
    }
    return board
      .resolveAssignable(`@${ref.type}:${ref.id}`, organizationId)
      .then((resolved) => (typeof ref.name === 'string' && ref.name ? { ...resolved, name: ref.name } : resolved));
  }
  throw new BoardError('assignee must be an @ref string or {type,id,name}', 'BOARD_VALIDATION');
}

export async function listBoardTasksRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as {
    status?: string;
    organizationId?: string;
    q?: string;
    assignee?: string;
    limit?: string;
  };
  const raw = query.status;
  if (raw !== undefined && !isBoardStatus(raw)) {
    return reply.code(400).send({ code: 'BOARD_VALIDATION', message: `unknown board status: ${raw}` });
  }
  const q = typeof query.q === 'string' ? query.q.trim() : undefined;
  if (q !== undefined && q.length > 200) {
    return reply.code(400).send({ code: 'BOARD_VALIDATION', message: 'q must be at most 200 characters' });
  }
  const assignee = typeof query.assignee === 'string' ? query.assignee.trim() : undefined;
  if (assignee !== undefined && assignee.length > 200) {
    return reply.code(400).send({ code: 'BOARD_VALIDATION', message: 'assignee must be at most 200 characters' });
  }
  let limit: number | undefined;
  if (query.limit !== undefined) {
    const parsed = Number(query.limit);
    if (!/^\d+$/.test(query.limit) || !Number.isInteger(parsed) || parsed < 1 || parsed > BOARD_SEARCH_MAX_LIMIT) {
      return reply.code(400).send({
        code: 'BOARD_VALIDATION',
        message: `limit must be an integer from 1 to ${BOARD_SEARCH_MAX_LIMIT}`,
      });
    }
    limit = parsed;
  }
  const filter: {
    status?: BoardStatus;
    q?: string;
    assignee?: string;
    limit?: number;
  } = {};
  if (raw) filter.status = raw;
  if (q) filter.q = q;
  if (assignee) filter.assignee = assignee;
  if (limit !== undefined) filter.limit = limit;
  const organizationId = query.organizationId?.trim() || undefined;
  return reply.send({ tasks: board.list(filter, organizationId) });
}

export async function createBoardTaskRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const organizationId =
      typeof body.organizationId === 'string' && body.organizationId.trim() ? body.organizationId.trim() : undefined;
    const assignee = await normalizeAssignee(board, body.assignee, 'assignee', organizationId);
    const origin = await normalizeAssignee(board, body.origin, 'origin');
    const { task: created, duplicate } = await board.createOrGet({
      title: typeof body.title === 'string' ? body.title : '',
      ...(typeof body.description === 'string' ? { description: body.description } : {}),
      ...(typeof body.acceptance === 'string' ? { acceptance: body.acceptance } : {}),
      ...(typeof body.repo === 'string' ? { repo: body.repo } : {}),
      ...(typeof body.status === 'string' && isBoardStatus(body.status) ? { status: body.status } : {}),
      ...(assignee ? { assignee } : {}),
      ...(origin ? { origin } : {}),
      ...(organizationId ? { organizationId } : {}),
      ...(Array.isArray(body.dependsOn)
        ? { dependsOn: body.dependsOn.filter((v): v is string => typeof v === 'string') }
        : {}),
      ...(body.clientRef !== undefined ? { clientRef: body.clientRef as string } : {}),
    });
    return reply.code(201).send({ ...created, ...(duplicate ? { duplicate: true } : {}) });
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function getBoardTaskRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
  deps?: BoardDiagnosticsDeps,
): Promise<unknown> {
  try {
    const task = board.get((request.params as { id: string }).id);
    return reply.send({ ...task, diagnostics: boardDiagnosticsForTask(task, deps) });
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

/**
 * Remove a settled card from the board. Debug/history cards accumulate and the
 * board has no archive lane, but deleting an active card would orphan a run,
 * so only terminal columns (blocked/done) are eligible.
 */
export async function deleteBoardTaskRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const task = board.get((request.params as { id: string }).id);
    if (task.status !== 'blocked' && task.status !== 'done') {
      throw new BoardError(
        `only blocked or done cards can be deleted (card is ${task.status})`,
        'BOARD_CONFLICT',
      );
    }
    board.delete(task.id);
    return reply.code(204).send();
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function patchBoardTaskRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = (request.params as { id: string }).id;
    const existing = board.get(id);
    const assignee = await normalizeAssignee(board, body.assignee, 'assignee', existing.organizationId);
    const updated = board.update(id, {
      ...(typeof body.title === 'string' ? { title: body.title } : {}),
      ...(body.description === null || typeof body.description === 'string'
        ? { description: body.description as string | null }
        : {}),
      ...(body.acceptance === null || typeof body.acceptance === 'string'
        ? { acceptance: body.acceptance as string | null }
        : {}),
      ...(body.repo === null || typeof body.repo === 'string'
        ? { repo: body.repo as string | null }
        : {}),
      ...(assignee !== undefined ? { assignee } : {}),
    });
    return reply.send(updated);
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function moveBoardTaskRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const body = (request.body ?? {}) as { status?: string };
    if (!body.status || !isBoardStatus(body.status)) {
      throw new BoardError(`unknown board status: ${String(body.status)}`, 'BOARD_VALIDATION');
    }
    return reply.send(board.move((request.params as { id: string }).id, body.status));
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function runBoardTaskRoute(
  deps: BoardRunDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const body = (request.body ?? {}) as { repo?: unknown; baseRef?: unknown; instruction?: unknown; review?: unknown };
    const id = (request.params as { id: string }).id;
    const repo = typeof body.repo === 'string' && body.repo.trim() ? body.repo : deps.board.get(id).repo;
    if (!repo?.trim()) {
      throw new BoardExecutionError(
        'repo is required: pass one, or set it on the card',
        'BOARD_EXEC_INVALID',
      );
    }
    const task = await runBoardTask(deps, id, {
      repo,
      ...(typeof body.baseRef === 'string' && body.baseRef ? { baseRef: body.baseRef } : {}),
      ...(typeof body.instruction === 'string' && body.instruction ? { instruction: body.instruction } : {}),
      ...(body.review === true ? { review: true } : {}),
    });
    return reply.code(202).send(task);
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function syncBoardTaskRoute(
  deps: BoardRunDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    return reply.send(syncBoardTask(deps, (request.params as { id: string }).id));
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

interface GateReportRef {
  name: string;
  path: string;
  bytes?: number;
}

/**
 * Gate reports retained for a card's run. They are copied out of the worktree
 * by the audit gate, so they stay downloadable after the archive landed.
 */
function gateReportsForCard(deps: BoardRunDeps, cardId: string): GateReportRef[] {
  const card = deps.board.get(cardId);
  if (!card.execution) return [];
  const orgTask: OrgTask = deps.org.getTask(card.execution.orgTaskId);
  const result = orgTask.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) return [];
  const gate = (result as { auditGate?: { reports?: unknown } }).auditGate;
  const reports = gate?.reports;
  if (!Array.isArray(reports)) return [];
  return reports.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const ref = item as { name?: unknown; path?: unknown; bytes?: unknown };
    if (typeof ref.name !== 'string' || typeof ref.path !== 'string') return [];
    if (basename(ref.name) !== ref.name) return [];
    return [{ name: ref.name, path: ref.path, ...(typeof ref.bytes === 'number' ? { bytes: ref.bytes } : {}) }];
  });
}

function contentTypeOf(name: string): string {
  if (name.endsWith('.json') || name.endsWith('.sarif')) return 'application/json; charset=utf-8';
  if (name.endsWith('.md')) return 'text/markdown; charset=utf-8';
  if (name.endsWith('.log')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

export function listBoardArtifactsRoute(
  deps: BoardRunDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  try {
    const id = (request.params as { id: string }).id;
    const artifacts = gateReportsForCard(deps, id).map(ref => ({
      name: ref.name,
      bytes: ref.bytes ?? null,
      url: `/api/v1/board/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(ref.name)}`,
    }));
    return reply.send({ artifacts });
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export function getBoardArtifactRoute(
  deps: BoardRunDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): unknown {
  try {
    const { id, name } = request.params as { id: string; name: string };
    if (basename(name) !== name || name.startsWith('.')) {
      return reply.code(400).send({ code: 'BOARD_VALIDATION', message: `invalid artifact name: ${name}` });
    }
    const ref = gateReportsForCard(deps, id).find(item => item.name === name);
    if (!ref) {
      return reply.code(404).send({ code: 'BOARD_ARTIFACT_NOT_FOUND', message: `no artifact ${name} for card ${id}` });
    }
    let body: Buffer;
    try {
      statSync(ref.path);
      body = readFileSync(ref.path);
    } catch {
      return reply.code(410).send({ code: 'BOARD_ARTIFACT_GONE', message: `artifact file is gone: ${name}` });
    }
    return reply
      .header('content-type', contentTypeOf(name))
      .header('content-disposition', `attachment; filename="${name}"`)
      .send(body);
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

function executionTaskId(deps: BoardRunDeps, cardId: string): string {
  const card = deps.board.get(cardId);
  if (!card.execution) {
    throw new BoardExecutionError('card has no linked run', 'BOARD_EXEC_CONFLICT');
  }
  return card.execution.orgTaskId;
}

/**
 * Review authorization (design-org-model-phase3 §4.1/§4.2). The reviewer is an
 * explicit staffId/id when the caller names one; otherwise it falls back to the
 * org's unique active owner/admin, so single-operator local use exercises the
 * permission instead of silently skipping it. An org with no active owner/admin
 * (or several) keeps the legacy open path — authority cannot be enforced before
 * the org has an owner. When a reviewer is resolved, owner/admin may review any
 * card in the org and a team lead only their own team's cards.
 */
async function authorizeReview(
  deps: BoardRunDeps,
  cardId: string,
  reviewerRef: string | undefined,
): Promise<void> {
  // Resolve the linked run first: a card with no execution task must surface as
  // a BOARD_EXEC_CONFLICT (409), not as a TypeError dereferencing undefined.
  const orgTask = deps.org.getTask(executionTaskId(deps, cardId));
  const card = deps.board.get(cardId);
  const organizationId = card.organizationId ?? orgTask.organizationId;
  const explicit = reviewerRef
    ? await deps.board.findEmployee(reviewerRef, organizationId)
    : undefined;
  if (reviewerRef && !explicit) {
    throw new BoardError(`reviewer ${reviewerRef} is not a roster employee`, 'BOARD_VALIDATION');
  }
  const reviewer = explicit
    ?? defaultReviewer(await deps.board.listEmployees(organizationId));
  if (!reviewer) return;
  const executor = orgTask.employeeId
    ? await deps.board.findEmployee(orgTask.employeeId, organizationId)
    : undefined;
  const verdict = reviewPermission(reviewer, { organizationId, executor });
  if (!verdict.allowed) {
    throw new BoardError(verdict.reason, 'BOARD_FORBIDDEN');
  }
}

/** Accept a reviewed run: task → done (worktree archived), card → done. */
export async function acceptBoardReviewRoute(
  deps: BoardRunDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as { reviewer?: unknown };
    await authorizeReview(
      deps,
      id,
      typeof body.reviewer === 'string' && body.reviewer.trim() ? body.reviewer.trim() : undefined,
    );
    deps.org.acceptTaskReview(executionTaskId(deps, id));
    return reply.send(syncBoardTask(deps, id));
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

/** Reject a reviewed run: task → pending for another attempt, card → todo. */
export async function rejectBoardReviewRoute(
  deps: BoardRunDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as { note?: unknown; reviewer?: unknown };
    await authorizeReview(
      deps,
      id,
      typeof body.reviewer === 'string' && body.reviewer.trim() ? body.reviewer.trim() : undefined,
    );
    deps.org.rejectTaskReview(executionTaskId(deps, id), typeof body.note === 'string' ? body.note : undefined);
    return reply.send(syncBoardTask(deps, id));
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function listBoardParticipantsRoute(
  board: BoardService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const organizationId = (request.query as { organizationId?: string }).organizationId?.trim() || undefined;
  return reply.send({ participants: await board.participants(organizationId) });
}

/** T0-M9e: deps for a card's comment thread (the card must exist on the board). */
export interface BoardCommentRouteDeps {
  comments: BoardCommentStore;
  /** Roster lookup: fills an agent author's display name when the caller omitted it. */
  employees?: () => Employee[];
}

function resolveCommentAuthor(
  deps: BoardCommentRouteDeps,
  body: Record<string, unknown>,
): { authorKind: CommentAuthorKind; authorId: string; authorName: string } {
  const authorKind: CommentAuthorKind = body.authorKind === 'agent' ? 'agent' : 'human';
  const rawId = typeof body.authorId === 'string' && body.authorId.trim() ? body.authorId.trim() : undefined;
  const authorId = rawId ?? (authorKind === 'agent' ? 'agent' : 'human');
  const rawName = typeof body.authorName === 'string' && body.authorName.trim() ? body.authorName.trim() : undefined;
  if (rawName) return { authorKind, authorId, authorName: rawName };
  if (authorKind === 'agent') {
    const match = (deps.employees?.() ?? []).find((e) => e.id === authorId || e.staffId === authorId || e.name === authorId);
    return { authorKind, authorId, authorName: match ? match.name : authorId };
  }
  return { authorKind, authorId, authorName: '我' };
}

export async function listBoardTaskCommentsRoute(
  board: BoardService,
  deps: BoardCommentRouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const taskId = (request.params as { id: string }).id;
    board.get(taskId);
    return reply.send({ comments: deps.comments.list(taskId) });
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}

export async function createBoardTaskCommentRoute(
  board: BoardService,
  deps: BoardCommentRouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const taskId = (request.params as { id: string }).id;
    board.get(taskId);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return reply.code(400).send({ code: 'BOARD_VALIDATION', message: 'content is required' });
    }
    if (content.length > BOARD_COMMENT_MAX_CHARS) {
      return reply.code(400).send({
        code: 'BOARD_VALIDATION',
        message: `content exceeds ${BOARD_COMMENT_MAX_CHARS} chars`,
      });
    }
    const author = resolveCommentAuthor(deps, body);
    const comment: BoardTaskComment = deps.comments.add({ taskId, ...author, content });
    return reply.code(201).send(comment);
  } catch (thrown) {
    return sendBoardError(reply, thrown);
  }
}
