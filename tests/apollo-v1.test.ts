/**
 * Apollo control-plane HTTP face: the service is mounted behind the same
 * operator bearer as the org API, and the routes only project/query; task
 * creation still goes through `OrgService`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { MemoryOrgStore, OrgService } from '../src/core/org/index.js';
import { migrate, openSqlite } from '../src/core/persistence/index.js';
import { SqliteApolloRunStore } from '../src/execution/apollo/store/run-evidence.js';
import { SqliteApolloHandoffStore } from '../src/execution/apollo/store/handoff-store.js';
import { SqliteKernelAuditStore } from '../src/execution/apollo/control-plane/audit-store.js';
import { TaskLifecycleService } from '../src/execution/apollo/control-plane/task-lifecycle.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';
import { ProfileStore } from '../src/execution/apollo/store/profiles-store.js';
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

function freshDb(): DatabaseSync {
  const db = openSqlite(join(tempDir('zeus-apollo-http-'), 'zeus.sqlite'));
  migrate(db);
  return db;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

async function assemble(): Promise<{ app: FastifyInstance; organizationId: string }> {
  const dir = tempDir('zeus-apollo-http-state-');
  const db = freshDb();
  let seq = 0;
  const org = new OrgService({
    store: new MemoryOrgStore(),
    clock: () => '2026-12-05T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
  });
  const organization = org.createOrganization({ name: 'Apollo HTTP', scaleTier: 'single' });
  const roles = new RoleStore(dir);
  const teams = new TeamStore(dir, id => roles.getRole(id));
  const profiles = new ProfileStore(dir);
  const service = new TaskLifecycleService({
    org,
    runs: new SqliteApolloRunStore(db),
    handoffs: new SqliteApolloHandoffStore(db),
    audit: new SqliteKernelAuditStore(db),
    roles,
    teams,
  });
  const app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    orgService: org,
    apolloTaskLifecycle: service,
    apolloControlPlane: { roles, teams, profiles },
  });
  return { app, organizationId: organization.id };
}

describe('apollo task HTTP face', () => {
  it('requires the operator bearer and mounts the control-plane routes', async () => {
    const { app } = await assemble();
    try {
      const unauthorized = await app.inject({ method: 'GET', url: '/api/v1/apollo/tasks' });
      expect(unauthorized.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('creates, reads, exports and cancels a task through HTTP', async () => {
    const { app, organizationId } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          title: 'Port apollo control plane',
          runtimeId: 'codex',
          instruction: 'port the control plane',
          baseRepo: '/tmp/repo',
        },
      });
      expect(created.statusCode).toBe(201);
      const task = created.json() as { id: string; status: string; orgTaskId: string };
      expect(task.status).toBe('pending');
      expect(task.orgTaskId).toBe(task.id);

      const fetched = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks/${task.id}`, headers: AUTH });
      expect(fetched.statusCode).toBe(200);
      expect((fetched.json() as { id: string }).id).toBe(task.id);

      const listed = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks?organizationId=${organizationId}`, headers: AUTH });
      expect(listed.statusCode).toBe(200);
      expect((listed.json() as { tasks: unknown[] }).tasks).toHaveLength(1);

      const budget = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks/${task.id}/budget`, headers: AUTH });
      expect(budget.statusCode).toBe(200);
      expect((budget.json() as { taskId: string }).taskId).toBe(task.id);

      const evidence = await app.inject({ method: 'GET', url: `/api/v1/apollo/tasks/${task.id}/export`, headers: AUTH });
      expect(evidence.statusCode).toBe(200);
      const exported = evidence.json() as { task: { id: string }; pipeline: null; runs: unknown[] };
      expect(exported.task.id).toBe(task.id);
      expect(exported.pipeline).toBeNull();
      expect(exported.runs).toHaveLength(0);

      const cancelled = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/tasks/${task.id}/cancel`,
        headers: AUTH,
        payload: { note: 'migration smoke' },
      });
      expect(cancelled.statusCode).toBe(200);
      expect((cancelled.json() as { status: string }).status).toBe('cancelled');
    } finally {
      await app.close();
    }
  });

  it('creates profiles, roles and teams, then binds them to a task', async () => {
    const { app, organizationId } = await assemble();
    try {
      const invalidProfile = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/profiles',
        headers: AUTH,
        payload: { name: 'Broken', baseAgentId: 'not-a-runtime' },
      });
      expect(invalidProfile.statusCode).toBe(400);

      const profileRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/profiles',
        headers: AUTH,
        payload: { name: 'Runner', baseAgentId: 'codex' },
      });
      expect(profileRes.statusCode).toBe(201);
      const profile = profileRes.json() as { profile: { id: string; baseAgentId: string } };
      expect(profile.profile.baseAgentId).toBe('codex');

      const roleRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/roles',
        headers: AUTH,
        payload: { name: 'Builder', profileId: profile.profile.id },
      });
      expect(roleRes.statusCode).toBe(201);
      const role = roleRes.json() as { role: { id: string; baseAgentId: string; profileId: string } };
      expect(role.role.baseAgentId).toBe('codex');
      expect(role.role.profileId).toBe(profile.profile.id);

      const resolved = await app.inject({ method: 'GET', url: `/api/v1/apollo/roles/${role.role.id}/resolve`, headers: AUTH });
      expect(resolved.statusCode).toBe(200);
      expect((resolved.json() as { resolution: { executable: boolean } }).resolution.executable).toBe(true);

      const tested = await app.inject({
        method: 'POST',
        url: `/api/v1/apollo/roles/${role.role.id}/test`,
        headers: AUTH,
        payload: { objective: 'Show the plan without writing anything' },
      });
      expect(tested.statusCode).toBe(200);
      const testPlan = (tested.json() as {
        plan: { executable: boolean; command: string[] | null; warnings: string[]; objective: string };
      }).plan;
      expect(testPlan.executable).toBe(true);
      expect(testPlan.objective).toBe('Show the plan without writing anything');
      expect(testPlan.command?.length).toBeGreaterThan(0);
      expect(testPlan.warnings).toEqual([]);

      const teamRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/teams',
        headers: AUTH,
        payload: { name: 'Squad', roleIds: [role.role.id], ownerRoleId: role.role.id },
      });
      expect(teamRes.statusCode).toBe(201);
      const team = teamRes.json() as { team: { id: string; roleIds: string[] } };
      expect(team.team.roleIds).toEqual([role.role.id]);

      const taskRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          title: 'Bound task',
          runtimeId: 'codex',
          instruction: 'use the bound role and team',
          roleId: role.role.id,
          teamId: team.team.id,
        },
      });
      expect(taskRes.statusCode).toBe(201);

      const teamTasks = await app.inject({ method: 'GET', url: `/api/v1/apollo/teams/${team.team.id}/tasks`, headers: AUTH });
      expect(teamTasks.statusCode).toBe(200);
      expect((teamTasks.json() as { tasks: unknown[] }).tasks).toHaveLength(1);

      const templates = await app.inject({ method: 'GET', url: '/api/v1/apollo/role-templates', headers: AUTH });
      expect(templates.statusCode).toBe(200);
      expect((templates.json() as { templates: { id: string }[] }).templates.some(t => t.id === 'architect')).toBe(true);

      const instantiated = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/role-templates/architect',
        headers: AUTH,
        payload: {},
      });
      expect(instantiated.statusCode).toBe(201);
      expect((instantiated.json() as { role: { baseAgentId: string } }).role.baseAgentId).toBe('codex');
    } finally {
      await app.close();
    }
  });

  it('lists handoff receipts for a task and 404s an unknown task', async () => {
    const { app, organizationId } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          title: 'Handoff route',
          runtimeId: 'codex',
          instruction: 'nothing yet',
          baseRepo: '/tmp/repo',
        },
      });
      const taskId = (created.json() as { id: string }).id;
      const listed = await app.inject({
        method: 'GET',
        url: `/api/v1/apollo/tasks/${taskId}/handoffs`,
        headers: AUTH,
      });
      expect(listed.statusCode).toBe(200);
      expect((listed.json() as { handoffs: unknown[] }).handoffs).toEqual([]);
      const missing = await app.inject({
        method: 'GET',
        url: '/api/v1/apollo/tasks/task-missing/handoffs',
        headers: AUTH,
      });
      expect(missing.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('updates and deletes roles, teams and profiles', async () => {
    const { app } = await assemble();
    try {
      const profileRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/profiles',
        headers: AUTH,
        payload: { name: 'Temp Profile', baseAgentId: 'codex' },
      });
      const profileId = (profileRes.json() as { profile: { id: string } }).profile.id;
      const updatedProfile = await app.inject({
        method: 'PUT',
        url: `/api/v1/apollo/profiles/${profileId}`,
        headers: AUTH,
        payload: { description: 'updated' },
      });
      expect(updatedProfile.statusCode).toBe(200);
      expect((updatedProfile.json() as { profile: { description: string } }).profile.description).toBe('updated');

      const roleRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/roles',
        headers: AUTH,
        payload: { name: 'Temp Role', baseAgentId: 'codex' },
      });
      const roleId = (roleRes.json() as { role: { id: string } }).role.id;
      const updatedRole = await app.inject({
        method: 'PUT',
        url: `/api/v1/apollo/roles/${roleId}`,
        headers: AUTH,
        payload: { description: 'updated role' },
      });
      expect(updatedRole.statusCode).toBe(200);

      const teamRes = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/teams',
        headers: AUTH,
        payload: { name: 'Temp Team', roleIds: [roleId] },
      });
      const teamId = (teamRes.json() as { team: { id: string } }).team.id;
      const updatedTeam = await app.inject({
        method: 'PUT',
        url: `/api/v1/apollo/teams/${teamId}`,
        headers: AUTH,
        payload: { description: 'updated team' },
      });
      expect(updatedTeam.statusCode).toBe(200);

      expect((await app.inject({ method: 'DELETE', url: `/api/v1/apollo/teams/${teamId}`, headers: AUTH })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: `/api/v1/apollo/teams/${teamId}`, headers: AUTH })).statusCode).toBe(404);
      expect((await app.inject({ method: 'DELETE', url: `/api/v1/apollo/roles/${roleId}`, headers: AUTH })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: `/api/v1/apollo/roles/${roleId}`, headers: AUTH })).statusCode).toBe(404);
      expect((await app.inject({ method: 'DELETE', url: `/api/v1/apollo/profiles/${profileId}`, headers: AUTH })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: `/api/v1/apollo/profiles/${profileId}`, headers: AUTH })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
  it('serves kernel metrics with date validation on the apollo face', async () => {
    const { app, organizationId } = await assemble();
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/v1/apollo/tasks',
        headers: AUTH,
        payload: {
          organizationId,
          title: 'Metrics task',
          runtimeId: 'codex',
          instruction: 'measure me',
        },
      });
      expect(created.statusCode).toBe(201);

      const metrics = await app.inject({
        method: 'GET',
        url: '/api/v1/apollo/metrics',
        headers: AUTH,
      });
      expect(metrics.statusCode).toBe(200);
      expect(metrics.json()).toMatchObject({
        teamId: null,
        tasks: { total: 1, done: 0, failed: 0, cancelled: 0, open: 1 },
        runs: { total: 0, executed: 0, inFlight: 0, successRate: null },
        usage: { reportingRuns: 0, inputTokens: null, outputTokens: null, costUsd: null },
      });

      const invalid = await app.inject({
        method: 'GET',
        url: '/api/v1/apollo/metrics?since=not-a-date',
        headers: AUTH,
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json()).toMatchObject({ code: 'APOLLO_METRICS_INVALID' });
    } finally {
      await app.close();
    }
  });

});
