/**
 * SQLite-backed roster store for the org → team → employee model
 * (design-org-model.md). Read paths are what the board needs now; the create/
 * update paths land with the org HTTP face (phase-2 §5) along with staffId
 * generation and uniqueness checks.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { PositionBudget } from '../org/types.js';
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

function rowToProfile(row: Row | undefined): EmployeeProfile | undefined {
  if (!row) return undefined;
  const role = str(row.role);
  const runtimeId = str(row.runtime_id);
  const systemPrompt = str(row.system_prompt);
  const model = str(row.model);
  const bio = str(row.bio);
  const skills = parse<string[]>(row.skills_json) ?? [];
  const allowedTools = parse<string[]>(row.allowed_tools_json);
  const blockedTools = parse<string[]>(row.blocked_tools_json);
  const budget = parse<PositionBudget>(row.budget_json);
  const contact = parse<{ email?: string; phone?: string }>(row.contact_json);
  const temperature = typeof row.temperature === 'number' ? row.temperature : undefined;
  const maxTokens = typeof row.max_tokens === 'number' ? row.max_tokens : undefined;
  const concurrency = typeof row.concurrency === 'number' ? row.concurrency : undefined;
  return {
    ...(role !== undefined ? { role } : {}),
    skills,
    ...(runtimeId !== undefined ? { runtimeId } : {}),
    ...(systemPrompt !== undefined ? { systemPrompt } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(allowedTools !== undefined ? { allowedTools } : {}),
    ...(blockedTools !== undefined ? { blockedTools } : {}),
    ...(budget !== undefined ? { budget } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(contact !== undefined ? { contact } : {}),
    ...(bio !== undefined ? { bio } : {}),
  };
}

function rowToEmployee(row: Row, profileRow: Row | undefined): Employee {
  const profile = rowToProfile(profileRow);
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
    type: row.type as EmployeeType,
    ...(authority !== undefined ? { authority } : {}),
    ...(reportTo !== undefined ? { reportTo } : {}),
    status: (row.status as EmployeeStatus) ?? 'active',
    ...(profile !== undefined ? { profile } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteRosterStore {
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
}
