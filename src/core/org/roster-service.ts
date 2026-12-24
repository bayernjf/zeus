/**
 * Roster service (phase-2 §5): the write/validation layer over the roster
 * store. Where OrgService owns organization/department/position/task, this owns
 * team/employee — the org → team → employee model's create/update surface and
 * its fail-closed validation (uniqueness, reportTo acyclicity, authority
 * legality, one-owner-per-org, concurrency bounds).
 *
 * staffId is generated here as `<orgCode><seq>`; the store advances the org's
 * `employee_seq` counter atomically. A missing org `code` fails closed: an org
 * must be coded before its employees can be issued staffIds (2.6 assigns codes
 * during initialization).
 */
import { normalizeName, AGENT_CONCURRENCY_MIN, AGENT_CONCURRENCY_MAX } from './roster.js';
import type { SkillLookup } from './skill-catalog.js';
import type {
  CreateEmployeeInput,
  CreateTeamInput,
  Employee,
  EmployeeAuthority,
  EmployeeProfile,
  EmployeeType,
  OrgAuthority,
  Team,
  TeamAuthority,
  UpdateEmployeeInput,
  UpdateTeamInput,
} from './roster.js';
import { ORG_ERROR_CODES as EC, OrgServiceError } from './types.js';
import type { Organization } from './types.js';
import type { OrgStore } from './store.js';
import type { RosterStore } from './roster-store.js';

export interface RosterServiceDeps {
  store: RosterStore;
  orgs: OrgStore;
  clock?: () => string;
  newId?: (prefix: string) => string;
  /**
   * Employee skill catalog (phase-3 §3). When wired, an agent profile's
   * `skills_json` ids are checked against the registry on every write; without
   * it, a non-empty skills list fails closed rather than persisting unverifiable
   * ids.
   */
  skills?: SkillLookup;
}

const VALID_TYPES: EmployeeType[] = ['agent', 'human'];
const VALID_ORG_AUTHORITIES: OrgAuthority[] = ['owner', 'admin'];
const VALID_TEAM_AUTHORITIES: TeamAuthority[] = ['lead', 'member'];

export class RosterService {
  private readonly store: RosterStore;
  private readonly orgs: OrgStore;
  private readonly clock: () => string;
  private readonly newId: (prefix: string) => string;
  private readonly skills: SkillLookup | undefined;

  constructor(deps: RosterServiceDeps) {
    this.store = deps.store;
    this.orgs = deps.orgs;
    this.clock = deps.clock ?? (() => new Date().toISOString());
    this.newId = deps.newId ?? ((prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
    this.skills = deps.skills;
  }

  // ── Teams ─────────────────────────────────────────────────────────────

  createTeam(input: CreateTeamInput): Team {
    const org = this.requireOrg(input.organizationId);
    const name = requireString(input.name, 'name');
    const nameNorm = normalizeName(name);
    this.assertTeamNameUnique(org.id, nameNorm);
    const id = input.id?.trim() || this.newId('team');
    // C-1: a create call must never silently overwrite an existing row (and
    // with it the team's organization) — reject the id instead.
    if (this.store.getTeam(id)) {
      throw new OrgServiceError(EC.TEAM_CONFLICT, `team already exists: ${id}`);
    }
    const now = this.clock();
    const team: Team = {
      format: 'zeus-team',
      version: 1,
      id,
      organizationId: org.id,
      name,
      nameNorm,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.store.putTeam(team);
    return this.store.getTeam(team.id)!;
  }

  updateTeam(id: string, patch: UpdateTeamInput): Team {
    const existing = this.store.getTeam(id);
    if (!existing) throw new OrgServiceError(EC.TEAM_NOT_FOUND, `team not found: ${id}`);
    const name = patch.name !== undefined ? requireString(patch.name, 'name') : existing.name;
    const nameNorm = normalizeName(name);
    if (nameNorm !== existing.nameNorm) this.assertTeamNameUnique(existing.organizationId, nameNorm, id);
    const description = patch.description === undefined ? existing.description : patch.description.trim() || undefined;
    const team: Team = {
      ...existing,
      name,
      nameNorm,
      ...(description ? { description } : {}),
      updatedAt: this.clock(),
    };
    if (!description) delete team.description;
    this.store.putTeam(team);
    return this.store.getTeam(id)!;
  }

  listTeams(organizationId: string): Team[] {
    this.requireOrg(organizationId);
    return this.store.listTeams(organizationId);
  }

  // ── Employees ─────────────────────────────────────────────────────────

  createEmployee(input: CreateEmployeeInput): Employee {
    const org = this.requireOrg(input.organizationId);
    const name = requireString(input.name, 'name');
    const type = input.type;
    if (!VALID_TYPES.includes(type)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid type: ${type} (expected agent or human)`);
    }
    const nameNorm = normalizeName(name);
    this.assertEmployeeNameUnique(org.id, nameNorm);
    const authority = this.validateAuthority(input.authority);
    if (authority?.org === 'owner') this.assertOwnerUnique(org.id, undefined);
    this.assertTeamValid(org.id, input.teamId);
    const profile = this.validateProfile(type, input.profile, input.teamId);

    const id = input.id?.trim() || this.newId('emp');
    // C-1: a create call must never silently overwrite an existing row —
    // reject a taken id instead of rewriting (and re-homing) it.
    if (this.store.getEmployee(id)) {
      throw new OrgServiceError(EC.EMPLOYEE_CONFLICT, `employee already exists: ${id}`);
    }
    this.assertReportToValid(org.id, id, input.reportTo, this.store.listEmployees(org.id));

    if (!org.code) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `organization ${org.id} has no code; assign a 3-letter code before creating employees`,
      );
    }
    const now = this.clock();
    const employee: Employee = {
      format: 'zeus-employee',
      version: 1,
      id,
      organizationId: org.id,
      ...(input.teamId ? { teamId: input.teamId } : {}),
      staffId: this.store.nextStaffId(org.id, org.code),
      name,
      nameNorm,
      type,
      ...(authority ? { authority } : {}),
      ...(input.reportTo ? { reportTo: input.reportTo } : {}),
      status: 'active',
      ...(profile ? { profile } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.store.putEmployee(employee);
    return this.store.getEmployee(employee.id)!;
  }

  updateEmployee(id: string, patch: UpdateEmployeeInput): Employee {
    const existing = this.store.getEmployee(id);
    if (!existing) throw new OrgServiceError(EC.EMPLOYEE_NOT_FOUND, `employee not found: ${id}`);
    const name = patch.name !== undefined ? requireString(patch.name, 'name') : existing.name;
    const nameNorm = normalizeName(name);
    if (nameNorm !== existing.nameNorm) this.assertEmployeeNameUnique(existing.organizationId, nameNorm, id);
    const authority = patch.authority === undefined ? existing.authority : this.validateAuthority(patch.authority);
    if (authority?.org === 'owner') this.assertOwnerUnique(existing.organizationId, id);
    const status = patch.status ?? existing.status;
    if (status !== 'active' && status !== 'disabled') {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid status: ${status}`);
    }
    const teamId = patch.teamId ?? existing.teamId;
    this.assertTeamValid(existing.organizationId, teamId);
    const mergedProfile =
      patch.profile === undefined ? existing.profile : { ...existing.profile, ...patch.profile };
    const profile = this.validateProfile(existing.type, mergedProfile, teamId);
    const reportTo = patch.reportTo === undefined ? existing.reportTo : patch.reportTo ?? undefined;

    // Acyclicity walk over the org's other employees; `selfId` is seeded so a
    // chain back to this row is caught without needing the row in the map.
    const others = this.store.listEmployees(existing.organizationId).filter(e => e.id !== id);
    this.assertReportToValid(existing.organizationId, id, reportTo, others);

    const employee: Employee = {
      ...existing,
      name,
      nameNorm,
      ...(teamId ? { teamId } : {}),
      ...(authority ? { authority } : {}),
      ...(reportTo ? { reportTo } : {}),
      status,
      ...(profile ? { profile } : {}),
      updatedAt: this.clock(),
    };
    if (!teamId) delete employee.teamId;
    if (!authority) delete employee.authority;
    if (!reportTo) delete employee.reportTo;
    this.store.putEmployee(employee);
    return this.store.getEmployee(id)!;
  }

  listEmployees(organizationId: string): Employee[] {
    this.requireOrg(organizationId);
    return this.store.listEmployees(organizationId);
  }

  getEmployee(id: string): Employee | undefined {
    return this.store.getEmployee(id);
  }

  // ── Validation ────────────────────────────────────────────────────────

  private requireOrg(organizationId: string): Organization {
    const org = this.orgs.getOrganization(organizationId);
    if (!org) throw new OrgServiceError(EC.ORGANIZATION_NOT_FOUND, `organization not found: ${organizationId}`);
    return org;
  }

  private assertTeamNameUnique(organizationId: string, nameNorm: string, excludeId?: string): void {
    const clash = this.store
      .listTeams(organizationId)
      .find(t => t.nameNorm === nameNorm && t.id !== excludeId);
    if (clash) throw new OrgServiceError(EC.TEAM_NAME_CONFLICT, `team name already exists in organization: ${nameNorm}`);
  }

  private assertEmployeeNameUnique(organizationId: string, nameNorm: string, excludeId?: string): void {
    const clash = this.store
      .listEmployees(organizationId)
      .find(e => e.nameNorm === nameNorm && e.id !== excludeId);
    if (clash) throw new OrgServiceError(EC.EMPLOYEE_NAME_CONFLICT, `employee name already exists in organization: ${nameNorm}`);
  }

  /**
   * C-4: a teamId on an employee must name a real team in the same
   * organization. An unknown id no longer writes silently (and, on update,
   * consumed a staffId sequence number); a team from another organization is
   * refused outright. No teamId (a human employee) is a no-op.
   */
  private assertTeamValid(organizationId: string, teamId: string | undefined): void {
    if (!teamId) return;
    const team = this.store.getTeam(teamId);
    if (!team) {
      throw new OrgServiceError(EC.TEAM_NOT_FOUND, `team not found: ${teamId}`);
    }
    if (team.organizationId !== organizationId) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        `team ${teamId} belongs to another organization and cannot be used in ${organizationId}`,
      );
    }
  }

  private validateAuthority(authority: EmployeeAuthority | null | undefined): EmployeeAuthority | undefined {
    if (authority === undefined || authority === null) return undefined;
    if (authority.org !== undefined && !VALID_ORG_AUTHORITIES.includes(authority.org)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid authority.org: ${authority.org}`);
    }
    if (authority.team !== undefined && !VALID_TEAM_AUTHORITIES.includes(authority.team)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, `invalid authority.team: ${authority.team}`);
    }
    if (authority.org === undefined && authority.team === undefined) return undefined;
    return authority;
  }

  private assertOwnerUnique(organizationId: string, excludeId: string | undefined): void {
    const clash = this.store
      .listEmployees(organizationId)
      .find(e => e.authority?.org === 'owner' && e.id !== excludeId);
    if (clash) throw new OrgServiceError(EC.OWNER_CONFLICT, `organization already has an owner: ${clash.staffId}`);
  }

  /**
   * Type-specific profile rules (design §5.1): an agent must carry a team and a
   * runtimeId (its harness) and a concurrency within 1–5; a human only carries
   * role/contact/bio. Extra agent-only fields on a human are refused.
   */
  private validateProfile(
    type: EmployeeType,
    profile: EmployeeProfile | undefined,
    teamId: string | undefined,
  ): EmployeeProfile | undefined {
    if (type === 'agent') {
      if (!teamId) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'agent employee requires a teamId');
      }
      if (!profile?.runtimeId?.trim()) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, 'agent employee requires profile.runtimeId');
      }
      const concurrency = profile.concurrency ?? 2;
      if (!Number.isInteger(concurrency) || concurrency < AGENT_CONCURRENCY_MIN || concurrency > AGENT_CONCURRENCY_MAX) {
        throw new OrgServiceError(
          EC.VALIDATION_FAILED,
          `profile.concurrency must be ${AGENT_CONCURRENCY_MIN}-${AGENT_CONCURRENCY_MAX}`,
        );
      }
      const skills = this.validateSkills(profile.skills);
      const credentialRefs = this.validateCredentialRefs(profile.credentialRefs);
      const normalized: EmployeeProfile = {
        ...profile,
        ...(skills !== undefined ? { skills } : {}),
      };
      if (credentialRefs !== undefined) normalized.credentialRefs = credentialRefs;
      else delete normalized.credentialRefs;
      return normalized;
    }
    // human
    const { runtimeId, skills, credentialRefs, systemPrompt, model, temperature, maxTokens, allowedTools, blockedTools, budget, concurrency, ...humanOnly } = profile ?? {};
    const illegal = [runtimeId, systemPrompt, model, temperature, maxTokens, allowedTools, blockedTools, budget, concurrency, credentialRefs].some(v => v !== undefined);
    if (illegal || (skills !== undefined && skills.length > 0)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'human employee profile may only carry role/contact/bio');
    }
    return Object.keys(humanOnly).length ? (humanOnly as EmployeeProfile) : undefined;
  }

  /**
   * `skills_json` contract (design-org-model-phase3 §3): every id must resolve
   * to an active entry in the employee skill catalog. An empty list is the
   * explicit "no declared skills"; a non-empty list without a wired catalog is
   * refused rather than persisted unverifiable.
   */
  private validateSkills(skills: unknown | undefined): string[] | undefined {
    if (skills === undefined) return undefined;
    if (!Array.isArray(skills)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'profile.skills must be an array of skill ids');
    }
    if (!skills.every((skill): skill is string => typeof skill === 'string')) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'profile.skills must be non-empty skill ids');
    }
    const trimmed = skills.map(skill => skill.trim());
    if (trimmed.some(skill => skill === '')) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'profile.skills must be non-empty skill ids');
    }
    const unique: string[] = [];
    for (const id of trimmed) {
      if (!unique.includes(id)) unique.push(id);
    }
    if (unique.length === 0) return [];
    if (!this.skills) {
      throw new OrgServiceError(
        EC.VALIDATION_FAILED,
        'profile.skills is set but no skill catalog is configured; scan a skills directory before assigning ids',
      );
    }
    for (const id of unique) {
      const spec = this.skills.get(id);
      if (!spec) {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `profile.skills references unknown skill "${id}"`);
      }
      if (spec.status !== 'active') {
        throw new OrgServiceError(EC.VALIDATION_FAILED, `profile.skills references deprecated skill "${id}"`);
      }
    }
    return unique;
  }

  /**
   * `credentialRefs` contract (agent only): opaque refs resolved by the
   * executor at call time, never secret values. Non-empty strings only,
   * deduplicated; an empty list is normalized away.
   */
  private validateCredentialRefs(refs: unknown | undefined): string[] | undefined {
    if (refs === undefined) return undefined;
    if (!Array.isArray(refs)) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'profile.credentialRefs must be an array of credential refs');
    }
    if (refs.some(ref => typeof ref !== 'string' || ref.trim() === '')) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'profile.credentialRefs must contain non-empty strings');
    }
    const unique = [...new Set((refs as string[]).map(ref => ref.trim()))];
    return unique.length ? unique : undefined;
  }

  private assertReportToValid(
    organizationId: string,
    selfId: string,
    reportTo: string | undefined,
    employees: Employee[],
  ): void {
    if (reportTo === undefined) return;
    if (reportTo === selfId) {
      throw new OrgServiceError(EC.REPORT_TO_CYCLE, 'employee cannot report to itself');
    }
    const byId = new Map(employees.map(e => [e.id, e]));
    const target = byId.get(reportTo);
    if (!target) throw new OrgServiceError(EC.VALIDATION_FAILED, `reportTo employee not found: ${reportTo}`);
    if (target.organizationId !== organizationId) {
      throw new OrgServiceError(EC.VALIDATION_FAILED, 'reportTo employee belongs to another organization');
    }
    const seen = new Set<string>([selfId]);
    let cursor: string | undefined = reportTo;
    while (cursor !== undefined) {
      if (seen.has(cursor)) {
        throw new OrgServiceError(EC.REPORT_TO_CYCLE, `reportTo would form a cycle at ${cursor}`);
      }
      seen.add(cursor);
      cursor = byId.get(cursor)?.reportTo;
    }
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new OrgServiceError(EC.VALIDATION_FAILED, `${field} is required`);
  }
  return value.trim();
}
