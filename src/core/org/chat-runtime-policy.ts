/**
 * T0-M10a a6: the chat runtime allow-list — three states, fail-closed.
 *
 * `ZEUS_CHAT_ALLOWED_RUNTIMES` answers "which runtimes may run in a chat" and is
 * the backend's single source of truth for the "本轮不接 auriga" rule (design
 * §2.5.3). The three states are:
 *   - unset        → default `doubao,codebuddy`;
 *   - `*`          → the whole registry (opt-in to auriga & friends by env only);
 *   - empty string → a configuration error: nothing is allowed (fail-closed),
 *                    and the caller logs a startup warning.
 *
 * The effective list is always intersected with the registry — an id that is
 * not registered cannot run, regardless of what the env says.
 */

/** Runtimes allowed in chat when `ZEUS_CHAT_ALLOWED_RUNTIMES` is unset. */
export const DEFAULT_CHAT_ALLOWED_RUNTIMES = ['doubao', 'codebuddy'] as const;

/** Wildcard that opens the allow-list to every registered runtime. */
export const CHAT_ALLOWED_RUNTIMES_ALL = '*';

export interface ChatRuntimeAllowlist {
  /**
   * Final effective allow-list, already intersected with the registry. An empty
   * set means "nothing may run in chat" (fail-closed).
   */
  allowed: ReadonlySet<string>;
  /** True when the env was an explicit empty string — a config error to log. */
  misconfigured: boolean;
}

/**
 * Resolve `ZEUS_CHAT_ALLOWED_RUNTIMES` against the registered runtime ids.
 * Pure: the caller logs the `misconfigured` warning and the effective list.
 */
export function resolveChatAllowedRuntimes(
  raw: string | undefined,
  registered: readonly string[],
): ChatRuntimeAllowlist {
  const registeredSet = new Set(registered);
  if (raw === undefined) {
    return {
      allowed: new Set(DEFAULT_CHAT_ALLOWED_RUNTIMES.filter(id => registeredSet.has(id))),
      misconfigured: false,
    };
  }
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { allowed: new Set<string>(), misconfigured: true };
  }
  if (trimmed === CHAT_ALLOWED_RUNTIMES_ALL) {
    return { allowed: new Set(registered), misconfigured: false };
  }
  const ids = trimmed.split(',').map(id => id.trim()).filter(Boolean);
  return {
    allowed: new Set(ids.filter(id => registeredSet.has(id))),
    misconfigured: false,
  };
}
