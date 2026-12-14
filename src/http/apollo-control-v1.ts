/**
 * Apollo control-plane CRUD API: Roles / Teams / Profiles.
 *
 * These are the HTTP consumers for the stores migrated from apollo's
 * `storage-core`. The stores remain the source of truth; routes only map
 * input/output and enforce the same binding rules apollo's `server-core` used.
 *
 * Routes:
 *   GET/POST      /api/v1/apollo/roles
 *   GET/PUT/DELETE /api/v1/apollo/roles/:id
 *   GET           /api/v1/apollo/roles/:id/resolve
 *   POST          /api/v1/apollo/roles/:id/test
 *   GET/POST      /api/v1/apollo/teams
 *   GET/PUT/DELETE /api/v1/apollo/teams/:id
 *   GET           /api/v1/apollo/teams/:id/tasks
 *   GET/POST      /api/v1/apollo/profiles
 *   GET/PUT/DELETE /api/v1/apollo/profiles/:id
 *   GET           /api/v1/apollo/role-templates
 *   POST          /api/v1/apollo/role-templates/:templateId
 *
 * Not ported here: `run_handoffs` (needs the team/step execution model).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import {
  getRoleTemplate,
  isAgentExecutable,
  resolveRoleRuntime,
  roleTemplates,
  type CreateProfileInput,
  type CreateRoleInput,
  type CreateTeamInput,
  type ProfileStore,
  type RoleStore,
  type TaskLifecycleService,
  type TeamStore,
  type UpdateProfileInput,
  type UpdateRoleInput,
  type UpdateTeamInput,
} from '../core/index.js';
import { buildAgentExecutionPlan, listAgentRuntimes } from '../execution/apollo/agent-runtime/index.js';
import type { AgentAdapterStatus, ResolvedToolPolicy } from '../execution/apollo/agent-runtime/index.js';
import { allowedReposFromEnv, listWorkspaceRepos } from '../execution/apollo/repo-catalog.js';
import { sendOrgError } from './org-v1.js';

export type ApolloControlPlaneStores = {
  roles: RoleStore;
  teams: TeamStore;
  profiles: ProfileStore;
};

function sendControlError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof ZodError) {
    return reply.code(400).send({
      code: 'APOLLO_INVALID',
      message: 'invalid input',
      details: thrown.issues,
    });
  }
  const orgLike = thrown as { code?: unknown };
  if (typeof orgLike?.code === 'string' && (orgLike.code.endsWith('_NOT_FOUND') || orgLike.code.endsWith('_CONFLICT'))) {
    return sendOrgError(reply, thrown);
  }
  return reply.code(400).send({
    code: 'APOLLO_CONTROL_ERROR',
    message: thrown instanceof Error ? thrown.message : String(thrown),
  });
}

type RoleBinding = {
  baseAgentId?: string | undefined;
  profileId?: string | undefined;
  error?: string | undefined;
};

async function validateRoleBinding(
  stores: ApolloControlPlaneStores,
  input: CreateRoleInput | UpdateRoleInput,
  existing?: { baseAgentId?: string | undefined; profileId?: string | undefined },
): Promise<RoleBinding> {
  const profileId = input.profileId ?? existing?.profileId;
  // Switching to a Profile lets that Profile's base agent win; keeping the old
  // base agent would turn every Profile change into a false mismatch.
  const baseAgentId = input.baseAgentId ?? (input.profileId ? undefined : existing?.baseAgentId);
  const profile = profileId ? await stores.profiles.getProfile(profileId) : null;

  if (profileId && !profile) return { profileId, baseAgentId, error: `Profile "${profileId}" was not found.` };
  if (profile && baseAgentId && baseAgentId !== profile.baseAgentId) {
    return {
      profileId,
      baseAgentId,
      error: `Role baseAgentId "${baseAgentId}" conflicts with Profile "${profile.id}" (${profile.baseAgentId}).`,
    };
  }
  const effectiveBaseAgentId = profile?.baseAgentId ?? baseAgentId;
  if (!effectiveBaseAgentId) return { profileId, baseAgentId, error: 'A Role must name a baseAgentId or reference a profileId.' };
  if (!isAgentExecutable(effectiveBaseAgentId)) {
    return {
      profileId,
      baseAgentId: effectiveBaseAgentId,
      error: `Base agent "${effectiveBaseAgentId}" is not verified. Roles can only bind verified agents in this version.`,
    };
  }
  return { profileId, baseAgentId: effectiveBaseAgentId };
}

// ── Roles ─────────────────────────────────────────────────────────────────

export async function listApolloRolesRoute(
  stores: ApolloControlPlaneStores,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  return reply.send({ roles: await stores.roles.listRoles() });
}

export async function getApolloRoleRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const role = await stores.roles.getRole(id);
  return role ? reply.send({ role }) : reply.code(404).send({ code: 'ROLE_NOT_FOUND', message: `role not found: ${id}` });
}

export async function createApolloRoleRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const input = (request.body ?? {}) as CreateRoleInput;
    const binding = await validateRoleBinding(stores, input);
    if (binding.error) return reply.code(400).send({ code: 'APOLLO_ROLE_BINDING', message: binding.error });
    const role = await stores.roles.createRole({
      ...input,
      ...(binding.baseAgentId ? { baseAgentId: binding.baseAgentId } : {}),
    });
    return reply.code(201).send({ role });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

export async function updateApolloRoleRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const existing = await stores.roles.getRole(id);
  if (!existing) return reply.code(404).send({ code: 'ROLE_NOT_FOUND', message: `role not found: ${id}` });
  try {
    const input = (request.body ?? {}) as UpdateRoleInput;
    const binding = await validateRoleBinding(stores, input, existing);
    if (binding.error) return reply.code(400).send({ code: 'APOLLO_ROLE_BINDING', message: binding.error });
    const role = await stores.roles.updateRole(id, {
      ...input,
      ...(binding.baseAgentId ? { baseAgentId: binding.baseAgentId } : {}),
    });
    return role ? reply.send({ role }) : reply.code(404).send({ code: 'ROLE_NOT_FOUND', message: `role not found: ${id}` });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

export async function deleteApolloRoleRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const deleted = await stores.roles.deleteRole(id);
  return deleted ? reply.send({ deleted: true }) : reply.code(404).send({ code: 'ROLE_NOT_FOUND', message: `role not found: ${id}` });
}

export async function resolveApolloRoleRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const role = await stores.roles.getRole(id);
  if (!role) return reply.code(404).send({ code: 'ROLE_NOT_FOUND', message: `role not found: ${id}` });
  const resolution = await resolveRoleRuntime(role, {
    getProfile: profileId => stores.profiles.getProfile(profileId),
  });
  return reply.send({ resolution });
}

/**
 * The execution plan a Role would use, built without a Task and without
 * spawning a process. This is apollo's `/roles/:id/test` contract: it answers
 * "would this Role run, on what runtime, with which prompt and tool policy"
 * so a misconfiguration surfaces before a real task is created.
 */
export type ApolloRoleTestPlan = {
  roleId: string;
  name: string;
  enabled: boolean;
  executable: boolean;
  baseAgentId: string | null;
  adapterStatus: AgentAdapterStatus;
  profileId: string | null;
  reason: string | null;
  objective: string;
  command: string[] | null;
  toolPolicy: ResolvedToolPolicy | null;
  warnings: string[];
};

export async function testApolloRoleRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const role = await stores.roles.getRole(id);
  if (!role) return reply.code(404).send({ code: 'ROLE_NOT_FOUND', message: `role not found: ${id}` });

  const body = (request.body ?? {}) as { objective?: unknown };
  if (body.objective !== undefined && typeof body.objective !== 'string') {
    return reply.code(400).send({ code: 'APOLLO_INVALID', message: 'objective must be a string' });
  }
  const objective = body.objective?.trim() || `Test the role ${role.name} without changing anything.`;
  const resolution = await resolveRoleRuntime(role, {
    getProfile: profileId => stores.profiles.getProfile(profileId),
  });
  const warnings: string[] = [];
  if (!role.enabled) warnings.push('The Role is disabled, so no task can use it.');
  if (!resolution.executable) warnings.push(`The Role is not executable: ${resolution.reason ?? 'unknown reason'}.`);

  let command: string[] | null = null;
  let toolPolicy: ResolvedToolPolicy | null = null;
  try {
    const plan = buildAgentExecutionPlan(
      {
        id: `role-test:${role.id}`,
        title: `Role test: ${role.name}`,
        objective,
        acceptanceCriteria:
          role.acceptanceCriteria.length > 0 ? role.acceptanceCriteria : ['Report what you would do.'],
      },
      '<role-test-workspace>',
      resolution.baseAgentId ?? role.baseAgentId ?? '',
      {
        execute: false,
        ...(resolution.profile ? { profile: resolution.profile } : {}),
        role,
        roleId: role.id,
      },
    );
    command = plan.command;
    toolPolicy = plan.toolPolicy ?? null;
  } catch (error) {
    warnings.push(`The plan could not be built: ${error instanceof Error ? error.message : String(error)}.`);
  }

  const plan: ApolloRoleTestPlan = {
    roleId: role.id,
    name: role.name,
    enabled: role.enabled,
    executable: resolution.executable,
    baseAgentId: resolution.baseAgentId ?? null,
    adapterStatus: resolution.adapterStatus,
    profileId: resolution.profile?.id ?? null,
    reason: resolution.reason ?? null,
    objective,
    command,
    toolPolicy,
    warnings,
  };
  return reply.send({ plan });
}

// ── Teams ─────────────────────────────────────────────────────────────────

export async function listApolloTeamsRoute(
  stores: ApolloControlPlaneStores,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  return reply.send({ teams: await stores.teams.listTeams() });
}

export async function getApolloTeamRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const team = await stores.teams.getTeam(id);
  return team ? reply.send({ team }) : reply.code(404).send({ code: 'TEAM_NOT_FOUND', message: `team not found: ${id}` });
}

export async function createApolloTeamRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const team = await stores.teams.createTeam((request.body ?? {}) as CreateTeamInput);
    return reply.code(201).send({ team });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

export async function updateApolloTeamRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!(await stores.teams.getTeam(id))) {
    return reply.code(404).send({ code: 'TEAM_NOT_FOUND', message: `team not found: ${id}` });
  }
  try {
    const team = await stores.teams.updateTeam(id, (request.body ?? {}) as UpdateTeamInput);
    return team ? reply.send({ team }) : reply.code(404).send({ code: 'TEAM_NOT_FOUND', message: `team not found: ${id}` });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

export async function deleteApolloTeamRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const deleted = await stores.teams.deleteTeam(id);
  return deleted ? reply.send({ deleted: true }) : reply.code(404).send({ code: 'TEAM_NOT_FOUND', message: `team not found: ${id}` });
}

export async function listApolloTeamTasksRoute(
  stores: ApolloControlPlaneStores,
  tasks: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!(await stores.teams.getTeam(id))) {
    return reply.code(404).send({ code: 'TEAM_NOT_FOUND', message: `team not found: ${id}` });
  }
  return reply.send({ tasks: tasks.listTasks().filter(task => task.teamId === id) });
}

// ── Runtimes ──────────────────────────────────────────────────────────────

/**
 * The local Agent Harness catalogue: every built-in runtime preset plus any
 * custom agents, each with its own PATH-detection result. A management UI
 * renders the installed ones (detected + version) as the bases a Profile can
 * be built on, and badges the rest "not installed". Detection probes real
 * executables, so this is the machine's answer, not a static list.
 */
export async function listApolloRuntimesRoute(
  _stores: ApolloControlPlaneStores,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  return reply.send({ runtimes: await listAgentRuntimes() });
}

// ── Repos ─────────────────────────────────────────────────────────────────

/**
 * `GET /api/v1/apollo/repos` — the read face of `ZEUS_WORKSPACE_ALLOWED_REPOS`.
 *
 * Board-scoped on purpose: nudge files cards with a `zeus:board:*` credential
 * and has to pick a repo at capture time. Requiring `zeus:org:read` here made
 * every card surface show "cannot load repos" while the rest of the flow worked.
 */
export async function listApolloReposRoute(
  _stores: ApolloControlPlaneStores,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  return reply.send({ repos: await listWorkspaceRepos(allowedReposFromEnv()) });
}

// ── Profiles ──────────────────────────────────────────────────────────────

export async function listApolloProfilesRoute(
  stores: ApolloControlPlaneStores,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  return reply.send({ profiles: await stores.profiles.listProfiles() });
}

export async function getApolloProfileRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const profile = await stores.profiles.getProfile(id);
  return profile ? reply.send({ profile }) : reply.code(404).send({ code: 'PROFILE_NOT_FOUND', message: `profile not found: ${id}` });
}

export async function createApolloProfileRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const input = (request.body ?? {}) as CreateProfileInput;
    if (!isAgentExecutable(input.baseAgentId)) {
      return reply.code(400).send({
        code: 'APOLLO_PROFILE_BASE_AGENT',
        message: `Base agent "${input.baseAgentId}" is not verified. Profiles can only be based on verified agents.`,
      });
    }
    const { profile, validation } = await stores.profiles.createProfile(input, {
      verifyBaseAgent: id => isAgentExecutable(id),
    });
    if (!validation.valid) {
      return reply.code(400).send({ code: 'APOLLO_PROFILE_INVALID', message: 'Profile validation failed.', details: validation.errors });
    }
    return reply.code(201).send({ profile });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

export async function updateApolloProfileRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!(await stores.profiles.getProfile(id))) {
    return reply.code(404).send({ code: 'PROFILE_NOT_FOUND', message: `profile not found: ${id}` });
  }
  try {
    const { profile, validation } = await stores.profiles.updateProfile(id, (request.body ?? {}) as UpdateProfileInput);
    if (!profile) return reply.code(404).send({ code: 'PROFILE_NOT_FOUND', message: `profile not found: ${id}` });
    if (!validation.valid) {
      return reply.code(400).send({ code: 'APOLLO_PROFILE_INVALID', message: 'Profile validation failed.', details: validation.errors });
    }
    return reply.send({ profile });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

export async function deleteApolloProfileRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const deleted = await stores.profiles.deleteProfile(id);
  return deleted ? reply.send({ deleted: true }) : reply.code(404).send({ code: 'PROFILE_NOT_FOUND', message: `profile not found: ${id}` });
}

// ── Role templates ────────────────────────────────────────────────────────

export async function listApolloRoleTemplatesRoute(
  _stores: ApolloControlPlaneStores,
  _request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  return reply.send({ templates: roleTemplates });
}

export async function instantiateApolloRoleTemplateRoute(
  stores: ApolloControlPlaneStores,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const templateId = (request.params as { templateId: string }).templateId;
  const template = getRoleTemplate(templateId);
  if (!template) return reply.code(404).send({ code: 'ROLE_TEMPLATE_NOT_FOUND', message: `role template not found: ${templateId}` });
  try {
    const body = (request.body ?? {}) as { name?: string; description?: string; baseAgentId?: string; profileId?: string };
    const bindingInput: CreateRoleInput = {
      name: body.name ?? template.name,
      ...(body.baseAgentId
        ? { baseAgentId: body.baseAgentId }
        : body.profileId
          ? {}
          : { baseAgentId: template.baseAgentId }),
    };
    if (body.profileId) bindingInput.profileId = body.profileId;
    const binding = await validateRoleBinding(stores, bindingInput);
    if (binding.error) return reply.code(400).send({ code: 'APOLLO_ROLE_BINDING', message: binding.error });
    const role = await stores.roles.createRole({
      name: body.name ?? template.name,
      description: body.description ?? template.description,
      ...(binding.baseAgentId ? { baseAgentId: binding.baseAgentId } : {}),
      ...(binding.profileId ? { profileId: binding.profileId } : {}),
      systemPrompt: template.systemPrompt,
      acceptanceCriteria: template.acceptanceCriteria,
      runtimePolicy: template.runtimePolicy,
      enabled: true,
    });
    return reply.code(201).send({ role, templateId: template.id });
  } catch (thrown) {
    return sendControlError(reply, thrown);
  }
}

// ── Run review gate ───────────────────────────────────────────────────────

type RunReviewBody = { files?: unknown; resetTo?: unknown; note?: unknown };

function runReviewBody(request: FastifyRequest): RunReviewBody {
  return (request.body ?? {}) as RunReviewBody;
}

function sendReviewError(reply: FastifyReply, thrown: unknown): FastifyReply {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  if (/not found/.test(message)) return reply.code(404).send({ code: 'APOLLO_RUN_NOT_FOUND', message });
  if (/cannot be (accepted|rejected)|not in review/.test(message)) {
    return reply.code(409).send({ code: 'APOLLO_REVIEW_CONFLICT', message });
  }
  return reply.code(400).send({ code: 'APOLLO_REVIEW_ERROR', message });
}

export async function getApolloRunRoute(
  tasks: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const runId = (request.params as { runId: string }).runId;
  const run = tasks.getRun(runId);
  if (!run) return reply.code(404).send({ code: 'APOLLO_RUN_NOT_FOUND', message: `run not found: ${runId}` });
  return reply.send({ run });
}

export async function acceptApolloRunRoute(
  tasks: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const runId = (request.params as { runId: string }).runId;
  const body = runReviewBody(request);
  let files: string[] | undefined;
  if (body.files !== undefined) {
    if (!Array.isArray(body.files) || body.files.some(file => typeof file !== 'string')) {
      return reply.code(400).send({ code: 'APOLLO_INVALID', message: 'files must be an array of strings' });
    }
    files = body.files as string[];
  }
  try {
    return reply.send(tasks.acceptRun(runId, files));
  } catch (error) {
    return sendReviewError(reply, error);
  }
}

export async function rejectApolloRunRoute(
  tasks: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const runId = (request.params as { runId: string }).runId;
  const body = runReviewBody(request);
  if (body.resetTo !== undefined && typeof body.resetTo !== 'string') {
    return reply.code(400).send({ code: 'APOLLO_INVALID', message: 'resetTo must be a string' });
  }
  if (body.note !== undefined && typeof body.note !== 'string') {
    return reply.code(400).send({ code: 'APOLLO_INVALID', message: 'note must be a string' });
  }
  try {
    return reply.send(tasks.rejectRun(runId, {
      ...(body.resetTo ? { resetTo: body.resetTo } : {}),
      ...(body.note ? { note: body.note } : {}),
    }));
  } catch (error) {
    return sendReviewError(reply, error);
  }
}
