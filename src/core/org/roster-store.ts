/**
 * Roster write port (phase-2 §5). MemoryRosterStore is the volatile
 * implementation (test/demo); SqliteRosterStore satisfies the same contract.
 *
 * The store stays a dumb persistence surface: uniqueness, cycle and authority
 * validation live in RosterService, which builds the full Team/Employee objects
 * (id, nameNorm, staffId, timestamps) before calling `put*`.
 */
import type { Employee, Team } from './roster.js';

export interface RosterStore {
  listTeams(organizationId: string): Team[];
  getTeam(id: string): Team | undefined;
  putTeam(team: Team): void;

  listEmployees(organizationId: string): Employee[];
  getEmployee(id: string): Employee | undefined;
  putEmployee(employee: Employee): void;

  /** Allocate the next `<orgCode><seq>` staffId and advance the org counter. */
  nextStaffId(organizationId: string, orgCode: string): string;
}

export class MemoryRosterStore implements RosterStore {
  private readonly teams = new Map<string, Team>();
  private readonly employees = new Map<string, Employee>();
  private readonly staffSeq = new Map<string, number>();

  listTeams(organizationId: string): Team[] {
    return [...this.teams.values()]
      .filter(t => t.organizationId === organizationId)
      .map(t => structuredClone(t));
  }

  getTeam(id: string): Team | undefined {
    const team = this.teams.get(id);
    return team ? structuredClone(team) : undefined;
  }

  putTeam(team: Team): void {
    this.teams.set(team.id, structuredClone(team));
  }

  listEmployees(organizationId: string): Employee[] {
    return [...this.employees.values()]
      .filter(e => e.organizationId === organizationId)
      .map(e => structuredClone(e));
  }

  getEmployee(id: string): Employee | undefined {
    const employee = this.employees.get(id);
    return employee ? structuredClone(employee) : undefined;
  }

  putEmployee(employee: Employee): void {
    this.employees.set(employee.id, structuredClone(employee));
  }

  nextStaffId(organizationId: string, orgCode: string): string {
    const seq = (this.staffSeq.get(organizationId) ?? 0) + 1;
    this.staffSeq.set(organizationId, seq);
    return `${orgCode}${seq}`;
  }
}
