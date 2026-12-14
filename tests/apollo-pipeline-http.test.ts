import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryOrgStore, OrgService } from '../src/core/org/index.js';
import type { OrgTaskExecutorV2 } from '../src/core/org/execution/contract.js';
import type { Employee } from '../src/core/org/roster.js';

const APOLLO_EMPLOYEE_ID = 'emp-apollo-1';
function apolloEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: APOLLO_EMPLOYEE_ID, organizationId,
    staffId: 'apl001', name: 'Apollo', nameNorm: 'apollo', type: 'agent', status: 'active',
    profile: { runtimeId: 'codex', allowedTools: ['apollo:run-codex'] },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
  }];
}
import { GitWorktreeManager } from '../src/core/org/workspace/git-worktree.js';
import { migrate, openSqlite } from '../src/core/persistence/index.js';
import { SqliteApolloRunStore } from '../src/execution/apollo/store/run-evidence.js';
import { SqliteKernelAuditStore } from '../src/execution/apollo/control-plane/audit-store.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';
import { TaskLifecycleService } from '../src/execution/apollo/control-plane/task-lifecycle.js';
import { captureGitEvidence } from '../src/execution/apollo/control-plane/worktree-git.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo(): string {
  const repo = tempDir('zeus-pipeline-http-repo-');
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'test']);
  git(repo, ['config', 'user.email', 'test@example.com']);
  writeFileSync(join(repo, 'README.md'), 'base\n');
  git(repo, ['add', 'README.md']);
  git(repo, ['commit', '-m', 'base']);
  return repo;
}

function fakeExecutor(runs: SqliteApolloRunStore): OrgTaskExecutorV2 {
  return {
    async run(ctx) {
      const payload = ctx.task.payload as { runtimeId: string; instruction: string; pipelineStepId?: string; roleId?: string | null };
      const stepId = payload.pipelineStepId ?? 'single';
      const runId = `${ctx.task.id}:${stepId}:${payload.runtimeId}`;
      const workspacePath = ctx.task.workspacePath!;
      writeFileSync(join(workspacePath, `${stepId}.txt`), 'x\n');
      const at = '2026-12-05T00:00:00.000Z';
      runs.recordRun({
        id: runId,
        orgTaskId: ctx.task.id,
        runtimeId: payload.runtimeId,
        roleId: payload.roleId ?? null,
        status: 'review',
        command: 'fake executor',
        runtimeVersion: 'test',
        usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
        artifacts: {
          output: payload.instruction,
          outputTruncated: false,
          exitCode: 0,
          signal: null,
          timedOut: false,
          cancelled: false,
          startedAt: at,
          completedAt: at,
          durationMs: 0,
          git: captureGitEvidence(workspacePath),
        },
        createdAt: at,
        updatedAt: at,
      });
      return { outcome: 'complete', result: { runId } };
    },
  };
}

async function assemble(): Promise<{ app: FastifyInstance; organizationId: string; repo: string; teamId: string }> {
  const repo = makeRepo();
  const db = openSqlite(join(tempDir('zeus-pipeline-http-db-'), 'zeus.sqlite'));
  migrate(db);
  let currentOrgId = '';
  let seq = 0;
  const org = new OrgService({
    store: new MemoryOrgStore(),
    workspaces: new GitWorktreeManager({ root: tempDir('zeus-pipeline-http-worktrees-'), allowedRepos: [repo] }),
    clock: () => '2026-12-05T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => apolloEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => apolloEmployee(orgId),
    },
  });
  const organization = org.createOrganization({ name: 'Pipeline HTTP', scaleTier: 'single' });
  currentOrgId = organization.id;
  const runs = new SqliteApolloRunStore(db);
  const controlDir = tempDir('zeus-pipeline-http-control-');
  const roles = new RoleStore(controlDir);
  const teams = new TeamStore(controlDir, id => roles.getRole(id));
  await roles.createRole({ name: 'Planner', baseAgentId: 'codex' });
  await roles.createRole({ name: 'Builder', baseAgentId: 'codex' });
  const team = await teams.createTeam({
    name: 'Delivery Team',
    roleIds: ['planner', 'builder'],
    ownerRoleId: 'builder',
    handoffs: [{ fromRoleId: 'planner', toRoleId: 'builder' }],
  });
  const service = new TaskLifecycleService({
    org,
    runs,
    roles,
    teams,
    audit: new SqliteKernelAuditStore(db),
    executor: fakeExecutor(runs),
  });
  const app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    orgService: org,
    apolloTaskLifecycle: service,
  });
  return { app, organizationId: organization.id, repo, teamId: team.id };
}

describe('apollo pipeline HTTP face', () => {
  it('runs a parallel team fan-out over HTTP', async () => {
    const { app, organizationId, repo, teamId } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          employeeId: APOLLO_EMPLOYEE_ID,
          title: 'Parallel HTTP',
          runtimeId: 'codex',
          instruction: 'root',
          baseRepo: repo,
          baseRef: 'HEAD',
          teamId,
        },
      });
      expect(created.statusCode).toBe(201);
      const taskId = (created.json() as { id: string }).id;

      const executed = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/parallel/execute`,
        headers: AUTH,
        payload: { maxConcurrency: 2 },
      });
      expect(executed.statusCode).toBe(200);
      const result = executed.json() as {
        lanes: Array<{ status: string; runId: string | null; laneTaskId: string | null; roleId: string }>;
        taskStatus: string;
      };
      expect(result.lanes).toHaveLength(2);
      expect(result.lanes.every(lane => lane.status === 'review')).toBe(true);
      expect(result.taskStatus).toBe('review');

      const lane = result.lanes[0]!;
      expect(lane.runId).toBeTruthy();
      const accepted = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/runs/${lane.runId}/accept`,
        headers: AUTH,
        payload: {},
      });
      expect(accepted.statusCode).toBe(200);

      const selected = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/final-lane`,
        headers: AUTH,
        payload: { runId: lane.runId },
      });
      expect(selected.statusCode).toBe(200);
      const selectedTask = selected.json() as { finalRunId: string; finalCommitSha: string; finalLaneTaskId: string };
      expect(selectedTask.finalRunId).toBe(lane.runId);
      expect(selectedTask.finalCommitSha).toBeTruthy();
      expect(selectedTask.finalLaneTaskId).toBe(lane.laneTaskId);
    } finally {
      await app.close();
    }
  });

  it('creates and executes a DAG pipeline', async () => {
    const { app, organizationId, repo } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          employeeId: APOLLO_EMPLOYEE_ID,
          title: 'DAG over HTTP',
          runtimeId: 'codex',
          instruction: 'root',
          baseRepo: repo,
          baseRef: 'HEAD',
          pipeline: {
            executionMode: 'dag',
            steps: [
              { id: 'a', name: 'A', agentId: 'codex' },
              { id: 'b', name: 'B', agentId: 'codex', dependsOn: ['a'] },
            ],
          },
        },
      });
      expect(created.statusCode).toBe(201);
      const taskId = (created.json() as { id: string }).id;

      const executed = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/pipeline/dag`,
        headers: AUTH,
        payload: { maxConcurrency: 2 },
      });
      expect(executed.statusCode).toBe(200);
      expect((executed.json() as { status: string }).status).toBe('completed');

      const fetched = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks/${taskId}`, headers: AUTH });
      expect((fetched.json() as { status: string }).status).toBe('review');
    } finally {
      await app.close();
    }
  });

  it('plans, applies and reads a coordinator report over HTTP', async () => {
    const { app, organizationId, repo, teamId } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          employeeId: APOLLO_EMPLOYEE_ID,
          title: 'Coordinator HTTP',
          runtimeId: 'codex',
          instruction: 'root',
          baseRepo: repo,
          baseRef: 'HEAD',
          teamId,
        },
      });
      expect(created.statusCode).toBe(201);
      const taskId = (created.json() as { id: string }).id;

      const planned = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/coordinator/plan`,
        headers: AUTH,
      });
      expect(planned.statusCode).toBe(200);
      const plan = (planned.json() as { plan: { order: string[]; warnings: string[] } }).plan;
      expect(plan.order).toEqual(['planner', 'builder']);
      expect(plan.warnings).toEqual([]);

      const applied = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/coordinator/apply`,
        headers: AUTH,
      });
      expect(applied.statusCode).toBe(200);
      const pipeline = (applied.json() as { pipeline: { steps: unknown[]; status: string } }).pipeline;
      expect(pipeline.steps).toHaveLength(2);
      expect(pipeline.status).toBe('idle');

      const summary = await app.inject({
        method: 'GET',
        url: `/api/v1/apollo/tasks/${taskId}/coordinator`,
        headers: AUTH,
      });
      expect(summary.statusCode).toBe(200);
      const body = (summary.json() as { summary: { completed: number; owner: { status: string } } }).summary;
      expect(body.completed).toBe(0);
      expect(body.owner.status).toBe('pending');
    } finally {
      await app.close();
    }
  });

  it('reruns a completed pipeline over HTTP', async () => {
    const { app, organizationId, repo } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          employeeId: APOLLO_EMPLOYEE_ID,
          title: 'Rerun HTTP',
          runtimeId: 'codex',
          instruction: 'root',
          baseRepo: repo,
          baseRef: 'HEAD',
          pipeline: { steps: [{ id: 'a', name: 'A', agentId: 'codex' }] },
        },
      });
      expect(created.statusCode).toBe(201);
      const taskId = (created.json() as { id: string }).id;

      const first = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/pipeline/execute`,
        headers: AUTH,
      });
      expect(first.statusCode).toBe(200);
      expect((first.json() as { status: string }).status).toBe('completed');

      const rerun = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${taskId}/pipeline/rerun`,
        headers: AUTH,
      });
      expect(rerun.statusCode).toBe(200);
      const rerunBody = rerun.json() as { status: string; previousRun?: { results: unknown[] } };
      expect(rerunBody.status).toBe('completed');
      expect(rerunBody.previousRun?.results).toHaveLength(1);

      const fetched = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks/${taskId}`, headers: AUTH });
      expect((fetched.json() as { status: string }).status).toBe('done');
    } finally {
      await app.close();
    }
  });

  it('creates, reads and executes a serial pipeline', async () => {
    const { app, organizationId, repo } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          employeeId: APOLLO_EMPLOYEE_ID,
          title: 'Pipeline over HTTP',
          runtimeId: 'codex',
          instruction: 'root',
          baseRepo: repo,
          baseRef: 'HEAD',
          pipeline: { steps: [
            { id: 'one', name: 'One', agentId: 'codex' },
            { id: 'two', name: 'Two', agentId: 'codex' },
          ] },
        },
      });
      expect(created.statusCode).toBe(201);
      const taskId = (created.json() as { id: string }).id;

      const idle = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks/${taskId}/pipeline`, headers: AUTH });
      expect(idle.statusCode).toBe(200);
      expect((idle.json() as { status: string }).status).toBe('idle');

      const executed = await app.inject({ method: 'POST', url: `/api/v1/apollo/tasks/${taskId}/pipeline/execute`, headers: AUTH });
      expect(executed.statusCode).toBe(200);
      expect((executed.json() as { status: string }).status).toBe('completed');

      const missing = await app.inject({ method: 'GET', url: '/api/v1/apollo/tasks/nope/pipeline', headers: AUTH });
      expect(missing.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
