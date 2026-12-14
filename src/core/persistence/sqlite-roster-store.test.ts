import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSqlite } from './sqlite-db.js';
import { migrate } from './schema.js';
import { SqliteRosterStore } from './sqlite-roster-store.js';

const TS = '2026-12-14T00:00:00.000Z';

let tempDir: string | undefined;
async function freshFile(): Promise<string> {
  tempDir = await mkdtemp(join(tmpdir(), 'zeus-roster-'));
  return join(tempDir, 'zeus.db');
}

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

describe('SqliteRosterStore', () => {
  it('reads teams and employees with profiles', async () => {
    const db = openSqlite(await freshFile());
    migrate(db);
    db.exec(`
      INSERT INTO organizations (id, name, scale_tier, code, employee_seq, created_at)
        VALUES ('org-bay', 'Bay', 'single', 'bay', 2, '${TS}');
      INSERT INTO teams (id, organization_id, name, name_norm, description, created_at, updated_at)
        VALUES ('team-eng', 'org-bay', 'Engineering', 'engineering', '工程组', '${TS}', '${TS}');
      INSERT INTO employees (
        id, organization_id, team_id, staff_id, name, name_norm, type,
        authority_json, report_to, status, created_at, updated_at)
        VALUES ('emp-1', 'org-bay', 'team-eng', 'bay001', 'Alice', 'alice',
          'human', '{"org":"owner"}', NULL, 'active', '${TS}', '${TS}');
      INSERT INTO employees (
        id, organization_id, team_id, staff_id, name, name_norm, type,
        authority_json, status, created_at, updated_at)
        VALUES ('emp-2', 'org-bay', 'team-eng', 'bay002', 'Auriga', 'auriga',
          'agent', '{"team":"lead"}', 'active', '${TS}', '${TS}');
      INSERT INTO employee_profiles (employee_id, role, skills_json, runtime_id, concurrency, updated_at)
        VALUES ('emp-2', '文档工程师', '["writing","git"]', 'auriga', 3, '${TS}');
    `);

    const store = new SqliteRosterStore(db);

    const teams = store.listTeams('org-bay');
    expect(teams).toHaveLength(1);
    const team = teams[0]!;
    expect(team.name).toBe('Engineering');
    expect(team.nameNorm).toBe('engineering');
    expect(team.description).toBe('工程组');

    const employees = store.listEmployees('org-bay');
    expect(employees.map((e) => e.staffId)).toEqual(['bay001', 'bay002']);

    const human = employees.find((e) => e.type === 'human');
    expect(human?.name).toBe('Alice');
    expect(human?.authority?.org).toBe('owner');
    expect(human?.profile).toBeUndefined();

    const agent = employees.find((e) => e.type === 'agent');
    expect(agent?.name).toBe('Auriga');
    expect(agent?.authority?.team).toBe('lead');
    expect(agent?.profile?.runtimeId).toBe('auriga');
    expect(agent?.profile?.skills).toEqual(['writing', 'git']);
    expect(agent?.profile?.concurrency).toBe(3);

    expect(store.getEmployee('emp-2')?.profile?.role).toBe('文档工程师');
    expect(store.getEmployee('nope')).toBeUndefined();
    db.close();
  });

  it('writes teams and employees and allocates sequential staffIds', async () => {
    const db = openSqlite(await freshFile());
    migrate(db);
    db.exec(`INSERT INTO organizations (id, name, scale_tier, code, employee_seq, created_at)
      VALUES ('org-bay', 'Bay', 'single', 'bay', 0, '${TS}');`);

    const store = new SqliteRosterStore(db);
    store.putTeam({
      format: 'zeus-team',
      version: 1,
      id: 'team-eng',
      organizationId: 'org-bay',
      name: 'Engineering',
      nameNorm: 'engineering',
      createdAt: TS,
      updatedAt: TS,
    });
    expect(store.getTeam('team-eng')?.name).toBe('Engineering');

    expect(store.nextStaffId('org-bay', 'bay')).toBe('bay1');
    expect(store.nextStaffId('org-bay', 'bay')).toBe('bay2');

    store.putEmployee({
      format: 'zeus-employee',
      version: 1,
      id: 'emp-1',
      organizationId: 'org-bay',
      teamId: 'team-eng',
      staffId: 'bay1',
      name: 'Alice',
      nameNorm: 'alice',
      type: 'agent',
      authority: { team: 'lead' },
      status: 'active',
      profile: { runtimeId: 'auriga', concurrency: 3, skills: ['writing'], credentialRefs: ['agent-world:service-token', 'commerce:oauth'] },
      createdAt: TS,
      updatedAt: TS,
    });
    const created = store.getEmployee('emp-1');
    expect(created?.staffId).toBe('bay1');
    expect(created?.profile?.runtimeId).toBe('auriga');
    expect(created?.profile?.concurrency).toBe(3);
    expect(created?.profile?.skills).toEqual(['writing']);
    expect(created?.profile?.credentialRefs).toEqual(['agent-world:service-token', 'commerce:oauth']);

    store.putEmployee({ ...created!, name: 'Auriga', nameNorm: 'auriga' });
    expect(store.getEmployee('emp-1')?.name).toBe('Auriga');

    db.close();
  });

  it('does not surface agent-only profile columns on a human employee', async () => {
    const db = openSqlite(await freshFile());
    migrate(db);
    db.exec(`INSERT INTO organizations (id, name, scale_tier, code, employee_seq, created_at)
      VALUES ('org-bay', 'Bay', 'single', 'bay', 0, '${TS}');`);

    const store = new SqliteRosterStore(db);
    store.putEmployee({
      format: 'zeus-employee',
      version: 1,
      id: 'emp-human',
      organizationId: 'org-bay',
      staffId: 'bay1',
      name: 'Michael',
      nameNorm: 'michael',
      type: 'human',
      authority: { org: 'owner' },
      status: 'active',
      profile: { role: 'owner' },
      createdAt: TS,
      updatedAt: TS,
    });

    // The profile row still carries the agent-only NOT NULL defaults
    // (skills_json '[]', concurrency 2); a human must not read them back or
    // every human update would be refused by validateProfile.
    const human = store.getEmployee('emp-human');
    expect(human?.profile).toEqual({ role: 'owner' });
    expect(human?.profile?.skills).toBeUndefined();
    expect(human?.profile?.concurrency).toBeUndefined();
    db.close();
  });
});
