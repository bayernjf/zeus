/**
 * T0-M10c: per-conversation chat workspaces and the child-process boundary.
 *
 * A conversation runs either in a private temporary directory owned by Zeus
 * (`<data>/chat-workspaces/<conversationId>/`, 0700) or in one of the repos
 * listed in `ZEUS_WORKSPACE_ALLOWED_REPOS`. The worktree manager uses the same
 * env var as its only authority, so the chat picker never keeps a second list.
 *
 * Everything here is fail-closed:
 *   - path containment compares `realpath` results, so a symlink inside the
 *     workspace that points at `~/.ssh` (or another repo) resolves outside and
 *     is rejected;
 *   - a path that cannot be resolved is treated as outside the workspace;
 *   - the ACP child process gets an explicit env allow-list, never the full
 *     `process.env` (no `ZEUS_*TOKEN*`, DB paths or cloud credentials).
 */
import { chmodSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';

export type ChatWorkspaceKind = 'private' | 'repo';

/** Path verdict for the workspace permission policy. */
export type WorkspacePathVerdict = 'inside' | 'outside' | 'sensitive' | 'invalid';

/** Label shown on the private workspace chip and in switch system notes. */
export const PRIVATE_WORKSPACE_LABEL = '本次会话私有（临时）';

/** Conversation ids are generated as `cv_<uuid>`; anything else cannot name a directory. */
const SAFE_CONVERSATION_ID = /^[A-Za-z0-9_-]+$/;

/** Expand a leading `~` so configs like `~/.ssh/id_rsa` are judged correctly. */
export function expandHomePath(target: string): string {
  if (target === '~') return homedir();
  if (target.startsWith('~/')) return join(homedir(), target.slice(2));
  return target;
}

/**
 * Create (or reuse) the private workspace of one conversation. The directory is
 * Zeus-managed: mode 0700, and the conversation id is validated before it is
 * used as a path segment (no traversal through a hand-edited id).
 */
export function ensurePrivateChatWorkspace(workspacesRoot: string, conversationId: string): string {
  if (!SAFE_CONVERSATION_ID.test(conversationId)) {
    throw new Error(`conversation id cannot name a workspace directory: ${conversationId}`);
  }
  const dir = join(resolve(workspacesRoot), conversationId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best effort: some filesystems refuse chmod; the directory is still usable.
  }
  return dir;
}

/**
 * T0-M10a a5: remove the Zeus-owned private workspace of a deleted conversation.
 * Only the direct child `<workspacesRoot>/<conversationId>` is eligible (the id
 * is validated and the join is re-checked); repo-bound directories never go
 * through here. Returns false for an unsafe id or a remove failure.
 */
export function removePrivateChatWorkspace(workspacesRoot: string, conversationId: string): boolean {
  if (!SAFE_CONVERSATION_ID.test(conversationId)) return false;
  const root = resolve(workspacesRoot);
  const dir = join(root, conversationId);
  if (dirname(dir) !== root) return false;
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a path to its real location even when the leaf does not exist yet:
 * the deepest existing ancestor is `realpath`-ed and the remaining segments are
 * appended. Returns null when no ancestor can be resolved (treated as outside).
 */
export function canonicalizeForContainment(target: string): string | null {
  let current = resolve(expandHomePath(target));
  const rest: string[] = [];
  for (;;) {
    try {
      const real = realpathSync(current);
      return rest.length > 0 ? join(real, ...rest.reverse()) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return null;
      const parent = dirname(current);
      if (parent === current) return null;
      rest.push(basename(current));
      current = parent;
    }
  }
}

function isWithin(root: string, target: string): boolean {
  if (target === root) return true;
  const prefix = root.endsWith(sep) ? root : root + sep;
  return target.startsWith(prefix);
}

/**
 * Real-path containment: both sides are canonicalized first, so symlinks,
 * `..` segments and non-normalized paths cannot sneak a target past the root.
 */
export function isPathInsideRoot(root: string, target: string): boolean {
  const realRoot = canonicalizeForContainment(root);
  if (!realRoot) return false;
  const realTarget = canonicalizeForContainment(target);
  if (!realTarget) return false;
  return isWithin(realRoot, realTarget);
}

/** Credential / secret locations that are always off-limits, even inside a workspace. */
const SENSITIVE_HOME_DIRS = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.azure',
  join('.config', 'gcloud'),
  join('.config', 'gh'),
];

const SENSITIVE_BASENAMES = new Set([
  '.netrc',
  '.git-credentials',
  'id_rsa',
  'id_ed25519',
  'id_dsa',
  'id_ecdsa',
  'authorized_keys',
]);

function hasSensitiveLeaf(target: string): boolean {
  const base = basename(target).toLowerCase();
  if (SENSITIVE_BASENAMES.has(base)) return true;
  if (/^id_(rsa|ed25519|ecdsa|dsa)\b/.test(base)) return true;
  if (/\.(pem|key|p12|pfx)$/i.test(base)) return true;
  return false;
}

/**
 * Whether a path sits in a credential directory or names a credential file.
 * Checked on both the lexical target and its real path so a symlink cannot
 * disguise `~/.ssh/id_rsa` as a workspace file.
 */
export function isSensitivePath(target: string): boolean {
  const lexical = resolve(expandHomePath(target));
  const home = resolve(homedir());
  for (const rel of SENSITIVE_HOME_DIRS) {
    if (isWithin(join(home, rel), lexical)) return true;
  }
  if (hasSensitiveLeaf(lexical)) return true;
  const real = canonicalizeForContainment(lexical);
  if (real) {
    for (const rel of SENSITIVE_HOME_DIRS) {
      if (isWithin(join(home, rel), real)) return true;
    }
    if (hasSensitiveLeaf(real)) return true;
  }
  return false;
}

/** Whether a command text references a sensitive location. */
export function commandReferencesSensitivePath(command: string): boolean {
  if (!command) return false;
  if (/(^|[\s/'"`])\.ssh(\/|\s|['"`]|$)/i.test(command)) return true;
  if (/(^|[\s/'"`])\.aws(\/|\s|['"`]|$)/i.test(command)) return true;
  if (/(^|[\s/'"`])\.gnupg(\/|\s|['"`]|$)/i.test(command)) return true;
  if (/(^|[\s/'"`])\.kube(\/|\s|['"`]|$)/i.test(command)) return true;
  if (/(^|[\s/'"`])\.config\/gcloud(\/|\s|['"`]|$)/i.test(command)) return true;
  if (/\b(id_rsa|id_ed25519|id_ecdsa|\.netrc|\.git-credentials)\b/.test(command)) return true;
  return false;
}

/**
 * Classify a path the agent wants to touch against the conversation workspace.
 * - `inside`    real path is the root or below it;
 * - `sensitive` credential location / file (always denied, never "allow session");
 * - `outside`   resolves outside the root, or cannot be resolved at all;
 * - `invalid`   empty / NUL bytes.
 */
export function classifyWorkspacePath(root: string, target: string): WorkspacePathVerdict {
  if (typeof target !== 'string' || target.trim() === '' || target.includes('\0')) return 'invalid';
  const expanded = expandHomePath(target.trim());
  const absolute = isAbsolute(expanded) ? normalize(expanded) : resolve(root, expanded);
  if (isSensitivePath(absolute)) return 'sensitive';
  const realRoot = canonicalizeForContainment(root);
  if (!realRoot) return 'invalid';
  const realTarget = canonicalizeForContainment(absolute);
  if (!realTarget) return 'outside';
  return isWithin(realRoot, realTarget) ? 'inside' : 'outside';
}

/**
 * Canonical path of an allowed repo, or undefined when the path is not on the
 * allow-list / is not an existing directory. Both sides are realpath-ed so a
 * symlinked entry in the env list and a textual variant of the path match.
 */
export function resolveAllowedRepo(repoPath: string, allowedRepos: readonly string[]): string | undefined {
  const wanted = canonicalizeForContainment(repoPath);
  if (!wanted) return undefined;
  try {
    if (!statSync(wanted).isDirectory()) return undefined;
  } catch {
    return undefined;
  }
  for (const allowed of allowedRepos) {
    if (!allowed.trim()) continue;
    const canonical = canonicalizeForContainment(allowed);
    if (canonical && canonical === wanted) return wanted;
  }
  return undefined;
}

/** Human label of a workspace; the repo label is its last path segment. */
export function workspaceLabelFor(kind: ChatWorkspaceKind, dir: string | undefined): string {
  if (kind === 'repo') return dir ? basename(dir) || dir : 'repo';
  return PRIVATE_WORKSPACE_LABEL;
}

// ---------------------------------------------------------------------------
// Child-process environment: explicit allow-list, never inheritance.
// ---------------------------------------------------------------------------

/** Variables every CLI needs to start (home for its own login config, locale, temp dirs). */
export const CHAT_CHILD_BASE_ENV_KEYS: readonly string[] = [
  'HOME',
  'PATH',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TMPDIR',
  'TZ',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
];

/**
 * Per-runtime additions. A new runtime starts with nothing here and must be
 * registered explicitly; the CLI's own login lives under HOME, not in env, so
 * no API key is needed for the two ACP runtimes.
 */
export const CHAT_RUNTIME_ENV_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  codebuddy: ['CODEBUDDY_HOME'],
  doubao: ['DOUBAO_HOME'],
};

/** Non-secret variables an explicit `extraEnv` hook may contribute (e.g. the board URL). */
const SAFE_EXTRA_ENV_KEYS = new Set(['ZEUS_BOARD_URL']);

/**
 * Never travel into a chat child process, whatever the allow-list says:
 * Zeus tokens/secrets, DB/audit paths, internal admin knobs and cloud creds.
 */
export function isForbiddenChildEnvKey(key: string): boolean {
  if (/^ZEUS_.*TOKEN/i.test(key)) return true;
  if (/^ZEUS_.*(SECRET|PASSWORD|CREDENTIAL|API_KEY)/i.test(key)) return true;
  if (/^ZEUS_(DB|DATABASE|DECISION_AUDIT|AUDIT_FILE|METRICS|TRACE)/i.test(key)) return true;
  if (/^ZEUS_ADMIN/i.test(key)) return true;
  if (/^(AWS|AZURE|GCP|GOOGLE|OPENAI|ANTHROPIC|DEEPSEEK|VOLC|ARK)_/i.test(key)) return true;
  if (/^MODEL_HUB/i.test(key)) return true;
  if (/^SUPABASE/i.test(key)) return true;
  if (/(_API_KEY|_SECRET|_PASSWORD|_TOKEN)$/i.test(key)) return true;
  return false;
}

export interface BuildChatChildEnvInput {
  runtimeId: string;
  /** Source environment; defaults to `process.env`. */
  source?: NodeJS.ProcessEnv;
  /** Optional extra env contributed by the host (filtered by the allow-list). */
  extraEnv?: Record<string, string> | undefined;
  /** Env var names resolved from the profile's credentialRefs. */
  credentialEnvNames?: readonly string[];
  /** Override the runtime allow-list registry (tests / new runtimes). */
  runtimeAllowlist?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Build the exact environment handed to an ACP child: base keys + the runtime's
 * registered keys + resolved credential env names + safe extras. Anything not
 * allow-listed — and anything matching the forbidden patterns — is dropped.
 */
export function buildChatChildEnv(input: BuildChatChildEnvInput): Record<string, string> {
  const source = input.source ?? process.env;
  const merged: NodeJS.ProcessEnv = { ...source, ...(input.extraEnv ?? {}) };
  const allowed = new Set<string>(CHAT_CHILD_BASE_ENV_KEYS);
  const runtimeKeys = (input.runtimeAllowlist ?? CHAT_RUNTIME_ENV_ALLOWLIST)[input.runtimeId] ?? [];
  for (const key of runtimeKeys) allowed.add(key);
  for (const key of input.credentialEnvNames ?? []) {
    if (key.trim()) allowed.add(key.trim());
  }
  for (const key of SAFE_EXTRA_ENV_KEYS) allowed.add(key);

  const credentialKeys = new Set((input.credentialEnvNames ?? []).map(key => key.trim()).filter(Boolean));
  const env: Record<string, string> = {};
  for (const key of allowed) {
    // A credential resolved from credentialRefs may carry the ZEUS_SECRET_*
    // convention, but a `*TOKEN*` name never travels.
    const exception = credentialKeys.has(key) && !/^ZEUS_.*TOKEN/i.test(key);
    if (isForbiddenChildEnvKey(key) && !exception) continue;
    const value = merged[key];
    if (typeof value === 'string' && value.length > 0) env[key] = value;
  }
  return env;
}