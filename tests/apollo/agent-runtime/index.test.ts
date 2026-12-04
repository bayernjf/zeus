import { describe, expect, it } from 'vitest';
import { buildAgentExecutionPlan, describeRuntimeExecutorRejection, getAgentAdapterStatus, isAgentExecutable, probeCodexRuntime, resolveRuntimeExecutor, runtimeProviderAgentId } from '../../../src/execution/apollo/agent-runtime/index.js';
import type { AgentProfile } from '../../../src/execution/apollo/agent-runtime/profiles.js';

describe('Local Codex Runtime', () => {
  it('builds a non-executing sandboxed plan for an approved task', () => {
    const plan = buildAgentExecutionPlan({ id: 'task-1', title: 'Add list', objective: 'Show saved items.', acceptanceCriteria: ['Items render.'], priority: 'high' }, '/tmp/agent-task', 'codex');
    expect(plan).toMatchObject({ mode: 'dry-run', executionAllowed: false, noExternalChanges: true, workspacePath: '/tmp/agent-task' });
    expect(plan.command).toEqual(expect.arrayContaining(['exec', '--json', '--sandbox', 'workspace-write', '--cd', '/tmp/agent-task']));
    expect(plan.command.at(-1)).toContain('Items render.');
    expect(plan.command.at(-1)).toContain('Priority: high');
  });

  it('reports CLI presence without claiming authenticated execution', () => {
    expect(probeCodexRuntime()).toMatchObject({ command: 'codex', executionVerified: false });
  });

  it('allows candidate adapters to prepare a dry-run but blocks execution', () => {
    const task = { id: 'task-4', title: 'Add status', objective: 'Show status.', acceptanceCriteria: ['Status renders.'] };
    const plan = buildAgentExecutionPlan(task, '/tmp/agent-task', 'claude-code');
    expect(plan).toMatchObject({ mode: 'dry-run', executionAllowed: false });
    expect(isAgentExecutable('claude-code')).toBe(false);
    expect(getAgentAdapterStatus('claude-code')).toBe('candidate');
    expect(getAgentAdapterStatus('custom-1')).toBe('unsupported');
    expect(() => buildAgentExecutionPlan(task, '/tmp/agent-task', 'claude-code', { execute: true })).toThrow('has not passed execution verification');
  });

  it('builds an auriga plan with -C workspace and allows execution once verified', () => {
    const task = { id: 'task-auriga', title: 'Add file', objective: 'Write hello.', acceptanceCriteria: ['hello.txt exists.'] };
    const plan = buildAgentExecutionPlan(task, '/tmp/agent-task', 'auriga');
    expect(plan).toMatchObject({ mode: 'dry-run', executionAllowed: false });
    expect(plan.command).toEqual(expect.arrayContaining(['auriga', '-p', '-C', '/tmp/agent-task']));
    expect(plan.command.at(-1)).toContain('hello.txt exists.');
    expect(isAgentExecutable('auriga')).toBe(true);
    expect(getAgentAdapterStatus('auriga')).toBe('verified');
    const executePlan = buildAgentExecutionPlan(task, '/tmp/agent-task', 'auriga', { execute: true });
    expect(executePlan).toMatchObject({ mode: 'execute', executionAllowed: true });
  });
});

// One rule answers "which Agent runs this task?" for every layer. Before it existed, the `local-`
// strip and the Profile lookup were copy-pasted per caller and the copies disagreed: a Blueprint
// naming a verified Agent was read as 'unsupported' and quietly swapped for Codex.
describe('Runtime executor resolution', () => {
  const noProfiles: () => Promise<AgentProfile | null> = async () => null;

  const profile = (id: string, baseAgentId: string): AgentProfile => ({
    id, name: id, baseAgentId, overrides: {},
    // Timestamps the store requires; irrelevant to the verdict.
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  });

  it('reads a namespaced Blueprint provider as the Agent it names', async () => {
    expect(runtimeProviderAgentId('local-opencode')).toBe('opencode');
    // Agent Profile ids carry no prefix and pass through untouched.
    expect(runtimeProviderAgentId('reviewer')).toBe('reviewer');
    await expect(resolveRuntimeExecutor('local-opencode', noProfiles)).resolves.toMatchObject({
      ok: true, requestedId: 'local-opencode', agentId: 'opencode', adapterStatus: 'verified',
    });
  });

  it('refuses instead of substituting another Agent', async () => {
    await expect(resolveRuntimeExecutor('local-claude-code', noProfiles)).resolves.toMatchObject({
      ok: false, reason: 'unverified-adapter', agentId: 'claude-code', adapterStatus: 'candidate',
    });
    await expect(resolveRuntimeExecutor('local-my-cli', noProfiles)).resolves.toMatchObject({
      ok: false, reason: 'no-adapter', agentId: 'my-cli', adapterStatus: 'unsupported',
    });
  });

  it('follows a Profile to its base Agent and keeps the Profile for the plan', async () => {
    const reviewer = profile('reviewer', 'opencode');
    await expect(resolveRuntimeExecutor('reviewer', async id => (id === reviewer.id ? reviewer : null)))
      .resolves.toMatchObject({ ok: true, agentId: 'opencode', profile: reviewer });
  });

  it('keeps a Profile whose own id begins with the provider namespace', async () => {
    // Profile ids are slugs of user-chosen names, so `local-helper` can be a Profile id rather than a
    // namespaced provider. Stripping before the lookup sent that search looking for a Profile called
    // `helper`, found nothing, and judged the task by the leftover id - refusing a run the user had
    // configured on a verified Agent.
    const helper = profile('local-helper', 'hermes');
    const lookup = async (id: string) => (id === helper.id ? helper : null);
    await expect(resolveRuntimeExecutor('local-helper', lookup))
      .resolves.toMatchObject({ ok: true, agentId: 'hermes', profile: helper });
    // Reached through a Blueprint provider, the same Profile is still the executor.
    await expect(resolveRuntimeExecutor('local-local-helper', lookup))
      .resolves.toMatchObject({ ok: true, agentId: 'hermes', profile: helper });
  });

  it('refuses a Profile whose base Agent has no verified Adapter', async () => {
    // A Profile may exist on a base Agent that was verified when it was created and is not any more,
    // or was created through an injected verifier. Its prompt narrowing does not buy an execution
    // contract, and running the task on Codex instead would silently drop that prompt.
    const reviewer = profile('reviewer', 'claude-code');
    await expect(resolveRuntimeExecutor('reviewer', async id => (id === reviewer.id ? reviewer : null)))
      .resolves.toMatchObject({ ok: false, reason: 'unverified-adapter', agentId: 'claude-code' });
  });

  it('names the refused executor and offers no substitute', async () => {
    const refused = await resolveRuntimeExecutor('local-claude-code', noProfiles);
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error('unreachable: the Adapter registry changed underneath this case');
    expect(describeRuntimeExecutorRejection(refused)).toContain('claude-code');
    expect(describeRuntimeExecutorRejection(refused)).not.toMatch(/codex/i);

    const reviewer = profile('reviewer', 'aider');
    const refusedProfile = await resolveRuntimeExecutor('reviewer', async id => (id === reviewer.id ? reviewer : null));
    expect(refusedProfile.ok).toBe(false);
    if (refusedProfile.ok) throw new Error('unreachable: the Adapter registry changed underneath this case');
    // Saying only "Agent aider" would send the user looking for an Agent they never picked.
    expect(describeRuntimeExecutorRejection(refusedProfile)).toContain('Profile "reviewer"');
  });
});
