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
import { SqliteKernelAuditStore } from '../src/execution/apollo/control-plane/audit-store.js';
import { TaskLifecycleService } from '../src/execution/apollo/control-plane/task-lifecycle.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';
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
  const service = new TaskLifecycleService({
    org,
    runs: new SqliteApolloRunStore(db),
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
});
