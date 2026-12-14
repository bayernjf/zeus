/**
 * Executes one scheduled prompt and returns the text the runtime answered.
 *
 * A scheduled prompt is "a time + a sentence"; the thing the operator wants
 * back is the answer, not a task for someone to review. So this path spawns the
 * agent runtime directly in a scratch directory: no board card, no org task, no
 * git worktree, no approval step. The transcript is stored on the run row and
 * read in the page.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RuntimeCommandPolicy } from '../../execution/apollo/agent-runtime/runtime-registry.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';

export interface PromptSpawnResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  startedAt: string;
  completedAt: string;
}

export type PromptSpawn = (
  command: string[],
  opts: { cwd: string; signal: AbortSignal; timeoutMs: number },
) => Promise<PromptSpawnResult>;

/** The slice of a runtime adapter this path needs; buildCommand stays pure. */
export interface PromptRuntimeAdapter {
  id: string;
  buildCommand: (prompt: string, workspacePath: string, policy?: RuntimeCommandPolicy) => string[];
  materialize?: ((prompt: string, workspacePath: string) => void) | undefined;
}

export interface PromptRunResult {
  output: string;
  runtime: string;
  durationMs: number;
  exitCode: number | null;
  dir: string;
}

export interface PromptExecutorDeps {
  spawn: PromptSpawn;
  resolveAdapter: (id: string) => PromptRuntimeAdapter | undefined;
  /** Root of the per-run scratch directories, e.g. `data/prompt-runs`. */
  runsRoot: string;
  /** Runtime used when the prompt does not name one. */
  defaultRuntime: string;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
}

/** One answer may take minutes; ten is the point where a hung CLI is the story. */
export const DEFAULT_PROMPT_RUN_TIMEOUT_MS = 10 * 60_000;
/** Same cap the apollo run store uses, so a chatty runtime cannot bloat SQLite. */
export const PROMPT_OUTPUT_LIMIT = 64_000;

/**
 * Some CLIs open with machine chatter (`{"type":"session","session_id":…}`)
 * before the answer. Drop those leading banner lines so the reader sees the
 * answer, not the transport.
 */
export function stripRuntimeBanner(output: string): string {
  const lines = output.split('\n');
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]?.trim() ?? '';
    if (!line.startsWith('{') || !line.endsWith('}')) break;
    try {
      const parsed = JSON.parse(line) as { type?: unknown };
      if (typeof parsed.type !== 'string') break;
    } catch {
      break;
    }
    at += 1;
  }
  return lines.slice(at).join('\n').trim();
}

export interface PromptExecutor {
  run(prompt: ScheduledPrompt): Promise<PromptRunResult>;
}

export function createPromptExecutor(deps: PromptExecutorDeps): PromptExecutor {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_PROMPT_RUN_TIMEOUT_MS;
  const now = deps.now ?? (() => new Date());

  return {
    async run(prompt: ScheduledPrompt): Promise<PromptRunResult> {
      const runtime = (prompt.runtime ?? '').trim() || deps.defaultRuntime;
      const adapter = deps.resolveAdapter(runtime);
      if (!adapter) {
        throw new Error(`scheduled prompt names runtime "${runtime}", which is not registered`);
      }
      const startedAt = now();
      // A fresh directory per run keeps the runtime's own droppings (it may write
      // files even for a pure question) away from the repository.
      const dir = join(deps.runsRoot, prompt.id, startedAt.toISOString().replace(/[:.]/g, '-'));
      mkdirSync(dir, { recursive: true });

      const argv = adapter.buildCommand(prompt.prompt, dir);
      adapter.materialize?.(prompt.prompt, dir);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const result = await deps.spawn(argv, { cwd: dir, signal: controller.signal, timeoutMs });
        const text = stripRuntimeBanner(result.output.trim());
        if (result.timedOut) {
          throw new Error(
            `runtime "${runtime}" timed out after ${Math.round(timeoutMs / 1000)}s${text ? `: ${text.slice(-400)}` : ''}`,
          );
        }
        if ((result.exitCode ?? 1) !== 0) {
          throw new Error(
            `runtime "${runtime}" exited ${String(result.exitCode)}${text ? `: ${text.slice(-400)}` : ' with no output'}`,
          );
        }
        if (!text) throw new Error(`runtime "${runtime}" produced no output`);
        return {
          output: text.length > PROMPT_OUTPUT_LIMIT ? text.slice(0, PROMPT_OUTPUT_LIMIT) : text,
          runtime,
          durationMs: Math.max(0, Date.parse(result.completedAt) - Date.parse(result.startedAt)),
          exitCode: result.exitCode,
          dir,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}