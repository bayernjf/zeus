/**
 * T0-M10c: permission policy for ACP `session/request_permission` requests.
 *
 * Default mode is `ask` (aligned with Codex / Claude Code trusted-workspace
 * defaults):
 *   - reading/editing inside the conversation workspace: auto-allow;
 *   - executing commands / terminals: always ask (no OS sandbox in P1);
 *   - paths outside the workspace or network/sensitive operations: ask;
 *   - sensitive locations (`~/.ssh`, credential files) and obviously
 *     destructive commands: deny outright (never "allow session").
 *
 * Unknown tool kinds fail closed to `ask` — nothing is silently allowed.
 */
import type { AcpPermissionOption } from './acp-client.js';
import {
  classifyWorkspacePath,
  commandReferencesSensitivePath,
} from './chat-workspace.js';

export interface PermissionSubject {
  sessionId?: string | undefined;
  toolCallId?: string | undefined;
  toolName?: string | undefined;
  toolKind?: string | undefined;
  title?: string | undefined;
  rawInput?: unknown;
}

export type PermissionAction = 'allow' | 'deny' | 'ask';

export interface PermissionEvaluation {
  action: PermissionAction;
  /** Short machine-readable reason (`workspace-inside`, `destructive-command`, …). */
  code: string;
  /** Human-readable reason shown on the confirmation card. */
  reason: string;
  /** Stable key a "allow for this session" grant is remembered under. */
  grantKey: string;
}

/** Commands that are dangerous regardless of user intent. */
const DESTRUCTIVE_COMMAND_PATTERNS: readonly { code: string; pattern: RegExp }[] = [
  { code: 'privilege-escalation', pattern: /(^|[\s;&|])sudo(\s|$)/ },
  { code: 'rm-root', pattern: /\brm\s+(?:-[A-Za-z]*[rRfF][A-Za-z]*\s+)+(?:\/(?:\s|$|\*)|~(?:\s|\/|$))/ },
  { code: 'mkfs', pattern: /\bmkfs(\.\w+)?\b/ },
  { code: 'raw-disk-write', pattern: /\bdd\s+(?:[^|;&]*\s)?if=/ },
  { code: 'system-power', pattern: /\b(shutdown|reboot|halt|poweroff)\b/ },
  { code: 'chmod-root', pattern: /\bchmod\s+-R\s+777\s+\// },
  { code: 'fork-bomb', pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/ },
  { code: 'pipe-to-shell', pattern: /\b(curl|wget)\b[^|;&]*\|\s*(?:sh|bash|zsh)\b/ },
  { code: 'git-force-push', pattern: /\bgit\s+push\b[^;&|]*--force\b/ },
];

const PATH_INPUT_KEYS = [
  'path',
  'file_path',
  'filePath',
  'target_file',
  'notebook_path',
  'absolute_path',
  'filename',
  'cwd',
  'paths',
  'directories',
  'additionalDirectories',
];

/** Pull a command string out of an ACP `toolCall.rawInput`. */
export function extractCommand(rawInput: unknown): string {
  if (typeof rawInput === 'string') return rawInput;
  if (!rawInput || typeof rawInput !== 'object') return '';
  const record = rawInput as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ['command', 'cmd', 'script', 'args']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
    else if (Array.isArray(value)) {
      const text = value.filter(item => typeof item === 'string').join(' ').trim();
      if (text) parts.push(text);
    }
  }
  return parts.join('\n');
}

/** Collect path-like values from an ACP `toolCall.rawInput`. */
export function extractPaths(rawInput: unknown): string[] {
  if (!rawInput || typeof rawInput !== 'object') return [];
  const record = rawInput as Record<string, unknown>;
  const paths: string[] = [];
  for (const key of PATH_INPUT_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      paths.push(value.trim());
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) paths.push(item.trim());
      }
    }
  }
  return paths;
}

/** Stable identity of a tool operation, used as the "allow for this session" grant key. */
export function permissionGrantKey(subject: PermissionSubject): string {
  const kind = (subject.toolKind || '').trim().toLowerCase() || 'tool';
  const name = (subject.toolName || subject.title || 'unknown').trim().toLowerCase();
  return `${kind}:${name}`;
}

export interface EvaluatePermissionInput {
  workspaceRoot: string;
  subject: PermissionSubject;
}

/**
 * Decide whether a permission request is auto-allowed, auto-denied or needs a
 * confirmation card. The order matters: sensitive / destructive checks run
 * before the workspace-inside shortcut so a credential file *inside* a bound
 * repo (`rsk-private.pem`, `.netrc`) is still denied.
 */
export function evaluatePermissionRequest(input: EvaluatePermissionInput): PermissionEvaluation {
  const subject = input.subject;
  const kind = (subject.toolKind || '').trim().toLowerCase();
  const command = extractCommand(subject.rawInput);
  const paths = extractPaths(subject.rawInput);
  const grantKey = permissionGrantKey(subject);

  const pathVerdicts = paths.map(target => classifyWorkspacePath(input.workspaceRoot, target));
  if (pathVerdicts.some(verdict => verdict === 'sensitive') || commandReferencesSensitivePath(command)) {
    return {
      action: 'deny',
      code: 'sensitive-path',
      reason: 'sensitive credential location — always denied',
      grantKey,
    };
  }

  for (const rule of DESTRUCTIVE_COMMAND_PATTERNS) {
    if (rule.pattern.test(command)) {
      return {
        action: 'deny',
        code: 'destructive-command',
        reason: `destructive command (${rule.code}) — always denied`,
        grantKey,
      };
    }
  }

  // Commands / terminals are never auto-approved (P1 has no OS sandbox).
  if (kind === 'execute' || kind === 'terminal' || command.length > 0) {
    return {
      action: 'ask',
      code: 'command-execution',
      reason: 'command execution requires confirmation',
      grantKey,
    };
  }

  const fileKinds = new Set(['read', 'edit', 'write', 'create', 'delete', 'move', 'search', 'view']);
  if (fileKinds.has(kind)) {
    if (paths.length === 0) {
      return { action: 'ask', code: 'path-unknown', reason: 'operation target path is unknown', grantKey };
    }
    if (pathVerdicts.some(verdict => verdict === 'invalid')) {
      return { action: 'ask', code: 'path-invalid', reason: 'operation target path is invalid', grantKey };
    }
    if (pathVerdicts.every(verdict => verdict === 'inside')) {
      return { action: 'allow', code: 'workspace-inside', reason: 'path is inside the conversation workspace', grantKey };
    }
    return { action: 'ask', code: 'outside-workspace', reason: 'path is outside the conversation workspace', grantKey };
  }

  return { action: 'ask', code: 'unknown-operation', reason: 'operation requires confirmation', grantKey };
}

/** Pick the option id for "allow once" from the agent's offered options. */
export function chooseAllowOnceOption(options: readonly AcpPermissionOption[]): AcpPermissionOption | undefined {
  return (
    options.find(option => option.kind === 'allow_once') ??
    options.find(option => /allow/i.test(option.kind) && !/always/i.test(option.kind)) ??
    options.find(option => /allow/i.test(option.optionId) && !/always/i.test(option.optionId))
  );
}

/** Pick the option id for "allow for this session" from the agent's offered options. */
export function chooseAllowSessionOption(options: readonly AcpPermissionOption[]): AcpPermissionOption | undefined {
  return (
    options.find(option => option.kind === 'allow_always') ??
    options.find(option => /always/i.test(option.kind) && /allow/i.test(option.kind)) ??
    options.find(option => /always/i.test(option.optionId) && /allow/i.test(option.optionId))
  );
}

/** Pick the reject option from the agent's offered options. */
export function chooseRejectOption(options: readonly AcpPermissionOption[]): AcpPermissionOption | undefined {
  return (
    options.find(option => option.kind === 'reject_once') ??
    options.find(option => /reject|deny/i.test(option.kind)) ??
    options.find(option => /reject|deny/i.test(option.optionId))
  );
}