/**
 * Apollo control-plane API v1.
 *
 * Pure mapping layer over `TaskLifecycleService`: validation stays in the
 * service (and, for org tasks, in `OrgService`). Routes are mounted only when
 * the durable org/task stores are assembled, because run evidence and audit
 * need SQLite.
 *
 * Routes:
 *   POST/GET /api/v1/apollo/tasks
 *   PATCH    /api/v1/apollo/tasks/:id
 *   DELETE   /api/v1/apollo/tasks/:id
 *   POST     /api/v1/apollo/tasks/:id/provision
 *   POST     /api/v1/apollo/tasks/:id/release
 *   GET      /api/v1/apollo/tasks/:id
 *   POST     /api/v1/apollo/tasks/:id/cancel
 *   GET      /api/v1/apollo/tasks/:id/runs
 *   GET      /api/v1/apollo/tasks/:id/budget
 *   GET      /api/v1/apollo/tasks/:id/export
 *   GET      /api/v1/apollo/runs/:id/events
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CreateApolloTaskInput, TaskLifecycleService, UpdateApolloTaskInput } from '../core/index.js';
import { sendOrgError } from './org-v1.js';

function sendApolloError(reply: FastifyReply, thrown: unknown): FastifyReply {
  const orgLike = thrown as { code?: unknown };
  if (typeof orgLike?.code === 'string' && orgLike.code.endsWith('_NOT_FOUND')) {
    return sendOrgError(reply, thrown);
  }
  if (typeof orgLike?.code === 'string' && orgLike.code.endsWith('_CONFLICT')) {
    return sendOrgError(reply, thrown);
  }
  return reply.code(400).send({
    code: 'APOLLO_TASK_INVALID',
    message: thrown instanceof Error ? thrown.message : String(thrown),
  });
}

export async function createApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  try {
    const created = await service.createTask((request.body ?? {}) as CreateApolloTaskInput);
    return reply.code(201).send(created);
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function updateApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  try {
    const updated = await service.updateTask(id, (request.body ?? {}) as UpdateApolloTaskInput);
    return reply.send(updated);
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function deleteApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  try {
    service.deleteTask(id);
    return reply.send({ deleted: true });
  } catch (thrown) {
    const status = thrown instanceof Error && thrown.message.includes('has runs') ? 409 : 400;
    return reply.code(status).send({
      code: status === 409 ? 'TASK_CONFLICT' : 'APOLLO_TASK_INVALID',
      message: thrown instanceof Error ? thrown.message : String(thrown),
    });
  }
}

export async function provisionApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  try {
    return reply.send(service.provisionTask(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function releaseApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  try {
    return reply.send(service.releaseTask(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function listApolloTasksRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const organizationId = (request.query as { organizationId?: string }).organizationId;
  return reply.send({ tasks: service.listTasks(organizationId) });
}

export async function getApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const task = service.getTask(id);
  if (!task) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  return reply.send(task);
}

export async function cancelApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const body = (request.body ?? {}) as { note?: string };
  try {
    return reply.send(service.cancelTask(id, body.note));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function listApolloRunsRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) {
    return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  }
  return reply.send({ runs: service.listRuns(id) });
}

export async function listApolloRunEventsRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const runId = (request.params as { runId: string }).runId;
  return reply.send({ events: service.listRunEvents(runId) });
}

export async function apolloMetricsRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const query = request.query as { since?: string; until?: string; teamId?: string };
  const since = query.since?.trim() || undefined;
  const until = query.until?.trim() || undefined;
  const teamId = query.teamId?.trim() || undefined;
  if (since && Number.isNaN(Date.parse(since))) {
    return reply.code(400).send({ code: 'APOLLO_METRICS_INVALID', message: 'since must be a valid date' });
  }
  if (until && Number.isNaN(Date.parse(until))) {
    return reply.code(400).send({ code: 'APOLLO_METRICS_INVALID', message: 'until must be a valid date' });
  }
  try {
    return reply.send(service.getMetrics({
      ...(since ? { since } : {}),
      ...(until ? { until } : {}),
      ...(teamId ? { teamId } : {}),
    }));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function apolloTaskBudgetRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const roleId = (request.query as { roleId?: string }).roleId;
  try {
    const status = await service.budgetStatus(id, roleId);
    if (!status) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
    return reply.send(status);
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function exportApolloTaskRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const evidence = service.exportTask(id);
  if (!evidence) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  return reply.send(evidence);
}

export async function listApolloHandoffsRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) {
    return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  }
  return reply.send({ handoffs: service.listHandoffs(id) });
}

export async function getApolloPipelineRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  const pipeline = service.getPipeline(id);
  if (!pipeline) return reply.code(404).send({ code: 'PIPELINE_NOT_FOUND', message: `task ${id} has no pipeline` });
  return reply.send(pipeline);
}

export async function executeApolloPipelineRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    return reply.send(await service.executeTaskPipeline(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function approveApolloPipelineRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    return reply.send(await service.approvePipelineStep(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function rejectApolloPipelineRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    return reply.send(await service.rejectPipelineStep(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function executeApolloPipelineDagRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    ? request.body as { maxConcurrency?: unknown }
    : {};
  if (body.maxConcurrency !== undefined && typeof body.maxConcurrency !== 'number') {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'maxConcurrency must be a number' });
  }
  try {
    return reply.send(await service.executeTaskPipelineDag(id, {
      ...(typeof body.maxConcurrency === 'number' ? { maxConcurrency: body.maxConcurrency } : {}),
    }));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function executeApolloParallelRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    ? request.body as { maxConcurrency?: unknown }
    : {};
  if (body.maxConcurrency !== undefined && typeof body.maxConcurrency !== 'number') {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'maxConcurrency must be a number' });
  }
  try {
    return reply.send(await service.executeParallelTeam(id, {
      ...(typeof body.maxConcurrency === 'number' ? { maxConcurrency: body.maxConcurrency } : {}),
    }));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function selectApolloFinalLaneRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  if (!service.getTask(id)) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    ? request.body as { runId?: unknown }
    : {};
  if (typeof body.runId !== 'string' || body.runId.trim().length === 0) {
    return reply.code(400).send({ code: 'VALIDATION_FAILED', message: 'runId is required' });
  }
  try {
    return reply.send(service.selectFinalLane(id, body.runId.trim()));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function retryApolloPipelineRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    return reply.send(await service.retryTaskPipeline(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function rerunApolloPipelineRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    return reply.send(await service.rerunTaskPipeline(id));
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function getApolloCoordinatorRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  const summary = service.coordinatorSummary(id);
  if (!summary) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
  return reply.send({ summary });
}

export async function planApolloCoordinatorRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    const plan = await service.planTeamPipeline(id);
    if (!plan) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
    return reply.send({ plan });
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}

export async function applyApolloCoordinatorRoute(
  service: TaskLifecycleService,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<unknown> {
  const id = (request.params as { id: string }).id;
  try {
    const pipeline = await service.applyTeamPipeline(id);
    if (!pipeline) return reply.code(404).send({ code: 'TASK_NOT_FOUND', message: `task not found: ${id}` });
    return reply.send({ pipeline });
  } catch (thrown) {
    return sendApolloError(reply, thrown);
  }
}
