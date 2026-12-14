/**
 * Apollo control-plane stores (P0 port).
 *
 * These are the roles / teams / profiles stores from apollo's `storage-core`.
 * They are user-level JSON stores beside the zeus database; the tests exercise
 * CRUD, cross-store validation and the corruption write-guard against a real
 * temp directory.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';
import { ProfileStore } from '../src/execution/apollo/store/profiles-store.js';

const dirs: string[] = [];

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'zeus-apollo-control-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('apollo RoleStore', () => {
  it('creates, updates and deletes a role with a stable slug id', async () => {
    const store = new RoleStore(dataDir());
    const role = await store.createRole({ name: 'Backend Dev', baseAgentId: 'codex' });

    expect(role.id).toBe('backend-dev');
    expect(role.runtimePolicy.approvalMode).toBe('human');
    expect((await store.getRole('backend-dev'))?.name).toBe('Backend Dev');

    const updated = await store.updateRole('backend-dev', { enabled: false });
    expect(updated?.enabled).toBe(false);
    expect((await store.listRoles())[0]?.enabled).toBe(false);

    expect(await store.deleteRole('backend-dev')).toBe(true);
    expect(await store.listRoles()).toEqual([]);
  });

  it('degrades reads to empty and refuses writes after corruption', async () => {
    const dir = dataDir();
    writeFileSync(join(dir, 'agent-roles.json'), '{ not a json array', 'utf8');
    const store = new RoleStore(dir);

    expect(await store.listRoles()).toEqual([]);
    await expect(store.createRole({ name: 'Broken', baseAgentId: 'codex' })).rejects.toThrow(/corrupted/i);
  });
});

describe('apollo TeamStore', () => {
  it('validates members against the RoleStore and persists handoffs', async () => {
    const dir = dataDir();
    const roles = new RoleStore(dir);
    await roles.createRole({ name: 'Planner', baseAgentId: 'codex' });
    await roles.createRole({ name: 'Builder', baseAgentId: 'codex' });
    const teams = new TeamStore(dir, id => roles.getRole(id));

    const team = await teams.createTeam({
      name: 'Delivery Team',
      roleIds: ['planner', 'builder'],
      handoffs: [{ fromRoleId: 'planner', toRoleId: 'builder', note: 'hand off the plan' }],
      ownerRoleId: 'builder',
    });

    expect(team.id).toBe('delivery-team');
    expect(team.handoffs[0]?.toRoleId).toBe('builder');
    expect((await teams.getTeam('delivery-team'))?.roleIds).toEqual(['planner', 'builder']);

    await expect(
      teams.createTeam({ name: 'Bad Team', roleIds: ['missing'] }),
    ).rejects.toThrow(/not found/i);

    expect(await teams.deleteTeam('delivery-team')).toBe(true);
    expect(await teams.listTeams()).toEqual([]);
  });
});

describe('apollo ProfileStore', () => {
  it('honours an explicit id and refuses a collision instead of suffixing', async () => {
    const store = new ProfileStore(dataDir());
    const explicit = await store.createProfile({
      id: 'se-a',
      name: '软件开发工程师 A',
      baseAgentId: 'codex',
    });
    expect(explicit.validation.valid).toBe(true);
    expect(explicit.profile.id).toBe('se-a');

    const clash = await store.createProfile({
      id: 'se-a',
      name: '另一个',
      baseAgentId: 'codex',
    });
    expect(clash.validation.valid).toBe(false);
    expect(clash.validation.errors.join('\n')).toMatch(/already taken/);
  });

  it('validates tools / base agent, persists only valid profiles, and blocks unsafe env', async () => {
    const store = new ProfileStore(dataDir());
    const created = await store.createProfile(
      {
        name: 'Fast Codex',
        baseAgentId: 'codex',
        overrides: { allowedTools: ['shell'] },
      },
      {
        supportedTools: ['shell', 'read'],
        verifyBaseAgent: id => id === 'codex',
      },
    );

    expect(created.validation.valid).toBe(true);
    expect(created.profile.id).toBe('fast-codex');
    expect(await store.getProfile('fast-codex')).not.toBeNull();

    const unsafe = await store.createProfile({
      name: 'Unsafe',
      baseAgentId: 'codex',
      overrides: { env: { EVIL_KEY: 'x' } },
    });
    expect(unsafe.validation.valid).toBe(false);
    expect(unsafe.validation.errors.join('\n')).toMatch(/Unsafe environment variable keys/);
    expect(await store.getProfile('unsafe')).toBeNull();

    const badUpdate = await store.updateProfile(
      'fast-codex',
      { overrides: { allowedTools: ['nope'] } },
      { supportedTools: ['shell'] },
    );
    expect(badUpdate.validation.valid).toBe(false);
    expect((await store.getProfile('fast-codex'))?.overrides.allowedTools).toEqual(['shell']);

    expect(await store.deleteProfile('fast-codex')).toBe(true);
    expect(await store.listProfiles()).toEqual([]);
  });
});
