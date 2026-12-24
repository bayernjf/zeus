/**
 * T0-M10a a4: how a chat runtime starts in ACP mode.
 *
 * The one-shot adapters in `runtime-registry.ts` only know the `-p` argv; the
 * streaming turn service needs the long-lived stdio ACP command instead. This is
 * a focused map for the two ACP-capable runtimes (spike §2.5.2.1). a6 folds the
 * `acp` capability bit into the registry and gates the allowed-runtime list;
 * until then an unknown id simply has no ACP command and the turn fails closed.
 */

export interface AcpRuntimeCommand {
  command: string;
  args: string[];
}

/** Runtime ids that speak ACP v1 over stdio, mapped to their launch argv. */
const ACP_COMMANDS: Record<string, AcpRuntimeCommand> = {
  codebuddy: { command: 'codebuddy', args: ['--acp'] },
  doubao: { command: 'doubao', args: ['acp', 'serve'] },
};

export function resolveAcpRuntimeCommand(runtimeId: string): AcpRuntimeCommand | undefined {
  return ACP_COMMANDS[runtimeId];
}

/** Whether a runtime id is known to be ACP-capable (the streaming path). */
export function isAcpRuntime(runtimeId: string): boolean {
  return ACP_COMMANDS[runtimeId] !== undefined;
}

/**
 * The runtime ids this module can launch in ACP mode. Kept in step with the
 * registry's `capabilities.acp` bit — tests/apollo/agent-runtime/runtime-registry.test.ts
 * pins the two lists to each other.
 */
export function acpRuntimeIds(): string[] {
  return Object.keys(ACP_COMMANDS);
}
