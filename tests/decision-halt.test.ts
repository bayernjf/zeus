import { describe, expect, it } from 'vitest';
import {
  DecisionAuditChain,
  DecisionService,
  Ed25519MemorySigner,
  MemoryDecisionStore,
  MemoryPolicyStore,
  ValidationError,
  actionResumesRun,
  classifyHalt,
  previewContent,
  validateHaltResolution,
  validateHaltRaiseRequest,
  verdictForAction,
} from '../src/core/index.js';
import { DEFAULT_POLICY_V1 } from '../src/core/grading/default-policy.js';
import type { HaltResolution } from '../src/core/index.js';

function harnessed() {
  const now = { t: '2026-12-08T00:00:00.000Z' };
  const signer = new Ed25519MemorySigner('halt-test');
  const audit = new DecisionAuditChain(signer, () => now.t);
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  const recordStore = new MemoryDecisionStore();
  const service = new DecisionService({
    policyStore,
    recordStore,
    audit,
    clock: () => now.t,
    idGen: (() => {
      let n = 0;
      return () => `halt_${(++n).toString(36)}`;
    })(),
  });
  return { service, audit, recordStore, now };
}

const raise = {
  runId: 'run-1',
  dagId: 'dag-flow',
  nodeId: 'gate',
  attempt: 1,
  reason: 'gate: quality below bar',
  content: 'draft text',
};

describe('halt classification and preview', () => {
  it('derives the kind from the reason prefix', () => {
    expect(classifyHalt('human: needs a look')).toBe('human');
    expect(classifyHalt('dangerous-tool: rm -rf')).toBe('tool');
    expect(classifyHalt('degraded: poll window closed')).toBe('degraded');
    expect(classifyHalt('gate: too short')).toBe('gate');
    expect(classifyHalt(null)).toBe('gate');
  });

  it('truncates long content and says so', () => {
    const short = previewContent('abc');
    expect(short).toEqual({ preview: 'abc', truncated: false });
    const long = previewContent('x'.repeat(1300));
    expect(long.truncated).toBe(true);
    expect(long.preview).toHaveLength(1200);
    expect(previewContent(null)).toEqual({ preview: null, truncated: false });
  });

  it('maps four actions onto the coarse verdict axis', () => {
    expect(verdictForAction('approve')).toBe('approve');
    expect(verdictForAction('edit')).toBe('approve');
    expect(verdictForAction('reject')).toBe('reject');
    expect(verdictForAction('scrap')).toBe('reject');
    expect(actionResumesRun('edit')).toBe(true);
    expect(actionResumesRun('scrap')).toBe(false);
  });

  it('validates raise and resolve requests', () => {
    expect(validateHaltRaiseRequest(raise)).toEqual([]);
    expect(validateHaltRaiseRequest({ dagId: 'x' })).toContain('halt.runId: expected a non-empty string');
    expect(validateHaltRaiseRequest({ ...raise, kind: 'nope' })[0]).toContain('halt.kind');
    expect(validateHaltResolution({ action: 'edit', approver: 'owner' })).toContain(
      'resolution.editedContent: required and non-empty when action is edit',
    );
    expect(validateHaltResolution({ action: 'approve', approver: 'owner', editedContent: 'x' })).toContain(
      'resolution.editedContent: only valid when action is edit',
    );
    expect(validateHaltResolution({ action: 'approve', approver: 'owner' })).toEqual([]);
  });
});

describe('createHalt', () => {
  it('parks the run in the shared queue without inventing a grade', async () => {
    const h = harnessed();
    const record = await h.service.createHalt({ ...raise, requester: 'scheduler' });

    expect(record.kind).toBe('halt');
    expect(record.halt).toMatchObject({ kind: 'gate', runId: 'run-1', dagId: 'dag-flow', nodeId: 'gate' });
    expect(record.status).toBe('blocked');
    expect(record.mode).toBe('human-led');
    expect(record.approvals).toEqual([]);
    // No policy grade applies, and none was fabricated into a band.
    expect(record.gradeReason).toContain('no policy grade applies');
    // An unattended halt must not auto-reject the run.
    expect(record.timeoutAt).toBeUndefined();
    expect(h.audit.list()[0]?.payload.kind).toBe('decision.halt.raised');
    expect(h.audit.list()[0]?.payload.data).toMatchObject({ haltKind: 'gate', runId: 'run-1' });
  });

  it('respects an explicit kind over the reason prefix', async () => {
    const h = harnessed();
    const record = await h.service.createHalt({ ...raise, kind: 'human', reason: 'gate: x' });
    expect(record.halt?.kind).toBe('human');
  });

  it('stores a truncated preview instead of the whole document', async () => {
    const h = harnessed();
    const record = await h.service.createHalt({ ...raise, content: 'y'.repeat(2000) });
    expect(record.halt?.preview).toHaveLength(1200);
    expect(record.halt?.previewTruncated).toBe(true);
  });

  it('replays the same record for a repeated idempotency key', async () => {
    const h = harnessed();
    const first = await h.service.createHalt({ ...raise, idempotencyKey: 'k1' });
    const second = await h.service.createHalt({ ...raise, idempotencyKey: 'k1' });
    expect(second.id).toBe(first.id);
    expect(h.audit.list()).toHaveLength(1);
  });

  it('rejects a malformed raise request', async () => {
    const h = harnessed();
    await expect(h.service.createHalt({ dagId: 'x' } as never)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('resolveHalt', () => {
  const cases: Array<{ action: HaltResolution['action']; status: string; verdict: string }> = [
    { action: 'approve', status: 'decided', verdict: 'approve' },
    { action: 'edit', status: 'decided', verdict: 'approve' },
    { action: 'reject', status: 'rejected', verdict: 'reject' },
    { action: 'scrap', status: 'rejected', verdict: 'reject' },
  ];

  for (const { action, status, verdict } of cases) {
    it(`settles with ${action}`, async () => {
      const h = harnessed();
      const record = await h.service.createHalt(raise);
      const resolved = await h.service.resolveHalt(record.id, {
        action,
        approver: 'owner',
        comment: 'looked at it',
        ...(action === 'edit' ? { editedContent: 'fixed draft' } : {}),
      });

      expect(resolved.status).toBe(status);
      expect(resolved.result?.outcome).toBe(action === 'approve' || action === 'edit' ? 'approved' : 'rejected');
      const approval = resolved.approvals[0]!;
      expect(approval.verdict).toBe(verdict);
      expect(approval.haltAction).toBe(action);
      if (action === 'edit') expect(approval.editedContent).toBe('fixed draft');
      else expect(approval.editedContent).toBeUndefined();

      const kinds = h.audit.list().map(e => e.payload.kind);
      expect(kinds).toEqual(['decision.halt.raised', 'decision.halt.resolved']);
      expect(h.audit.list()[1]?.payload.data).toMatchObject({ action, verdict });
    });
  }

  it('refuses to settle a graded decision through the halt path', async () => {
    const h = harnessed();
    const graded = await h.service.createDecision({
      intent: 'refund',
      domain: 'commerce',
      impact: 'org',
      reversibility: 'hard',
      amount: { value: 5000, currency: 'CNY' },
    });
    await expect(
      h.service.resolveHalt(graded.id, { action: 'approve', approver: 'owner' }),
    ).rejects.toThrow(/graded decision/);
  });

  it('refuses a second settlement', async () => {
    const h = harnessed();
    const record = await h.service.createHalt(raise);
    await h.service.resolveHalt(record.id, { action: 'approve', approver: 'owner' });
    await expect(
      h.service.resolveHalt(record.id, { action: 'scrap', approver: 'owner' }),
    ).rejects.toThrow(/cannot be resolved again/);
  });

  it('refuses edit without replacement content', async () => {
    const h = harnessed();
    const record = await h.service.createHalt(raise);
    await expect(
      h.service.resolveHalt(record.id, { action: 'edit', approver: 'owner' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('halt queue', () => {
  it('lists only halt records, not graded ones sharing the blocked status', async () => {
    const h = harnessed();
    const halt = await h.service.createHalt(raise);
    await h.service.createDecision({
      intent: 'refund',
      domain: 'commerce',
      impact: 'org',
      reversibility: 'hard',
      amount: { value: 5000, currency: 'CNY' },
    });

    const listed = await h.service.listHalts();
    expect(listed.map(r => r.id)).toEqual([halt.id]);
  });

  it('does not sweep an unattended halt into a timeout', async () => {
    const h = harnessed();
    const record = await h.service.createHalt(raise);
    h.now.t = '2027-06-01T00:00:00.000Z';
    const swept = await h.service.sweepTimeouts();
    expect(swept).toEqual([]);
    expect((await h.service.get(record.id))?.status).toBe('blocked');
  });
});
