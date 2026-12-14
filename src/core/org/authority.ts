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
 * owner/admin. Returns undefined when the chain never reaches one (fail-closed);
 * a cycle (which the roster write path already forbids) also returns undefined.
 */
export function escalateForDecision(
  employee: Employee,
  employees: readonly Employee[],
): Employee | undefined {
  const byId = new Map(employees.map(e => [e.id, e]));
  const seen = new Set<string>([employee.id]);
  let cursor: Employee | undefined = employee.reportTo ? byId.get(employee.reportTo) : undefined;
  while (cursor) {
    if (seen.has(cursor.id)) return undefined;
    seen.add(cursor.id);
    if (isActive(cursor) && isOrgDecider(cursor)) return cursor;
    cursor = cursor.reportTo ? byId.get(cursor.reportTo) : undefined;
  }
  return undefined;
}
