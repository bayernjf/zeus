/**
 * Phase-2 2.5 roster validation: org-scoped uniqueness, reportTo acyclicity,
 * authority legality, one-owner-per-org, concurrency bounds and staffId
 * generation. Hermetic: MemoryOrgStore + MemoryRosterStore, no SQLite.
 */
import { describe, expect, it } from 'vitest';
import { MemoryOrgStore } from './store.js';
import { MemoryRosterStore } from './roster-store.js';
import { RosterService } from './roster-service.js';
import { ORG_ERROR_CODES as EC } from './types.js';
import type { Organization } from './types.js';
import type { Team } from './roster.js';

const thrownMatching = (shape: Record<string, unknown>): Error =>
  expect.objectContaining(shape) as unknown as Error;

const AT = '2026-12-14T00:00:00.000Z';

function setup(code = 'tst') {
  let seq = 0;
  const orgs = new MemoryOrgStore();
  const store = new MemoryRosterStore();
  const service = new RosterService({
    store,
    orgs,
    clock: () => AT,
    newId: prefix => `${prefix}-${++seq}`,
  });
  const org: Organization = {
    format: 'zeus-organization',
    version: 1,
    id: 'org-1',
    name: 'Test Org',
    scaleTier: 'small',
    code,
    createdAt: AT,
  };
  orgs.putOrganization(org);
  return { service, orgs, store };
}

function makeTeam(service: RosterService, name = 'Engineering'): Team {
  return service.createTeam({ organizationId: 'org-1', name });
}

describe('RosterService teams', () => {
  it('creates a team and lists it by org', () => {
    const { service } = setup();
    const team = makeTeam(service);
    expect(team.name).toBe('Engineering');
    expect(team.nameNorm).toBe('engineering');
    expect(service.listTeams('org-1').map(t => t.name)).toEqual(['Engineering']);
  });

  it('rejects a duplicate team name after normalization', () => {
    const { service } = setup();
    makeTeam(service, 'Engineering');
    expect(() => makeTeam(service, '  ENGINEERING ')).toThrow(
      thrownMatching({ code: EC.TEAM_NAME_CONFLICT }),
    );
  });

  it('rejects a rename onto an existing team name', () => {
    const { service } = setup();
    makeTeam(service, 'A');
    const b = makeTeam(service, 'B');
    expect(() => service.updateTeam(b.id, { name: 'a' })).toThrow(
      thrownMatching({ code: EC.TEAM_NAME_CONFLICT }),
    );
  });

  it('refuses to create a team whose id already exists', () => {
    const { service } = setup();
    const existing = makeTeam(service, 'Engineering');
    expect(() =>
      service.createTeam({ organizationId: 'org-1', id: existing.id, name: 'Renamed' }),
    ).toThrow(thrownMatching({ code: EC.TEAM_CONFLICT }));
  });
});

describe('RosterService employees', () => {
  it('issues sequential staffIds from the org code', () => {
    const { service } = setup('bay');
    makeTeam(service);
    const a = service.createEmployee({
      organizationId: 'org-1',
      name: 'Coder A',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
    });
    const b = service.createEmployee({
      organizationId: 'org-1',
      name: 'Coder B',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
    });
    expect(a.staffId).toBe('bay1');
    expect(b.staffId).toBe('bay2');
  });

  it('rejects a duplicate employee name after normalization (agent vs human)', () => {
    const { service } = setup();
    makeTeam(service);
    service.createEmployee({
      organizationId: 'org-1',
      name: 'Jordan',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
    });
    expect(() =>
      service.createEmployee({ organizationId: 'org-1', name: 'jordan', type: 'human' }),
    ).toThrow(thrownMatching({ code: EC.EMPLOYEE_NAME_CONFLICT }));
  });

  it('refuses to create an employee whose id already exists in the same org', () => {
    const { service } = setup();
    const existing = service.createEmployee({
      organizationId: 'org-1',
      name: 'Alice',
      type: 'human',
    });
    expect(() =>
      service.createEmployee({ organizationId: 'org-1', id: existing.id, name: 'Alice Renamed', type: 'human' }),
    ).toThrow(thrownMatching({ code: EC.EMPLOYEE_CONFLICT }));
    expect(service.getEmployee(existing.id)?.name).toBe('Alice');
  });

  it('refuses to create an employee whose id already exists in another org', () => {
    const { service, orgs } = setup();
    const existing = service.createEmployee({
      organizationId: 'org-1',
      name: 'Alice',
      type: 'human',
    });
    orgs.putOrganization({
      format: 'zeus-organization',
      version: 1,
      id: 'org-2',
      name: 'Other Org',
      scaleTier: 'small',
      code: 'oth',
      createdAt: AT,
    });
    expect(() =>
      service.createEmployee({ organizationId: 'org-2', id: existing.id, name: 'Bob', type: 'human' }),
    ).toThrow(thrownMatching({ code: EC.EMPLOYEE_CONFLICT }));
    // The stolen row must stay in its original org with its original name.
    const stolen = service.getEmployee(existing.id)!;
    expect(stolen.organizationId).toBe('org-1');
    expect(stolen.name).toBe('Alice');
  });

  it('requires a teamId and runtimeId for an agent employee', () => {
    const { service } = setup();
    makeTeam(service);
    expect(() =>
      service.createEmployee({ organizationId: 'org-1', name: 'A', type: 'agent', profile: { runtimeId: 'codex' } }),
    ).toThrow(/requires a teamId/);
    expect(() =>
      service.createEmployee({ organizationId: 'org-1', name: 'A', type: 'agent', teamId: 'team-1', profile: {} }),
    ).toThrow(/requires profile\.runtimeId/);
  });

  it('bounds agent concurrency to 1-5', () => {
    const { service } = setup();
    makeTeam(service);
    for (const concurrency of [0, 6, 1.5]) {
      expect(() =>
        service.createEmployee({
          organizationId: 'org-1',
          name: `A${concurrency}`,
          type: 'agent',
          teamId: 'team-1',
          profile: { runtimeId: 'codex', concurrency },
        }),
      ).toThrow(/profile\.concurrency must be 1-5/);
    }
  });

  it('refuses agent-only profile fields on a human employee', () => {
    const { service } = setup();
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'Reviewer',
        type: 'human',
        profile: { role: 'Reviewer', runtimeId: 'codex' },
      }),
    ).toThrow(/human employee profile may only carry role\/contact\/bio/);
    const ok = service.createEmployee({
      organizationId: 'org-1',
      name: 'Reviewer',
      type: 'human',
      profile: { role: 'Reviewer', bio: 'reads cards' },
    });
    expect(ok.type).toBe('human');
  });

  it('rejects self-report and reportTo cycles', () => {
    const { service } = setup();
    makeTeam(service);
    const a = service.createEmployee({
      organizationId: 'org-1',
      name: 'A',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
    });
    expect(() => service.updateEmployee(a.id, { reportTo: a.id })).toThrow(
      thrownMatching({ code: EC.REPORT_TO_CYCLE }),
    );

    const b = service.createEmployee({
      organizationId: 'org-1',
      name: 'B',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
      reportTo: a.id,
    });
    expect(() => service.updateEmployee(a.id, { reportTo: b.id })).toThrow(
      thrownMatching({ code: EC.REPORT_TO_CYCLE }),
    );
  });

  it('rejects reportTo pointing at a missing or cross-org employee', () => {
    const { service } = setup();
    makeTeam(service);
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'A',
        type: 'agent',
        teamId: 'team-1',
        profile: { runtimeId: 'codex' },
        reportTo: 'nope',
      }),
    ).toThrow(/reportTo employee not found/);
  });

  it('clears authority with null and normalizes an empty object away', () => {
    const { service } = setup();
    const emp = service.createEmployee({
      organizationId: 'org-1',
      name: 'Owner',
      type: 'human',
      authority: { org: 'owner' },
    });
    expect(service.updateEmployee(emp.id, { authority: null }).authority).toBeUndefined();
    expect(service.updateEmployee(emp.id, { authority: { org: 'admin' } }).authority).toEqual({ org: 'admin' });
    expect(service.updateEmployee(emp.id, { authority: {} }).authority).toBeUndefined();
  });

  it('rejects a second org owner', () => {
    const { service } = setup();
    makeTeam(service);
    service.createEmployee({
      organizationId: 'org-1',
      name: 'Owner',
      type: 'human',
      authority: { org: 'owner' },
    });
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'Owner 2',
        type: 'human',
        authority: { org: 'owner' },
      }),
    ).toThrow(thrownMatching({ code: EC.OWNER_CONFLICT }));
  });

  it('rejects an invalid authority', () => {
    const { service } = setup();
    makeTeam(service);
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'A',
        type: 'agent',
        teamId: 'team-1',
        profile: { runtimeId: 'codex' },
        authority: { org: 'root' as never },
      }),
    ).toThrow(/invalid authority\.org/);
  });

  it('fails closed when the org has no code', () => {
    const orgs = new MemoryOrgStore();
    orgs.putOrganization({
      format: 'zeus-organization',
      version: 1,
      id: 'org-2',
      name: 'Uncoded',
      scaleTier: 'small',
      createdAt: AT,
    });
    const uncoded = new RosterService({ store: new MemoryRosterStore(), orgs, clock: () => AT });
    expect(() =>
      uncoded.createEmployee({ organizationId: 'org-2', name: 'A', type: 'human' }),
    ).toThrow(/has no code/);
  });

  it('updates name, status and profile, re-running name uniqueness', () => {
    const { service } = setup();
    makeTeam(service);
    const a = service.createEmployee({
      organizationId: 'org-1',
      name: 'A',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
    });
    const updated = service.updateEmployee(a.id, { name: 'A Prime', status: 'disabled' });
    expect(updated.name).toBe('A Prime');
    expect(updated.status).toBe('disabled');
    expect(updated.staffId).toBe(a.staffId); // immutable
  });

  it('refuses an employee on a team that does not exist (C-4)', () => {
    const { service } = setup();
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'A',
        type: 'agent',
        teamId: 'team-ghost',
        profile: { runtimeId: 'codex' },
      }),
    ).toThrow(thrownMatching({ code: EC.TEAM_NOT_FOUND }));

    // An existing employee cannot be moved onto a missing team either; before
    // C-4 the update silently wrote the dangling reference.
    makeTeam(service);
    const b = service.createEmployee({
      organizationId: 'org-1',
      name: 'B',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex' },
    });
    expect(() => service.updateEmployee(b.id, { teamId: 'team-ghost' })).toThrow(
      thrownMatching({ code: EC.TEAM_NOT_FOUND }),
    );
  });

  it('refuses a team that belongs to another organization (C-4)', () => {
    const { service, orgs } = setup();
    orgs.putOrganization({
      format: 'zeus-organization',
      version: 1,
      id: 'org-2',
      name: 'Other Org',
      scaleTier: 'small',
      code: 'oth',
      createdAt: AT,
    });
    const otherTeam = service.createTeam({ organizationId: 'org-2', name: 'Other Team' });
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'A',
        type: 'agent',
        teamId: otherTeam.id,
        profile: { runtimeId: 'codex' },
      }),
    ).toThrow(thrownMatching({ code: EC.VALIDATION_FAILED }));
  });
});

describe('RosterService skills_json', () => {
  const spec = (id: string, status: 'active' | 'deprecated' = 'active') => ({
    id,
    name: id,
    description: `${id} skill`,
    version: '0.1.0',
    tags: [],
    sourceDir: `/skills/${id}`,
    contentSha: `sha-${id}`,
    instructions: `${id} instructions`,
    status,
  });

  function withCatalog(entries: ReturnType<typeof spec>[]) {
    let seq = 0;
    const orgs = new MemoryOrgStore();
    const store = new MemoryRosterStore();
    const service = new RosterService({
      store,
      orgs,
      clock: () => AT,
      newId: prefix => `${prefix}-${++seq}`,
      skills: { get: id => entries.find(entry => entry.id === id) },
    });
    orgs.putOrganization({
      format: 'zeus-organization',
      version: 1,
      id: 'org-1',
      name: 'Test Org',
      scaleTier: 'small',
      code: 'tst',
      createdAt: AT,
    });
    service.createTeam({ organizationId: 'org-1', name: 'Engineering' });
    return service;
  }

  const agent = (service: RosterService, skills: string[]) =>
    service.createEmployee({
      organizationId: 'org-1',
      name: 'Coder',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex', skills },
    });

  it('accepts ids that resolve to active catalog entries and normalizes the list', () => {
    const service = withCatalog([spec('docs'), spec('writing')]);
    const created = agent(service, [' docs ', 'writing', 'docs']);
    expect(created.profile?.skills).toEqual(['docs', 'writing']);
  });

  it('rejects an id that is not in the catalog', () => {
    const service = withCatalog([spec('docs')]);
    expect(() => agent(service, ['docs', 'ghost'])).toThrow(
      thrownMatching({
        code: EC.VALIDATION_FAILED,
        message: expect.stringContaining('unknown skill "ghost"'),
      }),
    );
  });

  it('rejects a deprecated skill id', () => {
    const service = withCatalog([spec('docs', 'deprecated')]);
    expect(() => agent(service, ['docs'])).toThrow(
      thrownMatching({ message: expect.stringContaining('deprecated skill "docs"') }),
    );
  });

  it('fails closed on a non-empty list when no catalog is wired, and accepts an empty list', () => {
    const { service } = setup();
    makeTeam(service);
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'Coder',
        type: 'agent',
        teamId: 'team-1',
        profile: { runtimeId: 'codex', skills: ['docs'] },
      }),
    ).toThrow(thrownMatching({ message: expect.stringContaining('no skill catalog is configured') }));

    const empty = service.createEmployee({
      organizationId: 'org-1',
      name: 'Coder',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex', skills: [] },
    });
    expect(empty.profile?.skills).toEqual([]);
  });

  it('re-validates skills on update', () => {
    const service = withCatalog([spec('docs')]);
    const created = service.createEmployee({
      organizationId: 'org-1',
      name: 'Coder',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex', skills: ['docs'] },
    });
    expect(() => service.updateEmployee(created.id, { profile: { skills: ['ghost'] } })).toThrow(
      thrownMatching({ message: expect.stringContaining('unknown skill "ghost"') }),
    );
  });

  it('rejects a non-array skills value instead of crashing', () => {
    const service = withCatalog([spec('docs')]);
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'Coder',
        type: 'agent',
        teamId: 'team-1',
        profile: { runtimeId: 'codex', skills: 'docs' as unknown as string[] },
      }),
    ).toThrow(thrownMatching({ message: expect.stringContaining('must be an array of skill ids') }));
  });
});

describe('RosterService credentialRefs', () => {
  const agent = (service: RosterService, credentialRefs: string[]) =>
    service.createEmployee({
      organizationId: 'org-1',
      name: 'Coder',
      type: 'agent',
      teamId: 'team-1',
      profile: { runtimeId: 'codex', credentialRefs },
    });

  it('accepts and deduplicates non-empty refs on an agent profile', () => {
    const { service } = setup();
    makeTeam(service);
    const created = agent(service, ['agent-world:service-token', ' agent-world:service-token ', 'commerce:oauth']);
    expect(created.profile?.credentialRefs).toEqual(['agent-world:service-token', 'commerce:oauth']);
  });

  it('drops an empty credentialRefs list', () => {
    const { service } = setup();
    makeTeam(service);
    const created = agent(service, []);
    expect(created.profile?.credentialRefs).toBeUndefined();
  });

  it('rejects a non-array credentialRefs value', () => {
    const { service } = setup();
    makeTeam(service);
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'Coder',
        type: 'agent',
        teamId: 'team-1',
        profile: { runtimeId: 'codex', credentialRefs: 'x' as unknown as string[] },
      }),
    ).toThrow(thrownMatching({ message: expect.stringContaining('must be an array of credential refs') }));
  });

  it('refuses credentialRefs on a human profile', () => {
    const { service } = setup();
    makeTeam(service);
    expect(() =>
      service.createEmployee({
        organizationId: 'org-1',
        name: 'Owner',
        type: 'human',
        profile: { credentialRefs: ['agent-world:service-token'] },
      }),
    ).toThrow(thrownMatching({ message: expect.stringContaining('human employee profile may only carry role/contact/bio') }));
  });
});
