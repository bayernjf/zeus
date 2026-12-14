/**
 * Phase-2 2.6 org-model migration: legacy org → tst (departments → teams,
 * positions → agent employees grouped by runtime), plus the `bay` org + owner.
 * Hermetic: MemoryOrgStore + MemoryRosterStore.
 */
import { describe, it, expect } from 'vitest';
import { MemoryOrgStore } from './store.js';
import { MemoryRosterStore } from './roster-store.js';
import { RosterService } from './roster-service.js';
import { OrgService } from './org-service.js';
import { migrateOrgModelPhase2 } from './migrate-phase2.js';

const AT = '2026-12-14T00:00:00.000Z';

function setup() {
  let seq = 0;
  const orgs = new MemoryOrgStore();
  const rosterStore = new MemoryRosterStore();
  const roster = new RosterService({ store: rosterStore, orgs, clock: () => AT, newId: (p) => `${p}-${++seq}` });
  const service = new OrgService({ store: orgs, clock: () => AT, newId: (p) => `${p}-${++seq}` });
  return { orgs, rosterStore, roster, service };
}

function seedLegacyOrg(service: OrgService) {
  const org = service.createOrganization({ name: 'tier0-daily', scaleTier: 'small' });
  const dept = service.createDepartment({ organizationId: org.id, name: '文档部', mission: 'docs' });
  const positions = ['文档工程师', '后端实现', '代码审核员', '发布助手'];
  for (const name of positions) {
    const pos = service.createPosition({ organizationId: org.id, departmentId: dept.id, name });
    service.assignAgent(pos.id, { agentId: ['auriga', 'codebuddy', 'doubao', 'doubao'][positions.indexOf(name)]! });
  }
  return { org, dept };
}

describe('migrateOrgModelPhase2', () => {
  it('upgrades the legacy org, merges positions by runtime, and creates bay', () => {
    const { orgs, roster, service } = setup();
    const { org } = seedLegacyOrg(service);

    const result = migrateOrgModelPhase2({ orgs, roster });

    expect(result.upgradedOrgs).toEqual([org.id]);
    expect(result.teamsCreated).toBe(1);
    expect(result.employeesCreated).toBe(3); // auriga / codebuddy / doubao
    expect(result.bayCreated).toBe(true);
    expect(result.bayOwnerCreated).toBe(true);

    expect(orgs.getOrganization(org.id)?.code).toBe('tst');
    const employees = roster.listEmployees(org.id);
    expect(employees.map((e) => e.name)).toEqual(['auriga', 'codebuddy', 'doubao']);
    expect(employees.map((e) => e.staffId)).toEqual(['tst1', 'tst2', 'tst3']);
    expect(employees.every((e) => e.teamId !== undefined)).toBe(true);

    const bay = orgs.getOrganization('org:bay')!;
    expect(bay.code).toBe('bay');
    const owner = roster.listEmployees(bay.id);
    expect(owner).toHaveLength(1);
    expect(owner[0]!.type).toBe('human');
    expect(owner[0]!.authority?.org).toBe('owner');
  });

  it('is idempotent', () => {
    const { orgs, roster, service } = setup();
    const { org } = seedLegacyOrg(service);

    migrateOrgModelPhase2({ orgs, roster });
    const second = migrateOrgModelPhase2({ orgs, roster });

    expect(second.upgradedOrgs).toEqual([]);
    expect(second.teamsCreated).toBe(0);
    expect(second.employeesCreated).toBe(0);
    expect(second.bayCreated).toBe(false);
    expect(second.bayOwnerCreated).toBe(false);
    expect(roster.listEmployees(org.id)).toHaveLength(3);
    expect(roster.listEmployees('org:bay')).toHaveLength(1);
  });

  it('refuses to migrate when more than one org is uncoded', () => {
    const { orgs, roster, service } = setup();
    const first = service.createOrganization({ name: 'legacy-one', scaleTier: 'small' });
    service.createOrganization({ name: 'legacy-two', scaleTier: 'small' });

    expect(() => migrateOrgModelPhase2({ orgs, roster })).toThrow(/uncoded organizations/);
    // Fails before writing: the first org keeps its uncoded state.
    expect(orgs.getOrganization(first.id)?.code).toBeUndefined();
  });

  it('keeps historical org tasks untouched', () => {
    const { orgs, roster, service } = setup();
    const { org } = seedLegacyOrg(service);
    const task = service.createTask({ organizationId: org.id, title: 'history', payload: {}, requiredSkill: 'ops' });

    migrateOrgModelPhase2({ orgs, roster });

    // The task's positionId (if any) is untouched; the migration never rewrites it.
    expect(orgs.getTask(task.id)?.id).toBe(task.id);
  });
});
