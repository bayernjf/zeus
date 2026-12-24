/**
 * Org roster v1: the org → team → employee model (design-org-model.md §3–§5).
 * Pure types, constants and normalization; no I/O and no framework types.
 *
 * employee is the only actor (agent | human, peer); profile is the employee's
 * 1:1 settings; role is a business title inside profile; authority is the
 * management permission; reportTo is the reporting tree.
 */
import type { Grade } from '../types.js';
import type { PositionBudget } from './types.js';

/** Who the employee is: a digital employee or a real person. */
export type EmployeeType = 'agent' | 'human';

/** org-scoped management permission. `owner` is unique per org. */
export type OrgAuthority = 'owner' | 'admin';

/** team-scoped role within the employee's single team. */
export type TeamAuthority = 'lead' | 'member';

export type EmployeeStatus = 'active' | 'disabled';

export interface EmployeeAuthority {
  org?: OrgAuthority;
  team?: TeamAuthority;
}

/** agent concurrency bounds (design-org-model.md §8). Upper bound is tunable. */
export const DEFAULT_AGENT_CONCURRENCY = 2;
export const AGENT_CONCURRENCY_MIN = 1;
export const AGENT_CONCURRENCY_MAX = 5;

export interface Team {
  format: 'zeus-team';
  version: 1;
  id: string;
  organizationId: string;
  name: string;
  /** Storage key derived from `name` (trim + casefold + NFC); org-scoped unique. */
  nameNorm: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * The employee's 1:1 settings. `role` is shared by agent and human; the rest
 * of the agent fields never apply to a human, and `contact`/`bio` are human
 * only. See design-org-model.md §5.1 for the field-by-field ownership.
 */
export interface EmployeeProfile {
  role?: string;
  /**
   * agent only: skill ids, resolved later against the skill registry. Phase 2
   * stores `[]` here on purpose (registry is deferred); an empty array means
   * "no declared skills", never "skills unknown".
   */
  skills?: string[];
  /** agent only: the Agent Harness this digital employee runs on. */
  runtimeId?: string;
  /** agent only. */
  systemPrompt?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** agent only: tool policy (narrows, never widens). */
  allowedTools?: string[];
  blockedTools?: string[];
  /**
   * agent only: opaque credential references resolvable at call time (mirrors
   * Position.credentialRefs, e.g. 'agent-world:service-token'). Never secret
   * values; secrets stay behind the SecretBackend. Absent/empty grants nothing.
   */
  credentialRefs?: string[];
  /** agent only: per-run cost ceiling. */
  budget?: PositionBudget;
  /** agent only: concurrent cards; default 2, range 1–5. */
  concurrency?: number;
  /** human only. */
  contact?: { email?: string; phone?: string };
  /** human only. */
  bio?: string;
}

export interface Employee {
  format: 'zeus-employee';
  version: 1;
  id: string;
  organizationId: string;
  /** Single team membership (design-org-model.md §2). */
  teamId?: string;
  /** `<orgCode><seq>`, org-scoped unique, immutable once issued. */
  staffId: string;
  name: string;
  /** Storage key derived from `name`; org-scoped unique across agent+human. */
  nameNorm: string;
  type: EmployeeType;
  authority?: EmployeeAuthority;
  /** Reporting tree edge; null/absent = reports to the org owner. */
  reportTo?: string;
  status: EmployeeStatus;
  /** 1:1 settings; stored on the sibling employee_profiles row. */
  profile?: EmployeeProfile;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTeamInput {
  id?: string;
  organizationId: string;
  name: string;
  description?: string;
}

export interface UpdateTeamInput {
  name?: string;
  description?: string;
}

export interface CreateEmployeeInput {
  id?: string;
  organizationId: string;
  teamId?: string;
  name: string;
  type: EmployeeType;
  authority?: EmployeeAuthority;
  reportTo?: string;
  profile?: EmployeeProfile;
}

export interface UpdateEmployeeInput {
  name?: string;
  teamId?: string;
  /** null clears both org/team authority; an empty object is normalized away. */
  authority?: EmployeeAuthority | null;
  reportTo?: string | null;
  status?: EmployeeStatus;
  profile?: EmployeeProfile;
}

/**
 * The org-scoped uniqueness key for names: trim + Unicode casefold + NFC
 * normalization. Two names that differ only by case, width or diacritics are
 * the same name (design-org-model.md §4.1).
 */
export function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase('en-US').normalize('NFC');
}

/** orgCode is a fixed 3-letter prefix, globally unique (design-org-model.md §4.2). */
export function isValidOrgCode(code: string): boolean {
  return /^[a-z]{3}$/.test(code);
}

/**
 * Fail-closed decision scope for an employee (design-org-model.md §6 权限合成,
 * design-org-model-phase2.md §6). Authority only raises the ceiling — it never
 * lowers the baseline an agent needs to run its own card: a verified,
 * worktree-safe apollo write run grades D2 (execution/apollo/authority.ts), and
 * every active agent employee runs inside an isolated task worktree. So:
 *   - org `owner` / `admin` → D3 (may also settle external/irreversible runs);
 *   - everyone else (team `lead`, `member`, no authority) → D2.
 * The profile tool policy and the adapter's own capability still narrow what
 * the run can do; this only answers "how far may it decide on its own".
 */
export function decisionScopeForEmployee(employee: Employee): Grade {
  const org = employee.authority?.org;
  if (org === 'owner' || org === 'admin') return 'D3';
  return 'D2';
}
