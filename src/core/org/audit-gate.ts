/**
 * T0-M2 post-run audit gate.
 *
 * After an execution arm reports `complete`, the task must clear a code-quality
 * gate before it may settle as `done`. The gate is `themis` running a named
 * profile (fast = typecheck, release = typecheck + tests) inside the task
 * worktree; its report lands in `.themis/<profile>/` so the existing
 * `policy: archive` settlement packs it into the task artifact.
 *
 * Design constraints:
 * - Opt-in by configuration. Without a gate the settlement path is byte-for-byte
 *   the old one, so existing deployments and tests are unaffected.
 * - The gate never runs outside the worktree: `cwd` is the acquired workspace,
 *   and a task without one is skipped (nothing to audit).
 * - A gate failure is a `business` failure of the task, not a retryable one:
 *   re-running the same model output would just fail the same check. The
 *   worktree is still archived so the failing evidence survives.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, symlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface AuditGateSummary {
  total: number;
  passed: number;
  failed: number;
  requiredFailures: number;
  optionalFailures: number;
}

export interface AuditGateResult {
  profile: string;
  status: 'passed' | 'failed';
  /** null when the child could not be spawned or was killed on timeout. */
  exitCode: number | null;
  durationMs: number;
  /** Repo-relative path of the machine-readable report, when it was written. */
  reportPath?: string;
  summary?: AuditGateSummary;
  /** Short reason for the failure, when the gate itself could not judge. */
  error?: string;
  /** Bounded tail of the child output, for the task row and the handoff. */
  outputTail?: string;
  /** Reports copied out of the worktree (survive the archive), for card download. */
  reports?: Array<{ name: string; path: string; bytes: number }>;
}

export type AuditGate = (workspacePath: string, baseRepo?: string, taskId?: string) => Promise<AuditGateResult>;

export interface AuditGateOptions {
  /** Absolute path to the themis CLI entry (`dist/cli.js`). */
  cli: string;
  /** Config path passed to `--config`; relative to the worktree or absolute. */
  config: string;
  profile?: string;
  /** Node binary; defaults to the one running zeus. */
  node?: string;
  timeoutMs?: number;
  /**
   * Directory where gate reports are copied per task (`<root>/<taskId>/`), so
   * the board can serve them after the worktree is archived away.
   */
  artifactsRoot?: string;
}

const DEFAULT_PROFILE = 'fast';
const REPORT_FILES = ['report.json', 'report.md', 'report.sarif'] as const;

/**
 * A fresh worktree has no `node_modules`, but the check commands need the
 * toolchain (tsc, vitest). Linking the base repo's install into the worktree
 * keeps the gate honest without a per-task `npm ci`: same lockfile, same
 * dependency tree, and `.gitignore` already covers the link.
 */
function ensureToolchain(workspacePath: string, baseRepo: string | undefined): string | undefined {
  if (!baseRepo) return undefined;
  const target = join(workspacePath, 'node_modules');
  if (existsSync(target)) return undefined;
  const source = join(baseRepo, 'node_modules');
  if (!existsSync(source)) return undefined;
  try {
    symlinkSync(source, target, 'dir');
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
const DEFAULT_TIMEOUT_MS = 300_000;
const OUTPUT_TAIL_LIMIT = 4_096;

function tail(text: string): string {
  return text.length > OUTPUT_TAIL_LIMIT ? text.slice(-OUTPUT_TAIL_LIMIT) : text;
}

async function readSummary(workspacePath: string, profile: string): Promise<{ summary?: AuditGateSummary; reportPath?: string }> {
  const reportPath = join('.themis', profile, 'report.json');
  try {
    const raw = await readFile(join(workspacePath, reportPath), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { reportPath };
    const summary = (parsed as { summary?: unknown }).summary;
    if (!summary || typeof summary !== 'object') return { reportPath };
    const s = summary as Record<string, unknown>;
    const num = (key: string) => (typeof s[key] === 'number' ? (s[key] as number) : 0);
    return {
      reportPath,
      summary: {
        total: num('total'),
        passed: num('passed'),
        failed: num('failed'),
        requiredFailures: num('requiredFailures'),
        optionalFailures: num('optionalFailures'),
      },
    };
  } catch {
    return {};
  }
}

/** Copy the themis report files out of the workspace before it is archived. */
function retainReports(
  workspacePath: string,
  profile: string,
  artifactsRoot: string | undefined,
  taskId: string,
): Array<{ name: string; path: string; bytes: number }> {
  if (!artifactsRoot) return [];
  const sourceDir = join(workspacePath, '.themis', profile);
  const targetDir = join(artifactsRoot, taskId);
  const kept: Array<{ name: string; path: string; bytes: number }> = [];
  for (const name of REPORT_FILES) {
    const from = join(sourceDir, name);
    if (!existsSync(from)) continue;
    try {
      mkdirSync(targetDir, { recursive: true });
      const to = join(targetDir, name);
      copyFileSync(from, to);
      kept.push({ name, path: to, bytes: statSync(to).size });
    } catch {
      // Retention is best-effort: the archive still carries the report.
    }
  }
  return kept;
}

export function createAuditGate(options: AuditGateOptions): AuditGate {
  const profile = options.profile?.trim() || DEFAULT_PROFILE;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const node = options.node ?? process.execPath;

  return async function runAuditGate(workspacePath: string, baseRepo?: string, taskId = 'task'): Promise<AuditGateResult> {
    const startedMs = Date.now();
    const toolchainError = ensureToolchain(workspacePath, baseRepo);
    const args = [options.cli, '--repo', '.', '--config', options.config, '--profile', profile, '--out', join('.themis', profile)];

    const result = await new Promise<{ exitCode: number | null; output: string; error?: string }>(resolve => {
      const child = spawn(node, args, {
        cwd: workspacePath,
        // stdin closed like the apollo spawn: CLIs must not wait on an open pipe.
        stdio: ['ignore', 'pipe', 'pipe'],
        // Detached so a timeout can signal the whole group: the check spawns
        // helpers (tsc, vitest) that would otherwise be orphaned and keep
        // writing into the worktree after the gate gives up.
        detached: true,
      });
      let output = '';
      let timedOut = false;
      child.stdout?.on('data', chunk => { output += String(chunk); });
      child.stderr?.on('data', chunk => { output += String(chunk); });
      const timer = setTimeout(() => {
        timedOut = true;
        // SIGKILL the process group, falling back to the direct child when the
        // group is already gone or no longer signallable.
        if (child.pid === undefined) {
          try {
            child.kill('SIGKILL');
          } catch {
            // The child is already gone.
          }
          return;
        }
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'ESRCH' && code !== 'EPERM') throw error;
          try {
            child.kill('SIGKILL');
          } catch {
            // The child is already gone.
          }
        }
      }, timeoutMs);
      child.on('error', error => {
        clearTimeout(timer);
        resolve({ exitCode: null, output, error: error.message });
      });
      child.on('close', code => {
        clearTimeout(timer);
        resolve({ exitCode: code, output, ...(timedOut ? { error: `timed out after ${timeoutMs}ms` } : {}) });
      });
    });

    const { summary, reportPath } = await readSummary(workspacePath, profile);
    const durationMs = Date.now() - startedMs;
    const passed = result.exitCode === 0;
    const error = result.error ?? toolchainError;
    const reports = retainReports(workspacePath, profile, options.artifactsRoot, taskId);

    return {
      profile,
      status: passed ? 'passed' : 'failed',
      exitCode: result.exitCode,
      durationMs,
      ...(reportPath ? { reportPath } : {}),
      ...(summary ? { summary } : {}),
      ...(error ? { error } : {}),
      ...(reports.length ? { reports } : {}),
      outputTail: tail(result.output),
    };
  };
}

/** One line for the task error column: what failed and how badly. */
export function describeAuditGateFailure(result: AuditGateResult): string {
  const s = result.summary;
  const detail = s
    ? `${s.failed}/${s.total} check(s) failed, ${s.requiredFailures} required`
    : result.error ?? `exit ${result.exitCode ?? 'null'}`;
  return `audit gate failed (${result.profile}): ${detail}`;
}
