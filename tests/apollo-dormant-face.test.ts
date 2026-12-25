/**
 * Apollo dormant face (6.12): the control plane (roles/teams/profiles) and the
 * DAG task lifecycle are frozen (P3-06) and wired by serve only when
 * `ZEUS_APOLLO_CONTROL=1`. The two read helpers the live pages already call
 * (`/api/v1/apollo/repos`, `/api/v1/apollo/runtimes`) never touch those stores
 * and must stay mounted even when the rest of the face is absent.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';
import { ProfileStore } from '../src/execution/apollo/store/profiles-store.js';

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };

let app: FastifyInstance | undefined;
let dir: string | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

async function mount(extra: Partial<Parameters<typeof createHttpServer>[0]> = {}): Promise<FastifyInstance> {
  app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-2026-09'),
    internalToken: TOKEN,
    ...extra,
  });
  return app;
}

describe('apollo dormant face', () => {
  it('keeps the two page-facing read helpers mounted without the control plane', async () => {
    const server = await mount();

    const repos = await server.inject({ method: 'GET', url: '/api/v1/apollo/repos', headers: AUTH });
    expect(repos.statusCode).toBe(200);
    expect(Array.isArray((repos.json() as { repos?: unknown }).repos)).toBe(true);

    const runtimes = await server.inject({ method: 'GET', url: '/api/v1/apollo/runtimes', headers: AUTH });
    expect(runtimes.statusCode).toBe(200);
    expect(Array.isArray((runtimes.json() as { runtimes?: unknown }).runtimes)).toBe(true);
  });

  it('does not mount the CRUD or DAG routes when their deps are absent', async () => {
    const server = await mount();

    for (const [method, url] of [
      ['GET', '/api/v1/apollo/profiles'],
      ['GET', '/api/v1/apollo/roles'],
      ['GET', '/api/v1/apollo/teams'],
      ['GET', '/api/v1/apollo/role-templates'],
      ['GET', '/api/v1/apollo/tasks'],
      ['POST', '/api/v1/apollo/tasks'],
      ['GET', '/api/v1/apollo/metrics'],
    ] as const) {
      const res = await server.inject({ method, url, headers: AUTH });
      expect(res.statusCode, `${method} ${url} should be absent`).toBe(404);
    }
  });

  it('mounts the CRUD face as soon as the control-plane stores are provided', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zeus-apollo-dormant-'));
    const roles = new RoleStore(dir);
    const teams = new TeamStore(dir, id => roles.getRole(id));
    const profiles = new ProfileStore(dir);
    const server = await mount({ apolloControlPlane: { roles, teams, profiles } });

    expect((await server.inject({ method: 'GET', url: '/api/v1/apollo/profiles', headers: AUTH })).statusCode).toBe(200);
    expect((await server.inject({ method: 'GET', url: '/api/v1/apollo/roles', headers: AUTH })).statusCode).toBe(200);
    // The DAG lifecycle is a separate dep: still absent.
    expect((await server.inject({ method: 'GET', url: '/api/v1/apollo/tasks', headers: AUTH })).statusCode).toBe(404);
  });
});