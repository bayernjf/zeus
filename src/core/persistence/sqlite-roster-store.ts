/**
 * SQLite-backed roster store for the org → team → employee model
 * (design-org-model.md). Read paths are what the board needs now; the create/
 * update paths land with the org HTTP face (phase-2 §5) along with staffId
 * generation and uniqueness checks.
 */
import type { DatabaseSync } from 'node:sqlite';
import { withSavepoint } from './sqlite-db.js';
import type { PositionBudget } from '../org/types.js';
import type { RosterStore } from '../org/roster-store.js';
import type {
  Employee,
  EmployeeAuthority,
  EmployeeProfile,
  EmployeeStatus,
  EmployeeType,
  Team,
} from '../org/roster.js';

type Row = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

const parse = <T>(v: unknown): T | undefined => {
  if (typeof v !== 'string' || v === '') return undefined;
  try {
    return JSON.parse(v) as T;
  } catch {
    return undefined;
  }
};

function rowToTeam(row: Row): Team {
  const description = str(row.description);
  return {
    format: 'zeus-team',
    version: 1,
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    nameNorm: String(row.name_norm),
    ...(description !== undefined ? { description } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToProfile(
  row: Row | undefined,
  type: EmployeeType,
): EmployeeProfile | undefined {
  if (!row) return undefined;
  const role = str(row.role);
  const runtimeId = str(row.runtime_id);
  const systemPrompt = str(row.system_prompt);
  const model = str(row.model);
  const bio = str(row.bio);
  const allowedTools = parse<string[]>(row.allowed_tools_json);
  const blockedTools = parse<string[]>(row.blocked_tools_json);
  const credentialRefs = parse<string[]>(row.credential_refs_json);
  const budget = parse<PositionBudget>(row.budget_json);
  const contact = parse<{ email?: string; phone?: string }>(row.contact_json);
  const temperature = typeof row.temperature === 'number' ? row.temperature : undefined;
  const maxTokens = typeof row.max_tokens === 'number' ? row.max_tokens : undefined;
  // The profile row is shared by both employee types, and its agent-only columns
  // carry NOT NULL defaults (`skills_json '[]'`, `concurrency 2`). Reading them
  // back for a human would hand `validateProfile` fields a human may not carry,
  // making every human employee un-updatable — so agent-only settings are only
  // surfaced for agents.
  const agentOnly = type === 'agent';
  const skills = agentOnly ? parse<string[]>(row.skills_json) ?? [] : undefined;
  const concurrency = agentOnly && typeof row.concurrency === 'number' ? row.concurrency : undefined;
  return {
    ...(role !== undefined ? { role } : {}),
    ...(skills !== undefined ? { skills } : {}),
    ...(runtimeId !== undefined ? { runtimeId } : {}),
    ...(systemPrompt !== undefined ? { systemPrompt } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(allowedTools !== undefined ? { allowedTools } : {}),
    ...(blockedTools !== undefined ? { blockedTools } : {}),
    ...(credentialRefs !== undefined ? { credentialRefs } : {}),
    ...(budget !== undefined ? { budget } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(contact !== undefined ? { contact } : {}),
    ...(bio !== undefined ? { bio } : {}),
  };
}

function rowToEmployee(row: Row, profileRow: Row | undefined): Employee {
  const type = row.type as EmployeeType;
  const profile = rowToProfile(profileRow, type);
  const teamId = str(row.team_id);
  const authority = parse<EmployeeAuthority>(row.authority_json);
  const reportTo = str(row.report_to);
  return {
    format: 'zeus-employee',
    version: 1,
    id: String(row.id),
    organizationId: String(row.organization_id),
    ...(teamId !== undefined ? { teamId } : {}),
    staffId: String(row.staff_id),
    name: String(row.name),
    nameNorm: String(row.name_norm),
    type,
    ...(authority !== undefined ? { authority } : {}),
    ...(reportTo !== undefined ? { reportTo } : {}),
    status: (row.status as EmployeeStatus) ?? 'active',
    ...(profile !== undefined ? { profile } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteRosterStore implements RosterStore {
  constructor(private readonly db: DatabaseSync) {}

  listTeams(organizationId: string): Team[] {
    const rows = this.db
      .prepare('SELECT * FROM teams WHERE organization_id = ? ORDER BY name')
      .all(organizationId) as Row[];
    return rows.map(rowToTeam);
  }

  getTeam(id: string): Team | undefined {
    const row = this.db.prepare('SELECT * FROM teams WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToTeam(row) : undefined;
  }

  listEmployees(organizationId: string): Employee[] {
    const rows = this.db
      .prepare('SELECT id FROM employees WHERE organization_id = ? ORDER BY staff_id')
      .all(organizationId) as Row[];
    return rows
      .map((r) => this.getEmployee(String(r.id)))
      .filter((e): e is Employee => e !== undefined);
  }

  /** Every employee across orgs; the board uses this until it owns an org scope. */
  listAllEmployees(): Employee[] {
    const rows = this.db.prepare('SELECT id FROM employees ORDER BY staff_id').all() as Row[];
    return rows
      .map((r) => this.getEmployee(String(r.id)))
      .filter((e): e is Employee => e !== undefined);
  }

  getEmployee(id: string): Employee | undefined {
    const row = this.db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as Row | undefined;
    if (!row) return undefined;
    const profileRow = this.db
      .prepare('SELECT * FROM employee_profiles WHERE employee_id = ?')
      .get(id) as Row | undefined;
    return rowToEmployee(row, profileRow);
  }

  putTeam(team: Team): void {
    this.db
      .prepare(
        `INSERT INTO teams (id, organization_id, name, name_norm, description, created_at, updated_at)
         VALUES (@id, @organization_id, @name, @name_norm, @description, @created_at, @updated_at)
         ON CONFLICT(id) DO UPDATE SET
           name=@name, name_norm=@name_norm, description=@description, updated_at=@updated_at`,
      )
      .run({
        id: team.id,
        organization_id: team.organizationId,
        name: team.name,
        name_norm: team.nameNorm,
        description: team.description ?? null,
        created_at: team.createdAt,
        updated_at: team.updatedAt,
      });
  }

  putEmployee(employee: Employee): void {
    // C-3: the employees upsert and the profile write are one logical unit; a
    // failure partway through must not leave a row whose profile is stale. A
    // SAVEPOINT keeps it atomic and re-entrant (the migration holds its own
    // BEGIN IMMEDIATE, where a nested BEGIN would throw).
    withSavepoint(this.db, 'roster-employee', () => {
      this.db
        .prepare(
          `INSERT INTO employees (
             id, organization_id, team_id, staff_id, name, name_norm, type,
             authority_json, report_to, status, created_at, updated_at
           ) VALUES (
             @id, @organization_id, @team_id, @staff_id, @name, @name_norm, @type,
             @authority_json, @report_to, @status, @created_at, @updated_at
           )
           ON CONFLICT(id) DO UPDATE SET
             team_id=@team_id,
             name=@name, name_norm=@name_norm, type=@type, authority_json=@authority_json,
             report_to=@report_to, status=@status, updated_at=@updated_at`,
        )
        .run({
          id: employee.id,
          organization_id: employee.organizationId,
          team_id: employee.teamId ?? null,
          staff_id: employee.staffId,
          name: employee.name,
          name_norm: employee.nameNorm,
          type: employee.type,
          authority_json: JSON.stringify(employee.authority ?? {}),
          report_to: employee.reportTo ?? null,
          status: employee.status,
          created_at: employee.createdAt,
          updated_at: employee.updatedAt,
        });
      this.putProfile(employee.id, employee.profile, employee.updatedAt);
    });
  }

  private putProfile(employeeId: string, profile: EmployeeProfile | undefined, updatedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO employee_profiles (
           employee_id, role, skills_json, runtime_id, system_prompt, model,
           temperature, max_tokens, allowed_tools_json, blocked_tools_json,
           credential_refs_json, budget_json, concurrency, contact_json, bio, updated_at
         ) VALUES (
           @employee_id, @role, @skills_json, @runtime_id, @system_prompt, @model,
           @temperature, @max_tokens, @allowed_tools_json, @blocked_tools_json,
           @credential_refs_json, @budget_json, @concurrency, @contact_json, @bio, @updated_at
         )
         ON CONFLICT(employee_id) DO UPDATE SET
           role=@role, skills_json=@skills_json, runtime_id=@runtime_id,
           system_prompt=@system_prompt, model=@model, temperature=@temperature,
           max_tokens=@max_tokens, allowed_tools_json=@allowed_tools_json,
           blocked_tools_json=@blocked_tools_json, credential_refs_json=@credential_refs_json,
           budget_json=@budget_json, concurrency=@concurrency,
           contact_json=@contact_json, bio=@bio, updated_at=@updated_at`,
      )
      .run({
        employee_id: employeeId,
        role: profile?.role ?? null,
        skills_json: JSON.stringify(profile?.skills ?? []),
        runtime_id: profile?.runtimeId ?? null,
        system_prompt: profile?.systemPrompt ?? null,
        model: profile?.model ?? null,
        temperature: profile?.temperature ?? null,
        max_tokens: profile?.maxTokens ?? null,
        allowed_tools_json: profile?.allowedTools ? JSON.stringify(profile.allowedTools) : null,
        blocked_tools_json: profile?.blockedTools ? JSON.stringify(profile.blockedTools) : null,
        credential_refs_json: profile?.credentialRefs ? JSON.stringify(profile.credentialRefs) : null,
        budget_json: profile?.budget ? JSON.stringify(profile.budget) : null,
        concurrency: profile?.concurrency ?? 2,
        contact_json: profile?.contact ? JSON.stringify(profile.contact) : null,
        bio: profile?.bio ?? null,
        updated_at: updatedAt,
      });
  }

  nextStaffId(organizationId: string, orgCode: string): string {
    const row = this.db
      .prepare(
        `UPDATE organizations SET employee_seq = employee_seq + 1 WHERE id = ?
         RETURNING employee_seq`,
      )
      .get(organizationId) as { employee_seq: number } | undefined;
    if (!row) throw new Error(`organization not found: ${organizationId}`);
    return `${orgCode}${row.employee_seq}`;
  }
}
