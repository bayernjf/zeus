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
import { describeRateLimit, detectRateLimit } from '../../execution/apollo/agent-runtime/rate-limit.js';
import { classifyRunFailure, RunFailure } from './run-failure.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import {
  composeEventInstruction,
  composeWebhookInstruction,
  isScheduledWebhookContext,
  type ScheduledTriggerContext,
} from './scheduled-triggers.js';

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
  /**
   * Runtime tried once when the primary one is throttled. A scheduled prompt is
   * unattended: if codebuddy answers 429 at 09:00 nobody is there to press retry,
   * so the row would just read "failed" for a reason the operator cannot act on.
   * Empty disables the fallback.
   */
  fallbackRuntime?: string | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
}

/** One answer may take minutes; ten is the point where a hung CLI is the story. */
export const DEFAULT_PROMPT_RUN_TIMEOUT_MS = 10 * 60_000;
/** Same cap the apollo run store uses, so a chatty runtime cannot bloat SQLite. */
export const PROMPT_OUTPUT_LIMIT = 64_000;

/** Throttled provider: the CLI exited 0 but never ran the prompt. */
export class PromptRateLimited extends RunFailure {
  constructor(
    message: string,
    readonly runtime: string,
  ) {
    super('rate_limit', message);
    this.name = 'PromptRateLimited';
  }
}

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
  /**
   * Run one prompt. `context` is the event or webhook occurrence that woke it
   * (trigger model v2); when present it is appended to the instruction so the
   * runtime knows what it is answering about.
   */
  run(prompt: ScheduledPrompt, context?: ScheduledTriggerContext): Promise<PromptRunResult>;
}

export function createPromptExecutor(deps: PromptExecutorDeps): PromptExecutor {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_PROMPT_RUN_TIMEOUT_MS;
  const now = deps.now ?? (() => new Date());

  async function attempt(runtime: string, prompt: ScheduledPrompt, context?: ScheduledTriggerContext): Promise<PromptRunResult> {
    const adapter = deps.resolveAdapter(runtime);
    if (!adapter) {
      throw new RunFailure(
        'runtime_missing',
        `scheduled prompt names runtime "${runtime}", which is not registered`,
      );
    }
    const startedAt = now();
    // A fresh directory per run keeps the runtime's own droppings (it may write
    // files even for a pure question) away from the repository.
    const dir = join(deps.runsRoot, prompt.id, startedAt.toISOString().replace(/[:.]/g, '-'));
    mkdirSync(dir, { recursive: true });

    // An event or webhook trigger tells the runtime *what* woke it; the
    // operator's sentence stays the first thing in the instruction.
    const instruction = context
      ? isScheduledWebhookContext(context)
        ? composeWebhookInstruction(prompt.prompt, context)
        : composeEventInstruction(prompt.prompt, context)
      : prompt.prompt;

    const argv = adapter.buildCommand(instruction, dir);
    adapter.materialize?.(instruction, dir);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await deps.spawn(argv, { cwd: dir, signal: controller.signal, timeoutMs });
      const text = stripRuntimeBanner(result.output.trim());
      if (result.timedOut) {
        throw new RunFailure(
          'timeout',
          `runtime "${runtime}" timed out after ${Math.round(timeoutMs / 1000)}s${text ? `: ${text.slice(-400)}` : ''}`,
        );
      }
      if ((result.exitCode ?? 1) !== 0) {
        throw new RunFailure(
          'exit_error',
          `runtime "${runtime}" exited ${String(result.exitCode)}${text ? `: ${text.slice(-400)}` : ' with no output'}`,
        );
      }
      // A throttled CLI exits 0 with a 429 sentence and no answer; treat that as
      // a failure so the row and the fallback below can act on it.
      const throttle = detectRateLimit(text);
      if (throttle.limited) throw new PromptRateLimited(describeRateLimit(throttle, runtime), runtime);
      if (!text) throw new RunFailure('empty_output', `runtime "${runtime}" produced no output`);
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
  }

  return {
    async run(prompt: ScheduledPrompt, context?: ScheduledTriggerContext): Promise<PromptRunResult> {
      const primary = (prompt.runtime ?? '').trim() || deps.defaultRuntime;
      try {
        return await attempt(primary, prompt, context);
      } catch (error) {
        const fallback = (deps.fallbackRuntime ?? '').trim();
        const retryable = error instanceof PromptRateLimited && fallback.length > 0 && fallback !== primary;
        if (!retryable) throw error;
        try {
          return await attempt(fallback, prompt, context);
        } catch (second) {
          const first = error instanceof Error ? error.message : String(error);
          const next = second instanceof Error ? second.message : String(second);
          // Keep the second failure's class when it has one: "primary was
          // throttled, the fallback timed out" is a timeout story, not a
          // throttle story, and the operator acts on the last thing that broke.
          throw new RunFailure(
            classifyRunFailure(second),
            `${first}；备用运行时 "${fallback}" 同样没跑成：${next}`,
            { cause: second },
          );
        }
      }
    },
  };
}