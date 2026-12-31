/**
 * T0-M9b: executes one direct-message turn and returns the agent's answer.
 *
 * Same shape as the scheduled-prompt executor (a runtime spawned in a scratch
 * directory, rate-limit fallback once, failure classification) with two
 * deliberate differences:
 *   - the prompt carries the employee's identity, the selected skill manuals
 *     and the recent transcript, because none of the registered harnesses
 *     resume a session (`sessionResume: false` across the registry);
 *   - the spawned runtime gets a restricted environment (base keys + its
 *     runtime's allow-list + the board URL) so it can call the board without
 *     inheriting the host's ZEUS_*TOKEN*, DB paths or cloud credentials.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { RuntimeCommandPolicy } from '../../execution/apollo/agent-runtime/runtime-registry.js';
import { describeRateLimit, detectRateLimit } from '../../execution/apollo/agent-runtime/rate-limit.js';
import { classifyRunFailure, RunFailure } from './run-failure.js';
import { PROMPT_OUTPUT_LIMIT, stripRuntimeBanner, type PromptSpawnResult } from './scheduled-prompt-exec.js';
import { buildChatChildEnv } from './chat-workspace.js';
import type { ChatMessage, Conversation } from './chat-store.js';

/** One answer may take minutes; ten is the point where a hung CLI is the story. */
export const DEFAULT_CHAT_TURN_TIMEOUT_MS = 10 * 60_000;
/** How much transcript travels in the prompt (argv limit safe: macOS 256KB). */
export const CHAT_HISTORY_MAX_MESSAGES = 12;
export const CHAT_HISTORY_MAX_CHARS = 32_000;
/** Skill manuals are capped too, so two large skills cannot crowd the turn out. */
export const CHAT_SKILL_MAX_CHARS = 24_000;

export interface ChatSkillInput {
  id: string;
  instructions: string;
}

export interface ChatTurnSpawnOpts {
  cwd: string;
  signal: AbortSignal;
  timeoutMs: number;
  env?: Record<string, string>;
  /** 'replace' hands the child exactly `env`; default 'merge' layers `env` over the host environment. */
  envMode?: 'merge' | 'replace';
}

export type ChatTurnSpawn = (command: string[], opts: ChatTurnSpawnOpts) => Promise<PromptSpawnResult>;

/** The slice of a runtime adapter this path needs; buildCommand stays pure. */
export interface ChatTurnRuntimeAdapter {
  id: string;
  buildCommand: (prompt: string, workspacePath: string, policy?: RuntimeCommandPolicy) => string[];
  materialize?: ((prompt: string, workspacePath: string) => void) | undefined;
}

/** The prompt caps for one turn; a prompt gets the pieces in this order. */
export interface ChatPromptInput {
  systemPrompt?: string | undefined;
  skills: readonly ChatSkillInput[];
  /** CHAT-TG-05: task-group projected context block (replaces raw history). */
  projectionText?: string | undefined;
  history: readonly ChatMessage[];
  userText: string;
}

export interface ChatHistorySection {
  text: string;
  /** How many transcript rows fit in the budget. */
  messageCount: number;
  /** True when older rows (or a clipped row) were dropped to fit. */
  truncated: boolean;
}

/**
 * Assemble the recent transcript within the shared budget. Used by the
 * one-shot prompt builder and by M10d's rebuilt-context path when a new
 * generation cannot resume the previous ACP session.
 */
export function buildChatHistorySection(history: readonly ChatMessage[]): ChatHistorySection {
  const transcript = history.filter(
    message => (message.role === 'user' || message.role === 'agent') && message.content.trim() !== '',
  );
  const kept: ChatMessage[] = [];
  let used = 0;
  let truncated = false;
  let index = transcript.length - 1;
  for (; index >= 0 && kept.length < CHAT_HISTORY_MAX_MESSAGES; index -= 1) {
    const message = transcript[index];
    if (!message) continue;
    const line = `[${message.role}] ${message.content}`;
    if (used + line.length > CHAT_HISTORY_MAX_CHARS && kept.length > 0) {
      truncated = true;
      break;
    }
    if (line.length > CHAT_HISTORY_MAX_CHARS) {
      // Even the newest line alone is over budget: clip it rather than drop it.
      kept.unshift({ ...message, content: message.content.slice(0, CHAT_HISTORY_MAX_CHARS) });
      truncated = true;
      break;
    }
    kept.unshift(message);
    used += line.length;
  }
  if (index >= 0) truncated = true;
  return {
    text: kept.map(message => `[${message.role}] ${message.content}`).join('\n'),
    messageCount: kept.length,
    truncated,
  };
}

/** Selected skill manuals as delimited sections, sharing the skill budget. */
export function buildChatSkillsSection(skills: readonly ChatSkillInput[]): string | undefined {
  const sections: string[] = [];
  let skillBudget = CHAT_SKILL_MAX_CHARS;
  for (const skill of skills) {
    const body = (skill.instructions ?? '').trim();
    if (!body || skillBudget <= 0) continue;
    const clipped = body.length > skillBudget ? body.slice(0, skillBudget) : body;
    skillBudget -= clipped.length;
    sections.push(`[技能: ${skill.id}]\n${clipped}`);
  }
  return sections.length > 0 ? sections.join('\n\n') : undefined;
}

/**
 * Assemble the prompt: identity → skills → recent transcript → this turn.
 * The transcript keeps the newest lines that fit the budget (characters are a
 * cheap proxy for argv bytes; macOS caps a single argument at 256KB).
 */
export function buildChatPrompt(input: ChatPromptInput): string {
  const sections: string[] = [];

  const identity = (input.systemPrompt ?? '').trim();
  if (identity) sections.push(`[身份]\n${identity}`);

  const skillsText = buildChatSkillsSection(input.skills);
  if (skillsText) sections.push(skillsText);

  const projectionText = (input.projectionText ?? '').trim();
  if (projectionText) sections.push(projectionText);

  // CHAT-TG-05: task-group projection is the only context boundary; raw
  // history is never appended alongside it.
  const history = projectionText
    ? { text: '', messageCount: 0, truncated: false }
    : buildChatHistorySection(input.history);
  if (history.text) {
    sections.push(
      `[对话历史]\n${history.text}${history.truncated ? '\n（较早的历史超出预算，已截断）' : ''}`,
    );
  }

  sections.push(`[本轮]\n${input.userText.trim()}`);
  return sections.join('\n\n');
}

export class ChatRateLimited extends RunFailure {
  /** True when some body text or a tool side effect already happened. */
  readonly producedOutput: boolean;

  constructor(message: string, readonly runtime: string, options: { producedOutput?: boolean } = {}) {
    super('rate_limit', message);
    this.name = 'ChatRateLimited';
    this.producedOutput = options.producedOutput ?? false;
  }
}

export interface ChatTurnResult {
  output: string;
  runtime: string;
  /** Primary runtime selected before a rate-limit fallback. */
  requestedRuntime: string;
  durationMs: number;
  exitCode: number | null;
  dir: string;
}

export interface ChatTurnExecutorDeps {
  spawn: ChatTurnSpawn;
  resolveAdapter: (id: string) => ChatTurnRuntimeAdapter | undefined;
  /** Root of the per-turn scratch directories, e.g. `data/chat-runs`. */
  runsRoot: string;
  /** Runtime used when the conversation names none. */
  defaultRuntime: string;
  /** Runtime tried once when the primary one is throttled. Empty disables fallback. */
  fallbackRuntime?: string | undefined;
  timeoutMs?: number | undefined;
  now?: (() => Date) | undefined;
  /** Extra env handed to the runtime (the board URL for the board skill). */
  env?: (() => Record<string, string>) | undefined;
}

export interface ChatTurnInput {
  conversation: Conversation;
  systemPrompt?: string | undefined;
  skills: readonly ChatSkillInput[];
  /** CHAT-TG-05: task-group projected context block (replaces raw history). */
  projectionText?: string | undefined;
  history: readonly ChatMessage[];
  userText: string;
  /** Per-turn override; falls back to the conversation's runtime. */
  runtimeId?: string | undefined;
  /** External cancellation (org task worker deadline / cancel). */
  signal?: AbortSignal | undefined;
  /** When set, the runtime runs directly in this existing directory (e.g. a task worktree) instead of a fresh scratch dir. */
  cwdOverride?: string | undefined;
}

export interface ChatTurnExecutor {
  run(input: ChatTurnInput): Promise<ChatTurnResult>;
}

export function createChatTurnExecutor(deps: ChatTurnExecutorDeps): ChatTurnExecutor {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_CHAT_TURN_TIMEOUT_MS;
  const now = deps.now ?? (() => new Date());

  async function attempt(runtime: string, input: ChatTurnInput): Promise<Omit<ChatTurnResult, 'requestedRuntime'>> {
    const adapter = deps.resolveAdapter(runtime);
    if (!adapter) {
      throw new RunFailure('runtime_missing', `chat names runtime "${runtime}", which is not registered`);
    }
    const startedAt = now();
    const overrideDir = input.cwdOverride?.trim();
    const dir = overrideDir
      ? overrideDir
      : join(
          deps.runsRoot,
          input.conversation.id,
          startedAt.toISOString().replace(/[:.]/g, '-'),
        );
    if (overrideDir) {
      if (!existsSync(dir) || !statSync(dir).isDirectory()) {
        throw new RunFailure('exit_error', `chat working directory does not exist: ${dir}`);
      }
    } else {
      mkdirSync(dir, { recursive: true });
    }

    const prompt = buildChatPrompt({
      systemPrompt: input.systemPrompt,
      skills: input.skills,
      ...(input.projectionText ? { projectionText: input.projectionText } : {}),
      history: input.history,
      userText: input.userText,
    });
    const argv = adapter.buildCommand(prompt, dir);
    adapter.materialize?.(prompt, dir);

    const controller = new AbortController();
    const outerSignal = input.signal;
    const onOuterAbort = (): void => controller.abort();
    if (outerSignal) {
      if (outerSignal.aborted) controller.abort();
      else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // M10c: the one-shot child gets base keys + its runtime's allow-list +
      // safe extras only, never the inherited process.env that carries
      // ZEUS_*TOKEN*, DB paths or cloud credentials. 'replace' stops hostSpawn
      // from layering that allow-list back over the host environment.
      const env = buildChatChildEnv({ runtimeId: runtime, extraEnv: deps.env?.() });
      const result = await deps.spawn(argv, {
        cwd: dir,
        signal: controller.signal,
        timeoutMs,
        env,
        envMode: 'replace',
      });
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
      const throttle = detectRateLimit(text);
      if (throttle.limited) throw new ChatRateLimited(describeRateLimit(throttle, runtime), runtime);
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
      outerSignal?.removeEventListener('abort', onOuterAbort);
    }
  }

  return {
    async run(input: ChatTurnInput): Promise<ChatTurnResult> {
      const primary = (input.runtimeId ?? input.conversation.runtimeId ?? '').trim() || deps.defaultRuntime;
      try {
        return { ...(await attempt(primary, input)), requestedRuntime: primary };
      } catch (error) {
        const fallback = (deps.fallbackRuntime ?? '').trim();
        const retryable = error instanceof ChatRateLimited && fallback.length > 0 && fallback !== primary;
        if (!retryable) throw error;
        try {
          return { ...(await attempt(fallback, input)), requestedRuntime: primary };
        } catch (second) {
          const first = error instanceof Error ? error.message : String(error);
          const next = second instanceof Error ? second.message : String(second);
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