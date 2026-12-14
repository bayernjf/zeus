import { describe, expect, it } from 'vitest';
import type { Employee } from './roster.js';
import {
  approvalAuthority,
  defaultReviewer,
  escalateForDecision,
  reviewPermission,
} from './authority.js';

function emp(overrides: Partial<Employee> & { id: string; staffId: string }): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    organizationId: 'org-1',
    name: overrides.staffId,
    nameNorm: overrides.staffId,
    type: 'human',
    status: 'active',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

const owner = emp({ id: 'e-owner', staffId: 'own1', authority: { org: 'owner' } });
const admin = emp({ id: 'e-admin', staffId: 'adm1', authority: { org: 'admin' } });
const leadA = emp({ id: 'e-lead-a', staffId: 'lda1', authority: { team: 'lead' }, teamId: 'team-a' });
const leadB = emp({ id: 'e-lead-b', staffId: 'ldb1', authority: { team: 'lead' }, teamId: 'team-b' });
const member = emp({ id: 'e-mem', staffId: 'mem1', teamId: 'team-a' });
const agentA = emp({ id: 'e-ag-a', staffId: 'aga1', type: 'agent', teamId: 'team-a', authority: { team: 'member' } });

describe('reviewPermission', () => {
  it('lets an org owner review any card in the org', () => {
    expect(reviewPermission(owner, { organizationId: 'org-1', executor: agentA })).toEqual({ allowed: true });
    expect(reviewPermission(owner, { organizationId: 'org-1' })).toEqual({ allowed: true });
  });

  it('lets an org admin review any card in the org', () => {
    expect(reviewPermission(admin, { organizationId: 'org-1', executor: agentA })).toEqual({ allowed: true });
  });

  it('lets a team lead review a card executed by their own team', () => {
    expect(reviewPermission(leadA, { organizationId: 'org-1', executor: agentA })).toEqual({ allowed: true });
  });

  it('refuses a team lead reviewing another team\'s card', () => {
    const verdict = reviewPermission(leadB, { organizationId: 'org-1', executor: agentA });
    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toContain('own team');
  });

  it('refuses a member or authority-less reviewer', () => {
    const verdict = reviewPermission(member, { organizationId: 'org-1', executor: agentA });
    expect(verdict.allowed).toBe(false);
  });

  it('refuses a disabled owner: authority follows the active roster', () => {
    const disabled = emp({ id: 'e-off', staffId: 'off1', authority: { org: 'owner' }, status: 'disabled' });
    const verdict = reviewPermission(disabled, { organizationId: 'org-1', executor: agentA });
    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toContain('disabled');
  });

  it('refuses a reviewer from another organization', () => {
    const outsider = emp({ id: 'e-out', staffId: 'out1', authority: { org: 'owner' }, organizationId: 'org-2' });
    const verdict = reviewPermission(outsider, { organizationId: 'org-1', executor: agentA });
    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toContain('another organization');
  });
});

describe('escalateForDecision', () => {
  it('walks reportTo upward to the first owner/admin', () => {
    const agent = emp({ id: 'e-ag', staffId: 'agz1', type: 'agent', reportTo: leadA.id });
    const lead = { ...leadA, reportTo: owner.id };
    const employees = [owner, lead, agent];
    expect(escalateForDecision(agent, employees)?.staffId).toBe('own1');
  });

  it('returns an admin found on the chain', () => {
    const agent = emp({ id: 'e-ag', staffId: 'agw1', type: 'agent', reportTo: admin.id });
    expect(escalateForDecision(agent, [admin, agent])?.staffId).toBe('adm1');
  });

  it('returns undefined when the chain never reaches an owner/admin', () => {
    const agent = emp({ id: 'e-ag', staffId: 'agv1', type: 'agent', reportTo: member.id });
    expect(escalateForDecision(agent, [member, agent])).toBeUndefined();
  });

  it('skips a disabled owner instead of escalating to it', () => {
    const off = emp({ id: 'e-off', staffId: 'off1', authority: { org: 'owner' }, status: 'disabled' });
    expect(escalateForDecision(agentA, [agentA, off])).toBeUndefined();
  });

  it('returns undefined on a cycle', () => {
    const a = emp({ id: 'e-a', staffId: 'a', reportTo: 'e-b' });
    const b = emp({ id: 'e-b', staffId: 'b', reportTo: 'e-a' });
    expect(escalateForDecision(a, [a, b])).toBeUndefined();
  });
});

describe('defaultReviewer', () => {
  it('returns the unique active owner/admin', () => {
    expect(defaultReviewer([owner, member, agentA])?.staffId).toBe('own1');
    expect(defaultReviewer([admin, member])?.staffId).toBe('adm1');
  });

  it('returns undefined when the org has no owner/admin', () => {
    expect(defaultReviewer([member, agentA])).toBeUndefined();
  });

  it('returns undefined when several owner/admin exist (no guessing)', () => {
    expect(defaultReviewer([owner, admin])).toBeUndefined();
  });

  it('ignores a disabled owner', () => {
    const off = emp({ id: 'e-off', staffId: 'off1', authority: { org: 'owner' }, status: 'disabled' });
    expect(defaultReviewer([off, member])).toBeUndefined();
  });
});

describe('approvalAuthority', () => {
  it('lets any approver settle a decision at or below the executor ceiling', () => {
    expect(approvalAuthority(agentA, 'D2', 'anyone', [owner, agentA])).toEqual({ allowed: true });
  });

  it('requires the escalated owner above the ceiling (staffId or internal id)', () => {
    expect(approvalAuthority(agentA, 'D3', 'own1', [owner, agentA])).toEqual({ allowed: true });
    expect(approvalAuthority(agentA, 'D3', 'e-owner', [owner, agentA])).toEqual({ allowed: true });
  });

  it('refuses a different approver above the ceiling', () => {
    const verdict = approvalAuthority(agentA, 'D3', 'mem1', [owner, member, agentA]);
    expect(verdict.allowed).toBe(false);
    if (!verdict.allowed) expect(verdict.reason).toContain('must be approved by own1');
  });

  it('fails closed when no owner/admin is reachable', () => {
    expect(approvalAuthority(agentA, 'D3', 'own1', [member, agentA]).allowed).toBe(false);
  });
});

describe('escalateForDecision without reportTo', () => {
  it('treats a missing reportTo as reporting to the org owner', () => {
    expect(escalateForDecision(agentA, [owner, agentA])?.staffId).toBe('own1');
  });

  it('does not guess when the org has several owner/admin', () => {
    expect(escalateForDecision(agentA, [owner, admin, agentA])).toBeUndefined();
  });
});
