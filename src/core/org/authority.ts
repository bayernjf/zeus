/**
 * Review authority and escalation (design-org-model-phase3 §4). Pure functions
 * with no I/O: they decide who may review a card/task and who a decision
 * escalates to, given the reviewer, the task's executor and the org roster.
 *
 * Review rules (§4.1):
 *  - org `owner` / `admin`: any card in the org;
 *  - team `lead`: only cards executed by a member of their own team;
 *  - `member` / no authority: never reviews.
 *
 * Escalation (§4.2): a decision beyond an executor's ceiling must be settled by
 * the first org owner/admin on the executor's `reportTo` chain; a chain that
 * never reaches one fails closed. This file ships the lookup; wiring the D3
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

/**
 * Decide whether `reviewer` may review the subject.
 */
export function reviewPermission(reviewer: Employee, subject: ReviewSubject): ReviewVerdict {
  if (reviewer.organizationId !== subject.organizationId) {
    return { allowed: false, reason: `reviewer ${reviewer.staffId} belongs to another organization` };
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
    if (isOrgDecider(cursor)) return cursor;
    if (seen.has(cursor.id)) return undefined;
    seen.add(cursor.id);
    cursor = cursor.reportTo ? byId.get(cursor.reportTo) : undefined;
  }
  return undefined;
}
