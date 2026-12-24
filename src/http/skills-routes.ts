/**
 * Skill catalogue and mentorship HTTP route handlers (E2.1–E2.5): skill
 * register/get/list/install/uninstall/deprecate/harden/resolveTeam and the
 * mentorship grant/teach/assess/dismiss lifecycle. PreHandler auth stays at
 * the registration site in `server.ts`.
 *
 * Extracted from `server.ts` (2026-12-25, structural debt 6.2 second slice).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { HttpDeps } from './server.js';
import type { CompetencyCheck, MentorshipStatus } from '../skills/mentor.js';
import type { SkillStatus } from '../skills/types.js';
import { skillSpecInputFrom } from '../skills/spec-input.js';
import {
  error,
  isCheckList,
  isLessonList,
  isNonEmptyString,
  isPlainObject,
  mapCatalogueError,
  optionalVersion,
  parseUnitInterval,
} from './route-support.js';

const SKILL_STATUSES: SkillStatus[] = ['active', 'deprecated', 'uninstalled'];
const MENTORSHIP_STATUSES: MentorshipStatus[] = ['teaching', 'certified', 'failed', 'dismissed'];

export async function listSkills(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { domain?: unknown; tag?: unknown; status?: unknown };
  if (query.status !== undefined && !SKILL_STATUSES.includes(query.status as SkillStatus)) {
    return error(reply, 400, 'invalid_request', `query.status must be one of ${SKILL_STATUSES.join(', ')}`);
  }
  if (query.domain !== undefined && !isNonEmptyString(query.domain)) {
    return error(reply, 400, 'invalid_request', 'query.domain must be a string');
  }
  if (query.tag !== undefined && !isNonEmptyString(query.tag)) {
    return error(reply, 400, 'invalid_request', 'query.tag must be a string');
  }
  return {
    skills: deps.skillRegistry!.list({
      ...(isNonEmptyString(query.domain) ? { domain: query.domain } : {}),
      ...(isNonEmptyString(query.tag) ? { tag: query.tag } : {}),
      ...(query.status !== undefined ? { status: query.status as SkillStatus } : {}),
    }),
  };
}

export async function getSkill(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const version = optionalVersion(request.query);
  if (version === null) return error(reply, 400, 'invalid_request', 'query.version must be a string');
  const spec = deps.skillRegistry!.get(id, version);
  if (!spec) return error(reply, 404, 'not_found', `unknown skill: ${id}${version ? `@${version}` : ''}`);
  return spec;
}

export async function listSkillVersions(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const versions = deps.skillRegistry!.versions(id);
  if (versions.length === 0) return error(reply, 404, 'not_found', `unknown skill: ${id}`);
  return { versions };
}

export async function registerSkill(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!isNonEmptyString(body.id)) {
    return error(reply, 400, 'invalid_request', 'body.id is required');
  }
  // E2.7: `aliases` is inside the shared whitelist, so an arbitrary payload
  // key still cannot reach the persisted directory from either face.
  const input = skillSpecInputFrom(body);
  try {
    return reply.code(201).send(deps.skillRegistry!.register(input));
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function installSkill(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const version = optionalVersion(request.body);
  if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
  try {
    return deps.skillRegistry!.install(id, version);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function uninstallSkill(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const version = optionalVersion(request.body);
  if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
  try {
    return deps.skillRegistry!.uninstall(id, version);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function deprecateSkill(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const version = optionalVersion(request.body);
  if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
  try {
    return deps.skillRegistry!.deprecate(id, version);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function hardenSkill(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as { version?: unknown; permissions?: unknown; constraints?: unknown };
  const version = optionalVersion(body);
  if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
  if (body.permissions !== undefined && !(Array.isArray(body.permissions) && body.permissions.every(c => typeof c === 'string'))) {
    return error(reply, 400, 'invalid_request', 'body.permissions must be an array of permission claims');
  }
  if (body.constraints !== undefined && !isPlainObject(body.constraints)) {
    return error(reply, 400, 'invalid_request', 'body.constraints must be an object');
  }
  try {
    return deps.skillRegistry!.harden(id, {
      ...(body.permissions ? { permissions: body.permissions } : {}),
      ...(body.constraints ? { constraints: body.constraints } : {}),
    }, version);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function resolveSkillTeam(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as { skills?: unknown };
  if (!(Array.isArray(body.skills) && body.skills.length > 0 && body.skills.every(isNonEmptyString))) {
    return error(reply, 400, 'invalid_request', 'body.skills must be a non-empty array of skill ids');
  }
  return deps.skillRegistry!.resolveTeam(body.skills);
}

export async function listMentorships(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { status?: unknown; skillId?: unknown };
  if (query.status !== undefined && !MENTORSHIP_STATUSES.includes(query.status as MentorshipStatus)) {
    return error(reply, 400, 'invalid_request', `query.status must be one of ${MENTORSHIP_STATUSES.join(', ')}`);
  }
  if (query.skillId !== undefined && !isNonEmptyString(query.skillId)) {
    return error(reply, 400, 'invalid_request', 'query.skillId must be a string');
  }
  return {
    mentorships: deps.mentorshipLedger!.list({
      ...(query.status !== undefined ? { status: query.status as MentorshipStatus } : {}),
      ...(isNonEmptyString(query.skillId) ? { skillId: query.skillId } : {}),
    }),
  };
}

export async function grantMentorship(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const body = (request.body ?? {}) as {
    skillId?: unknown; mentorId?: unknown; learnerId?: unknown; version?: unknown; dataDomainId?: unknown;
  };
  if (!isNonEmptyString(body.skillId)) return error(reply, 400, 'invalid_request', 'body.skillId is required');
  if (!isNonEmptyString(body.mentorId)) return error(reply, 400, 'invalid_request', 'body.mentorId is required');
  if (!isNonEmptyString(body.learnerId)) return error(reply, 400, 'invalid_request', 'body.learnerId is required');
  const version = optionalVersion(body);
  if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
  if (body.dataDomainId !== undefined && !isNonEmptyString(body.dataDomainId)) {
    return error(reply, 400, 'invalid_request', 'body.dataDomainId must be a string');
  }
  try {
    const record = deps.mentorshipLedger!.seatGrant({
      skillId: body.skillId,
      mentorId: body.mentorId,
      learnerId: body.learnerId,
      ...(version ? { version } : {}),
      ...(isNonEmptyString(body.dataDomainId) ? { dataDomainId: body.dataDomainId } : {}),
    });
    return reply.code(201).send(record);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function teachMentorship(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as { lessons?: unknown };
  if (!isLessonList(body.lessons)) {
    return error(reply, 400, 'invalid_request', 'body.lessons must be a non-empty array of { topic, ref? }');
  }
  try {
    return deps.mentorshipLedger!.teach(id, body.lessons as Array<{ topic: string; ref?: string }>);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function assessMentorship(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as { checks?: unknown; threshold?: unknown };
  if (!isCheckList(body.checks)) {
    return error(reply, 400, 'invalid_request', 'body.checks must be a non-empty array of { criterion, passed, score }');
  }
  if (body.threshold !== undefined) {
    const threshold = parseUnitInterval(body.threshold);
    if (threshold === undefined || threshold === 0) {
      return error(reply, 400, 'invalid_request', 'body.threshold must be a number in (0,1]');
    }
  }
  try {
    return deps.mentorshipLedger!.assess(id, body.checks as CompetencyCheck[], {
      ...(body.threshold !== undefined ? { threshold: Number(body.threshold) } : {}),
    });
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}

export async function dismissMentorship(
  deps: HttpDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as { reason?: unknown };
  if (!isNonEmptyString(body.reason)) {
    return error(reply, 400, 'invalid_request', 'body.reason is required');
  }
  try {
    return deps.mentorshipLedger!.dismiss(id, body.reason);
  } catch (e) {
    return mapCatalogueError(reply, e);
  }
}
