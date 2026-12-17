/**
 * T0-M9b: executes one direct-message turn and returns the agent's answer.
 *
 * Same shape as the scheduled-prompt executor (a runtime spawned in a scratch
 * directory, rate-limit fallback once, failure classification) with two
 * deliberate differences:
 *   - the prompt carries the employee's identity, the selected skill manuals
 *     and the recent transcript, because none of the registered harnesses
 *     resume a session (`sessionResume: false` across the registry);
 *   - the spawned runtime gets `ZEUS_BOARD_URL` / `ZEUS_BOARD_TOKEN` in its
 *     environment so the Apollo board skill can actually call the board.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RuntimeCommandPolicy } from '../../execution/apollo/agent-runtime/runtime-registry.js';
import { describeRateLimit, detectRateLimit } from '../../execution/apollo/agent-runtime/rate-limit.js';
import { classifyRunFailure, RunFailure } from './run-failure.js';
import { PROMPT_OUTPUT_LIMIT, stripRuntimeBanner, type PromptSpawnResult } from './scheduled-prompt-exec.js';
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
  history: readonly ChatMessage[];
  userText: string;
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

  let skillBudget = CHAT_SKILL_MAX_CHARS;
  for (const skill of input.skills) {
    const body = (skill.instructions ?? '').trim();
    if (!body || skillBudget <= 0) continue;
    const clipped = body.length > skillBudget ? body.slice(0, skillBudget) : body;
    skillBudget -= clipped.length;
    sections.push(`[技能: ${skill.id}]\n${clipped}`);
  }

  const transcript = input.history.filter(m => m.role === 'user' || m.role === 'agent');
  const kept: ChatMessage[] = [];
  let used = 0;
  for (let index = transcript.length - 1; index >= 0 && kept.length < CHAT_HISTORY_MAX_MESSAGES; index -= 1) {
    const message = transcript[index];
    if (!message) continue;
    const line = `[${message.role}] ${message.content}`;
    if (used + line.length > CHAT_HISTORY_MAX_CHARS && kept.length > 0) break;
    if (line.length > CHAT_HISTORY_MAX_CHARS) {
      // Even the newest line alone is over budget: clip it rather than drop it.
      kept.unshift({ ...message, content: message.content.slice(0, CHAT_HISTORY_MAX_CHARS) });
      break;
    }
    kept.unshift(message);
    used += line.length;
  }
  if (kept.length > 0) {
    sections.push(`[对话历史]\n${kept.map(m => `[${m.role}] ${m.content}`).join('\n')}`);
  }

  sections.push(`[本轮]\n${input.userText.trim()}`);
  return sections.join('\n\n');
}

export class ChatRateLimited extends RunFailure {
  constructor(
    message: string,
    readonly runtime: string,
  ) {
    super('rate_limit', message);
    this.name = 'ChatRateLimited';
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
  /** Extra env handed to the runtime (board URL + token for the board skill). */
  env?: (() => Record<string, string>) | undefined;
}

export interface ChatTurnInput {
  conversation: Conversation;
  systemPrompt?: string | undefined;
  skills: readonly ChatSkillInput[];
  history: readonly ChatMessage[];
  userText: string;
  /** Per-turn override; falls back to the conversation's runtime. */
  runtimeId?: string | undefined;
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
    const dir = join(
      deps.runsRoot,
      input.conversation.id,
      startedAt.toISOString().replace(/[:.]/g, '-'),
    );
    mkdirSync(dir, { recursive: true });

    const prompt = buildChatPrompt({
      systemPrompt: input.systemPrompt,
      skills: input.skills,
      history: input.history,
      userText: input.userText,
    });
    const argv = adapter.buildCommand(prompt, dir);
    adapter.materialize?.(prompt, dir);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await deps.spawn(argv, {
        cwd: dir,
        signal: controller.signal,
        timeoutMs,
        ...(deps.env ? { env: deps.env() } : {}),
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