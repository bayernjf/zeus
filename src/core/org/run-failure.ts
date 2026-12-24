/**
 * Why a scheduled run failed, in a form the operator can act on.
 *
 * Before this, a failed run kept one string: the CLI's last 400 characters or
 * a wall of the runtime's own chatter. Two failures that need opposite
 * responses looked identical — "the provider throttled us, wait an hour" and
 * "the CLI is logged out, log in once" both read as `runtime "codebuddy"
 * exited 1: ...`. The kind is derived where the failure happens (the executor
 * throws errors that already know their kind) and falls back to reading the
 * message, so rows written before this existed still classify as well as their
 * text allows.
 */

import { unknownText } from '../../util/unknown-text.js';

export type RunFailureKind =
  /** Provider said 429 / the CLI printed a throttle notice and never answered. */
  | 'rate_limit'
  /** Missing, expired or rejected credentials; someone must log in once. */
  | 'auth'
  /** Wall-clock deadline elapsed; the prompt is too big or the CLI hung. */
  | 'timeout'
  /** The prompt names a runtime that is not registered on this machine. */
  | 'runtime_missing'
  /** Clean exit, nothing to read: usually silence right before a throttle. */
  | 'empty_output'
  /** Non-zero exit with some text; the message itself is the evidence. */
  | 'exit_error'
  /**
   * The process went away while the runtime was still answering (restart,
   * crash, kill). The run had no verdict of its own, so the boot reconcile
   * writes this instead of leaving it "running" forever.
   */
  | 'interrupted'
  /** Nothing matched. The message is all we have. */
  | 'unknown';

const KINDS: readonly RunFailureKind[] = [
  'rate_limit',
  'auth',
  'timeout',
  'runtime_missing',
  'empty_output',
  'exit_error',
  'interrupted',
  'unknown',
];

/** Short Chinese label for tables and rows. */
export const RUN_FAILURE_LABELS: Record<RunFailureKind, string> = {
  rate_limit: '限流',
  auth: '鉴权',
  timeout: '超时',
  runtime_missing: '运行时缺失',
  empty_output: '空输出',
  exit_error: '异常退出',
  interrupted: '中断',
  unknown: '未知',
};

/** One sentence saying what to do about it, not what happened. */
export const RUN_FAILURE_HINTS: Record<RunFailureKind, string> = {
  rate_limit: '被模型供应商限流。等一小时左右重跑，或者给这个任务配一个备用运行时。',
  auth: '运行时没登录或凭证已失效。在终端里手动登录一次这个 CLI，再手动跑一次确认。',
  timeout: '超过了单次运行的时限。多半是指令太重或 CLI 卡住，把指令拆小再试。',
  runtime_missing: '任务指定的运行时不在这台机器上。检查名字，或者重新安装后再跑。',
  empty_output: '运行时正常退出但没有输出。先看上一次运行，常见原因是限流前的静默失败。',
  exit_error: '运行时以非零状态退出。看错误正文的最后几百个字符，那通常就是真正的原因。',
  interrupted: '进程在运行时退出了，这次运行没有跑完。手动重跑一次即可。',
  unknown: '没能归类。看错误正文，如果反复出现就该给它补一条归类规则。',
};

export function isRunFailureKind(value: unknown): value is RunFailureKind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value);
}

/**
 * An error that already knows its class. Thrown by the executor so the runner
 * never has to guess from prose it just composed itself.
 */
export class RunFailure extends Error {
  readonly kind: RunFailureKind;

  constructor(kind: RunFailureKind, message: string, opts: { cause?: unknown } = {}) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'RunFailure';
    this.kind = kind;
  }
}

/**
 * Fallback patterns for errors that arrive as plain strings: rows written
 * before the kind existed, and anything thrown by code we do not own.
 * Order matters — a throttled CLI often also exits non-zero, so limit checks
 * run before the exit-code one.
 */
const PATTERNS: readonly { kind: RunFailureKind; test: RegExp }[] = [
  { kind: 'rate_limit', test: /429|rate.?limit|too many requests|throttl|quota|限流|频率限制/i },
  { kind: 'auth', test: /401|403|unauthoriz|forbidden|invalid api key|not logged in|no credentials?|未登录|鉴权|认证失败|凭证/i },
  { kind: 'timeout', test: /timed out|timeout|deadline|wall-clock|wall clock|超时/i },
  { kind: 'runtime_missing', test: /not registered|command not found|no such file or directory|ENOENT|未安装|找不到运行时/i },
  { kind: 'empty_output', test: /produced no output|no output|空输出/i },
  { kind: 'exit_error', test: /exited \d|exit code|non-zero|异常退出/i },
];

export function classifyRunFailure(error: unknown): RunFailureKind {
  const declared = (error as { kind?: unknown } | null | undefined)?.kind;
  if (isRunFailureKind(declared)) return declared;
  const message = error instanceof Error ? error.message : unknownText(error ?? '');
  for (const rule of PATTERNS) {
    if (rule.test.test(message)) return rule.kind;
  }
  return 'unknown';
}

/** `限流：被模型供应商限流。等一小时左右重跑…` — label and hint on one line. */
export function describeRunFailure(kind: RunFailureKind): string {
  return `${RUN_FAILURE_LABELS[kind]}：${RUN_FAILURE_HINTS[kind]}`;
}