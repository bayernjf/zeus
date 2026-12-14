/**
 * Review authority and escalation (design-org-model-phase3 §4). Pure functions
 * with no I/O: they decide who may review a card/task and who a decision
 * escalates to, given the reviewer, the task's executor and the org roster.
 *
 * Review rules (§4.1):
 *  - org `owner` / `admin`: any card in the org;
 *  - team `lead`: only cards executed by a member of their own team;
 *  - `member` / no authority: never reviews;
 *  - a disabled employee never reviews, whatever its former seat.
 *
 * Escalation (§4.2): a decision beyond an executor's ceiling must be settled by
 * the first active org owner/admin on the executor's `reportTo` chain; a chain
 * that never reaches one fails closed. This file ships the lookup; wiring the D3
 * grade-guard path through it is a separate slice.
 */
import type { Employee } from './roster.js';
import { decisionScopeForEmployee } from './roster.js';
import type { Grade } from '../types.js';

export type ReviewVerdict =
  | { allowed: true }
  | { allowed: false; reason: string };

export type ReviewSubject = {
  organizationId: string;
  /** The card/task's executor (agent employee), if any. */
  executor?: Employee | undefined;
};

const isOrgDecider = (employee: Employee): boolean =>
  employee.authority?.org === 'owner' || employee.authority?.org === 'admin';

const isActive = (employee: Employee): boolean => employee.status === 'active';

/**
 * Decide whether `reviewer` may review the subject. A disabled employee loses
 * every review right, including an owner/admin seat: authority follows the
 * active roster, not a stale record.
 */
export function reviewPermission(reviewer: Employee, subject: ReviewSubject): ReviewVerdict {
  if (reviewer.organizationId !== subject.organizationId) {
    return { allowed: false, reason: `reviewer ${reviewer.staffId} belongs to another organization` };
  }
  if (!isActive(reviewer)) {
    return { allowed: false, reason: `reviewer ${reviewer.staffId} is disabled and may not review` };
  }
  if (isOrgDecider(reviewer)) {
    return { allowed: true };
  }
  if (reviewer.authority?.team === 'lead') {
    const executor = subject.executor;
    if (executor && executor.teamId === reviewer.teamId) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `team lead ${reviewer.staffId} may only review cards executed by their own team`,
    };
  }
  return {
    allowed: false,
    reason: `employee ${reviewer.staffId} is not authorized to review (org owner/admin or team lead required)`,
  };
}

/**
 * Single-operator default for the review path: the org's unique active
 * owner/admin, if it has exactly one. Returns undefined when the org has none
 * or several — callers must then keep the legacy open path rather than guess
 * which person is operating.
 */
export function defaultReviewer(employees: readonly Employee[]): Employee | undefined {
  const deciders = employees.filter(employee => isActive(employee) && isOrgDecider(employee));
  return deciders.length === 1 ? deciders[0] : undefined;
}

/**
 * Walk `employee.reportTo` upward to the first employee whose org authority is
 * owner/admin. An employee with no `reportTo` reports to the org owner
 * (roster.ts, `Employee.reportTo`), so that case resolves to the org's unique
 * active owner/admin. A chain that ends at a non-owner fails closed, as does a
 * cycle (which the roster write path already forbids).
 */
export function escalateForDecision(
  employee: Employee,
  employees: readonly Employee[],
): Employee | undefined {
  if (!employee.reportTo) {
    const owner = defaultReviewer(employees.filter(e => e.organizationId === employee.organizationId));
    return owner && owner.id !== employee.id ? owner : undefined;
  }
  const byId = new Map(employees.map(e => [e.id, e]));
  const seen = new Set<string>([employee.id]);
  let cursor: Employee | undefined = byId.get(employee.reportTo);
  while (cursor) {
    if (seen.has(cursor.id)) return undefined;
    seen.add(cursor.id);
    if (isActive(cursor) && isOrgDecider(cursor)) return cursor;
    cursor = cursor.reportTo ? byId.get(cursor.reportTo) : undefined;
  }
  return undefined;
}

const GRADE_ORDER: readonly Grade[] = ['D0', 'D1', 'D2', 'D3'];
const rank = (grade: Grade): number => GRADE_ORDER.indexOf(grade);

/**
 * Who may settle a decision the executor cannot settle itself (design-org-model
 * phase3 §4.2). A decision at or below the employee's own ceiling stays with the
 * normal single-operator approval; anything above it must be signed by the
 * owner/admin reached through `reportTo`, and fails closed when no such person
 * is reachable.
 */
export function approvalAuthority(
  employee: Employee,
  decisionGrade: Grade,
  approver: string,
  employees: readonly Employee[],
): ReviewVerdict {
  const ceiling = decisionScopeForEmployee(employee);
  if (rank(decisionGrade) <= rank(ceiling)) return { allowed: true };
  const escalated = escalateForDecision(employee, employees);
  if (!escalated) {
    return {
      allowed: false,
      reason: `decision grade ${decisionGrade} exceeds ${employee.staffId}'s ceiling ${ceiling} and no active owner/admin is reachable through reportTo`,
    };
  }
  const named = employees.find(e => e.staffId === approver) ?? employees.find(e => e.id === approver);
  if (!named || named.id !== escalated.id) {
    return {
      allowed: false,
      reason: `decision grade ${decisionGrade} exceeds ${employee.staffId}'s ceiling ${ceiling} and must be approved by ${escalated.staffId} (${escalated.name}), not "${approver}"`,
    };
  }
  return { allowed: true };
}
