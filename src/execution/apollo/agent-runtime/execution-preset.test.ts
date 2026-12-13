/**
 * A run may name an adapter or an Agent Profile; both must end at an adapter
 * before anything reads the registry.
 */
import { describe, expect, it } from 'vitest';
import { resolveExecutionPreset } from './execution-preset.js';
import type { AgentProfile } from './profiles.js';

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: 'reviewer',
  name: '代码审核员',
  baseAgentId: 'doubao',
  overrides: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const lookup = (profiles: AgentProfile[]) => async (id: string) =>
  profiles.find((p) => p.id === id) ?? null;

describe('resolveExecutionPreset', () => {
  it('runs a bare adapter unchanged', async () => {
    const preset = await resolveExecutionPreset('doubao', lookup([]));
    expect(preset).toEqual({ requestedId: 'doubao', agentId: 'doubao' });
  });

  it('maps a profile onto its base adapter and prompt prefix', async () => {
    const preset = await resolveExecutionPreset(
      'reviewer',
      lookup([profile({ overrides: { systemPrompt: '  只看 diff  ', env: { A: '1' } } })]),
    );
    expect(preset).toEqual({
      requestedId: 'reviewer',
      agentId: 'doubao',
      profileId: 'reviewer',
      promptPrefix: '只看 diff',
      env: { A: '1' },
    });
  });

  it('omits an empty prompt and empty env', async () => {
    const preset = await resolveExecutionPreset(
      'reviewer',
      lookup([profile({ overrides: { systemPrompt: '   ', env: {} } })]),
    );
    expect(preset.promptPrefix).toBeUndefined();
    expect(preset.env).toBeUndefined();
  });

  it('carries a pinned command path through to the executor', async () => {
    const preset = await resolveExecutionPreset(
      'reviewer',
      lookup([profile({ overrides: { command: '  /opt/vendor/pi/bin/pi  ' } })]),
    );
    expect(preset.commandOverride).toBe('/opt/vendor/pi/bin/pi');
  });

  it('omits a blank command override instead of spawning nothing', async () => {
    const preset = await resolveExecutionPreset('reviewer', lookup([profile({ overrides: { command: '   ' } })]));
    expect(preset.commandOverride).toBeUndefined();
  });

  it('strips the local- provider namespace', async () => {
    const preset = await resolveExecutionPreset('local-codebuddy', lookup([]));
    expect(preset).toEqual({ requestedId: 'local-codebuddy', agentId: 'codebuddy' });
  });

  it('leaves an unknown id for the executor to refuse', async () => {
    // Whether an adapter exists is the executor's question; resolving must not
    // substitute a different agent silently.
    const preset = await resolveExecutionPreset('nobody', lookup([]));
    expect(preset).toEqual({ requestedId: 'nobody', agentId: 'nobody' });
  });
});
