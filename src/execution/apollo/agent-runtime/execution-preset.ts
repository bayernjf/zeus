/**
 * Apollo execution module — expand a `runtimeId` into the thing that runs.
 *
 * A run may name a bare Adapter (`doubao`, `local-codebuddy`) or an Agent
 * Profile (`reviewer`). Both have to end at an Adapter id: the Profile
 * contributes its base agent plus the overrides zeus can honour without adapter
 * support — a system-prompt prefix and extra environment. Whether that adapter
 * is allowed to run unattended is a separate question, answered later by the
 * grade gate.
 *
 * Tool allow/deny lists are deliberately not carried here. The CLI owns its own
 * tools and only exposes a permission mode, so a list zeus cannot enforce would
 * be a promise the record could not keep. `readOnly` stays on the run policy,
 * where every adapter already translates it.
 */
import { runtimeProviderAgentId } from './index.js';
import type { AgentProfile } from './profiles.js';

export type AgentProfileLookup = (id: string) => Promise<AgentProfile | null>;

export type ExecutionPreset = {
  /** The id the caller named; tool-guard and audit key off this, not the adapter. */
  requestedId: string;
  /** The Adapter id that will actually be spawned. */
  agentId: string;
  profileId?: string;
  /** Prepended to the instruction, so adapters never learn about Profiles. */
  promptPrefix?: string;
  /** Extra environment for the spawned CLI, merged over the host environment. */
  env?: Record<string, string>;
  /** Absolute path to the CLI, replacing whatever the adapter's argv starts with. */
  commandOverride?: string;
};

const NO_PROFILES: AgentProfileLookup = async () => null;

export async function resolveExecutionPreset(
  requestedId: string,
  getProfile: AgentProfileLookup = NO_PROFILES,
): Promise<ExecutionPreset> {
  // Deliberately not resolveRuntimeExecutor: that function also answers "may
  // this run unattended", and a candidate adapter must still reach the grade
  // gate (D3 + checkpoint) rather than be refused here as unknown. This step
  // only answers "which adapter id does this name mean".
  const stripped = runtimeProviderAgentId(requestedId);
  const profile =
    (await getProfile(requestedId)) ??
    (requestedId === stripped ? null : await getProfile(stripped));
  const overrides = profile?.overrides ?? {};
  const prefix = typeof overrides.systemPrompt === 'string' ? overrides.systemPrompt.trim() : '';
  const env = overrides.env && Object.keys(overrides.env).length > 0 ? overrides.env : undefined;
  const command = typeof overrides.command === 'string' ? overrides.command.trim() : '';
  return {
    requestedId,
    agentId: profile?.baseAgentId ?? stripped,
    ...(profile ? { profileId: profile.id } : {}),
    ...(prefix ? { promptPrefix: prefix } : {}),
    ...(env ? { env } : {}),
    ...(command ? { commandOverride: command } : {}),
  };
}
