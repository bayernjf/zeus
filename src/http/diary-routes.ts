/**
 * Diary HTTP route handlers (E8.3): read/export built from current memory
 * state, and generate+persist through DataDomain.write. PreHandler auth stays
 * at the registration site in `server.ts`.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 second slice).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import type { OperatorWriteGrant } from '../dataDomain/types.js';
import { buildDiariesFromState } from '../diary/from-memory.js';
import { exportDiary, persistDiary } from '../diary/persist.js';
import {
  error,
  isValidDate,
  mapDiaryError,
  parseDiarySelection,
} from './route-support.js';


export async function readDiary(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const parsed = parseDiarySelection(request.query as Record<string, unknown>);
  if ('reject' in parsed) return error(reply, 400, 'invalid_request', parsed.reject);
  try {
    const entries = buildDiariesFromState(deps.memoryStore!.exportState(), parsed.options);
    if (parsed.options.date !== undefined && entries.length === 0) {
      return error(reply, 404, 'not_found', `no diary for ${parsed.options.date}`);
    }
    return { entries };
  } catch (e) {
    return mapDiaryError(reply, e);
  }
}

export async function exportDiaryEntries(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const parsed = parseDiarySelection(request.query as Record<string, unknown>);
  if ('reject' in parsed) return error(reply, 400, 'invalid_request', parsed.reject);
  try {
    const entries = buildDiariesFromState(deps.memoryStore!.exportState(), parsed.options);
    if (parsed.options.date !== undefined && entries.length === 0) {
      return error(reply, 404, 'not_found', `no diary for ${parsed.options.date}`);
    }
    return reply.type('application/json').send(exportDiary(entries));
  } catch (e) {
    return mapDiaryError(reply, e);
  }
}

export async function generateDiary(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as {
    dataDomainId?: unknown; date?: unknown; timeZone?: unknown; dir?: unknown; grant?: unknown;
  };
  if (body.dataDomainId !== undefined && typeof body.dataDomainId !== 'string') {
    return error(reply, 400, 'invalid_request', 'body.dataDomainId must be a string');
  }
  if (body.date !== undefined && !isValidDate(body.date)) {
    return error(reply, 400, 'invalid_request', 'body.date must be YYYY-MM-DD');
  }
  if (body.timeZone !== undefined && typeof body.timeZone !== 'string') {
    return error(reply, 400, 'invalid_request', 'body.timeZone must be a string');
  }
  if (body.dir !== undefined && typeof body.dir !== 'string') {
    return error(reply, 400, 'invalid_request', 'body.dir must be a string');
  }
  if (!deps.dataDomainStore || typeof deps.dataDomainStore.write !== 'function') {
    return error(reply, 409, 'conflict', 'no writable dataDomain connected; cannot persist diary');
  }
  if (body.grant !== undefined && (typeof body.grant !== 'object' || body.grant === null)) {
    return error(reply, 400, 'invalid_request', 'body.grant must be a operator write grant object');
  }
  const grant = body.grant as OperatorWriteGrant | undefined;
  try {
    const entries = buildDiariesFromState(deps.memoryStore!.exportState(), {
      ...(typeof body.dataDomainId === 'string' ? { dataDomainId: body.dataDomainId } : {}),
      ...(isValidDate(body.date) ? { date: body.date } : {}),
      ...(typeof body.timeZone === 'string' ? { timeZone: body.timeZone } : {}),
    });
    if (entries.length === 0) {
      return error(reply, 400, 'invalid_request', 'no memory events to build a diary from');
    }
    const generated: Array<{ dataDomainId: string; date: string; itemId: string }> = [];
    for (const entry of entries) {
      const { itemId } = await persistDiary(deps.dataDomainStore, entry, {
        ...(typeof body.dir === 'string' ? { dir: body.dir } : {}),
        // An enterprise dataDomain only accepts a diary write carrying a operator
        // grant (POST /api/dataDomain/write-grants); the store is what refuses or
        // accepts it, so nothing here second-guesses the credential.
        ...(grant !== undefined ? { grant } : {}),
      });
      generated.push({ dataDomainId: entry.dataDomainId, date: entry.date, itemId });
    }
    return reply.code(201).send({ generated });
  } catch (e) {
    return mapDiaryError(reply, e);
  }
}
