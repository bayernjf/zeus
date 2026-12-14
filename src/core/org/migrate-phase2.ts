/**
 * Phase-2 2.6 data migration: upgrade the legacy org to the org → team →
 * employee model and create the production `bay` org. Idempotent — a second run
 * finds the orgs already coded and no-ops.
 *
 * Legacy shape (design-org-model-phase2.md §4.1):
 *   - one test org (no `code`) → `code=tst`; departments → teams; positions
 *     grouped by `agentId` (runtime) → agent employees (one per runtime);
 *   - a new `bay` org (`code=bay`) + one human `owner`.
 * Historical `org_tasks` are left untouched (`position_id` stays read-only);
 * only new tasks write `employee_id`.
 */
import type { OrgStore } from './store.js';
import type { RosterService } from './roster-service.js';

export interface Phase2MigrationResult {
  /** Org ids upgraded to `code=tst`. */
  upgradedOrgs: string[];
  teamsCreated: number;
  employeesCreated: number;
  bayCreated: boolean;
  bayOwnerCreated: boolean;
}

export interface Phase2MigrationDeps {
  orgs: OrgStore;
  roster: RosterService;
  now?: () => string;
}

const TEST_CODE = 'tst';
const PROD_CODE = 'bay';
const BAY_ORG_ID = 'org:bay';
const BAY_OWNER_NAME = 'owner';

export function migrateOrgModelPhase2(deps: Phase2MigrationDeps): Phase2MigrationResult {
  const now = deps.now ?? (() => new Date().toISOString());
  const result: Phase2MigrationResult = {
    upgradedOrgs: [],
    teamsCreated: 0,
    employeesCreated: 0,
    bayCreated: false,
    bayOwnerCreated: false,
  };

  // 1. Upgrade the single legacy org (the test org) and migrate its
  //    departments/positions into teams/employees. More than one uncoded org
  //    cannot be mapped: every one of them would take `code=tst`, breaking the
  //    global org-code (and therefore staffId) uniqueness invariant.
  const legacyOrgs = deps.orgs.listOrganizations().filter((org) => !org.code);
  if (legacyOrgs.length > 1) {
    throw new Error(
      `cannot migrate ${legacyOrgs.length} uncoded organizations: expected at most one legacy org`
    );
  }
  for (const org of legacyOrgs) {
    deps.orgs.putOrganization({ ...org, code: TEST_CODE });
    result.upgradedOrgs.push(org.id);

    const teamsByDepartment = new Map<string, string>();
    for (const department of deps.orgs.listDepartments(org.id)) {
      const team = deps.roster.createTeam({ organizationId: org.id, name: department.name });
      teamsByDepartment.set(department.id, team.id);
      result.teamsCreated += 1;
    }

    // One agent employee per distinct runtime (agentId); the employee runs on
    // that runtime and belongs to the team derived from its department.
    const byRuntime = new Map<string, string>();
    for (const position of deps.orgs.listPositions(org.id)) {
      if (!position.agentId || byRuntime.has(position.agentId)) continue;
      byRuntime.set(position.agentId, position.departmentId);
    }
    for (const [runtimeId, departmentId] of byRuntime) {
      const teamId = teamsByDepartment.get(departmentId);
      deps.roster.createEmployee({
        organizationId: org.id,
        name: runtimeId,
        type: 'agent',
        ...(teamId ? { teamId } : {}),
        profile: { runtimeId, skills: [], concurrency: 2 },
      });
      result.employeesCreated += 1;
    }
  }

  // 2. Ensure the production `bay` org and its single human owner.
  if (!deps.orgs.listOrganizations().some((org) => org.code === PROD_CODE)) {
    deps.orgs.putOrganization({
      format: 'zeus-organization',
      version: 1,
      id: BAY_ORG_ID,
      name: 'bay',
      scaleTier: 'small',
      code: PROD_CODE,
      createdAt: now(),
    });
    result.bayCreated = true;
  }
  const bay = deps.orgs.getOrganization(BAY_ORG_ID);
  if (bay && deps.roster.listEmployees(bay.id).length === 0) {
    deps.roster.createEmployee({
      organizationId: bay.id,
      name: BAY_OWNER_NAME,
      type: 'human',
      authority: { org: 'owner' },
    });
    result.bayOwnerCreated = true;
  }

  return result;
}
