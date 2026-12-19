import { describe, expect, it } from 'vitest';
import { Orchestrator } from '../src/core/orchestrator/orchestrator.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { ExecutionDelegationNonceLedger, issueExecutionDelegation } from '../src/delegation/execution-delegation.js';
import { DomainError } from '../src/util/domain-error.js';
import type { DispatchPort, FanOutRequest, TargetLookup } from '../src/core/orchestrator/types.js';
import type { DispatchResult } from '../src/dispatch/dispatcher.js';
import type { A2AEvent, Task } from '../src/a2a/types.js';

const T0 = new Date('2026-10-03T00:00:00.000Z');

function lookupFor(names: string[]): TargetLookup {
  return { findBySkill: () => names.map(name => ({ name })) };
}

function done(executor: string): DispatchResult {
  const task: Task = {
    kind: 'task', id: `${executor}-t`, contextId: 'ctx', status: { state: 'completed' },
    artifacts: [{ artifactId: 'a', name: 'r', parts: [{ kind: 'data', data: { stance: 'go' } }] }],
  };
  return { ok: true, task, events: [] as A2AEvent[], injectedHits: [] };
}

/** Recording port: asserts on how many outbound dispatches actually happened. */
function recordingPort() {
  const dispatchCalls: Array<{ executor: string; skill: string }> = [];
  const port: DispatchPort = {
    async dispatch(req) {
      dispatchCalls.push({ executor: req.executor!, skill: req.skill });
      return done(req.executor!);
    },
    async cancel() {},
  };
  return { port, dispatchCalls };
}

function harness(withAnchor = true) {
  const signer = new Ed25519MemorySigner('zeus-rsk-dev');
  const ledger = new ExecutionDelegationNonceLedger();
  const { port, dispatchCalls } = recordingPort();
  const refused: Array<{ executor: string; reason: string }> = [];
  const orchestrator = new Orchestrator(lookupFor(['pr-helper']), port, {
    now: () => T0,
    ...(withAnchor
      ? {
          executionDelegation: {
            verifier: signer.verifier(),
            ledger,
            acceptedKeyIds: [signer.keyId],
            now: () => T0,
          },
        }
      : {}),
    onExecutionDelegationRefused: entry => {
      refused.push({ executor: entry.executor, reason: entry.reason });
    },
  });
  return { signer, ledger, orchestrator, dispatchCalls, refused };
}

function executeRequest(delegation?: FanOutRequest['executionDelegation']): FanOutRequest {
  return {
    skill: 'deployment-health',
    dataDomain: 'personal',
    params: {},
    mode: 'execute',
    ...(delegation ? { executionDelegation: delegation } : {}),
  };
}

describe('deferred #33 execute-mode dispatch gate', () => {
  it('refuses execute without a delegation and never dispatches outbound', async () => {
    const { orchestrator, dispatchCalls, refused } = harness();
    const result = await orchestrator.fanOut(executeRequest());
    expect(dispatchCalls).toHaveLength(0);
    expect(refused[0]?.reason).toBe('missing');
    expect(result.branches[0]?.ok).toBe(false);
    expect(result.branches[0]?.reason).toBe('execute refused: missing');
    // C-27: a refused branch never reached the network, so it has no `state` to
    // read through - the settled classification must still be on the record.
    expect(result.branches[0]?.outcome).toBe('failed');
    expect(result.branches[0]?.state).toBeUndefined();
  });

  it('admits an execute backed by a verified, unconsumed delegation (one dispatch, nonce consumed)', async () => {
    const { signer, ledger, orchestrator, dispatchCalls, refused } = harness();
    const d = await issueExecutionDelegation(
      { grantedBy: 'operator@zeus', skill: 'deployment-health', capabilities: ['execute'] },
      { signer, now: () => T0 },
    );
    const result = await orchestrator.fanOut(executeRequest(d));
    expect(refused).toHaveLength(0);
    expect(dispatchCalls).toHaveLength(1);
    expect(dispatchCalls[0]).toEqual({ executor: expect.any(String), skill: 'deployment-health' });
    expect(result.branches[0]?.ok).toBe(true);
    // Same field on the healthy path: one name for readers instead of state-or-reason.
    expect(result.branches[0]?.outcome).toBe('completed');
    // The delegation is single-use: the same credential cannot authorize again.
    expect(ledger.consume(d.nonce)).toBe(false);
  });

  it('rejects a replayed (already consumed) delegation without dispatching', async () => {
    const { signer, orchestrator, dispatchCalls, refused } = harness();
    const d = await issueExecutionDelegation(
      { grantedBy: 'op', skill: 'deployment-health', capabilities: ['execute'] },
      { signer, now: () => T0 },
    );
    await orchestrator.fanOut(executeRequest(d));
    expect(dispatchCalls).toHaveLength(1);
    await orchestrator.fanOut(executeRequest(d));
    expect(dispatchCalls).toHaveLength(1);
    expect(refused[0]?.reason).toBe('replayed');
  });

  it('binds the delegation to the branch skill; a mismatch is refused before dispatch', async () => {
    const { signer, orchestrator, dispatchCalls, refused } = harness();
    const d = await issueExecutionDelegation(
      { grantedBy: 'op', skill: 'database-migration', capabilities: ['execute'] },
      { signer, now: () => T0 },
    );
    const result = await orchestrator.fanOut(executeRequest(d));
    expect(dispatchCalls).toHaveLength(0);
    expect(refused[0]?.reason).toBe('wrong-skill');
    expect(result.branches[0]?.reason).toBe('execute refused: wrong-skill');
  });

  it('requires the delegation to cover the execute capability', async () => {
    const { signer, orchestrator, dispatchCalls, refused } = harness();
    const d = await issueExecutionDelegation(
      { grantedBy: 'op', skill: 'deployment-health', capabilities: ['github:pull-request:merge'] },
      { signer, now: () => T0 },
    );
    await orchestrator.fanOut(executeRequest(d));
    expect(dispatchCalls).toHaveLength(0);
    expect(refused[0]?.reason).toBe('capability-not-covered');
  });

  it('fails closed with no trust anchor assembled (no signer -> execute impossible)', async () => {
    const { orchestrator, dispatchCalls, refused } = harness(false);
    const result = await orchestrator.fanOut(executeRequest());
    expect(dispatchCalls).toHaveLength(0);
    expect(refused[0]?.reason).toBe('no-trust-anchor');
    expect(result.branches[0]?.reason).toBe('execute refused: no-trust-anchor');
  });

  it('leaves the default plan mode unchanged: no delegation, dispatch proceeds', async () => {
    const { orchestrator, dispatchCalls, refused } = harness();
    const result = await orchestrator.fanOut({ skill: 'deployment-health', dataDomain: 'personal', params: {} });
    expect(refused).toHaveLength(0);
    expect(dispatchCalls).toHaveLength(1);
    expect(result.branches[0]?.ok).toBe(true);
  });

  it('refuses to resume an execute intent without a fresh delegation instead of replaying the consumed one (M-02)', async () => {
    const { signer, orchestrator, dispatchCalls, refused } = harness();
    const first = await issueExecutionDelegation(
      { grantedBy: 'op', skill: 'deployment-health', capabilities: ['execute'] },
      { signer, now: () => T0 },
    );
    const seeded = await orchestrator.fanOut(executeRequest(first));
    expect(dispatchCalls).toHaveLength(1);

    // The seed delegation is spent. A resume that carries no new credential must
    // fail as an invalid request BEFORE dispatch — it must not silently replay
    // the consumed nonce into a refused branch while the desk records "approved".
    const executor = seeded.branches[0]!.executor;
    await expect(orchestrator.resumeBranch(seeded.intentId, executor, { answer: '42' }))
      .rejects.toMatchObject({ kind: 'invalid' });
    await expect(orchestrator.resumeBranch(seeded.intentId, executor, { answer: '42' }))
      .rejects.toBeInstanceOf(DomainError);
    expect(dispatchCalls).toHaveLength(1);
    expect(refused.filter(entry => entry.executor === executor && entry.reason === 'replayed')).toHaveLength(0);
  });

  it('resumes an execute branch when the operator supplies a fresh, unconsumed delegation (M-02)', async () => {
    const { signer, ledger, orchestrator, dispatchCalls, refused } = harness();
    const first = await issueExecutionDelegation(
      { grantedBy: 'op', skill: 'deployment-health', capabilities: ['execute'] },
      { signer, now: () => T0 },
    );
    const seeded = await orchestrator.fanOut(executeRequest(first));
    const executor = seeded.branches[0]!.executor;

    const second = await issueExecutionDelegation(
      { grantedBy: 'op', skill: 'deployment-health', capabilities: ['execute'] },
      { signer, now: () => T0 },
    );
    const resumed = await orchestrator.resumeBranch(seeded.intentId, executor, { answer: '42' }, second);

    expect(refused).toHaveLength(0);
    expect(dispatchCalls).toHaveLength(2);
    expect(resumed.branches.find(branch => branch.executor === executor)?.ok).toBe(true);
    // The resume credential is single-use: the resumed write consumed its nonce.
    expect(ledger.consume(second.nonce)).toBe(false);
  });
});
