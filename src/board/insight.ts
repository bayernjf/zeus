/**
 * T0-M10e: read-only board diagnostics for the card face and the detail view.
 *
 * The board list already carries everything a card needs (origin / execution /
 * repo / assignee / updatedAt). The detail page needs a few derived facts that
 * only the org task / run record know: what the audit gate said, why a run
 * failed in human words, and the run's worktree/output summary. Everything
 * here is pure and additive — no route writes, existing board payloads stay
 * valid for CLI / nudge / scheduled callers.
 */
import type { ApolloRunRecord } from '../execution/apollo/store/run-evidence.js';
import type { OrgTask } from '../core/org/types.js';
import type { BoardTask } from './model.js';

export interface BoardSourceInfo {
  kind: 'nudge' | 'origin' | 'none';
  label: string;
  originType?: string | undefined;
  /** True when nudge was recognised from the description because origin was not written. */
  implicit?: boolean | undefined;
}

export interface NudgeLocation {
  pageUrl?: string | undefined;
  element?: string | undefined;
  text?: string | undefined;
  viewport?: string | undefined;
  repo?: string | undefined;
  screenshot?: string | undefined;
}

export interface BoardGateInfo {
  profile: string;
  status: string;
  passed?: number | undefined;
  total?: number | undefined;
  failed?: number | undefined;
  requiredFailures?: number | undefined;
  exitCode?: number | null | undefined;
  error?: string | undefined;
}

export type BoardFailureKind = 'gate' | 'config' | 'timeout' | 'exit' | 'dispatch' | 'cancelled' | 'unknown';

export interface BoardFailureInfo {
  kind: BoardFailureKind;
  title: string;
  detail: string;
  hint: string;
  raw?: string | undefined;
  exitCode?: number | null | undefined;
}

export interface BoardRunInfo {
  orgTaskId: string;
  orgStatus: string;
  runtimeId: string;
  repo: string;
  baseRef: string;
  employeeId?: string | undefined;
  attempts?: number | undefined;
  startedAt?: string | undefined;
  durationMs?: number | undefined;
  worktree?: string | undefined;
  outputTail?: string | undefined;
  outputTruncated?: boolean | undefined;
}

export interface BoardDiagnostics {
  source: BoardSourceInfo;
  nudge?: NudgeLocation | undefined;
  gate?: BoardGateInfo | undefined;
  failure?: BoardFailureInfo | undefined;
  run?: BoardRunInfo | undefined;
}

const NUDGE_SCOPE_PHRASE = /只修改 zeus 当前隔离 worktree|Change only the current isolated zeus worktree/;

/** True when a description carries the structured shape nudge writes. */
export function looksLikeNudgeDescription(description: string | undefined): boolean {
  const text = description ?? '';
  if (!text) return false;
  if (NUDGE_SCOPE_PHRASE.test(text)) return true;
  const locate = /^##\s+(定位|Where)\s*$/m.test(text);
  const evidence = /^##\s+(证据|Evidence)\s*$/m.test(text);
  const scope = /^##\s+(约束|Scope)\s*$/m.test(text);
  const locateField = /^-\s*(页面|Page|元素|Element|截图|Screenshot)[^\n:：]*[:：]/m.test(text);
  return (locate && evidence) || (locate && locateField) || (scope && locateField);
}

export function detectBoardSource(task: BoardTask): BoardSourceInfo {
  const origin = task.origin;
  if (origin) {
    if (/nudge/i.test(origin.id) || /nudge/i.test(origin.name)) {
      return { kind: 'nudge', label: 'nudge', originType: origin.type };
    }
    return { kind: 'origin', label: origin.name || origin.id, originType: origin.type };
  }
  if (looksLikeNudgeDescription(task.description)) {
    return { kind: 'nudge', label: 'nudge', implicit: true };
  }
  return { kind: 'none', label: '' };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Capture one `- Label: value` / `- Label：value` line from a nudge description. */
function captureField(description: string, labels: readonly string[]): string | undefined {
  for (const label of labels) {
    const rx = new RegExp(`^-\\s*${escapeRegExp(label)}[^\\n:：]*[:：]\\s*(.+)$`, 'm');
    const match = rx.exec(description);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function stripBackticks(value: string): string {
  const trimmed = value.trim();
  const match = /^`([\s\S]+)`$/.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

function selectorFromElementLine(value: string): string {
  const tick = /`([^`]+)`/.exec(value);
  if (tick?.[1]) return tick[1].trim();
  return stripBackticks(value);
}

/** Parse the locate/evidence fields nudge embeds in a card description. */
export function parseNudgeCapture(description: string | undefined): NudgeLocation | undefined {
  const text = description ?? '';
  if (!text) return undefined;
  const pageUrl = captureField(text, ['页面', 'Page']);
  const elementRaw = captureField(text, ['元素', 'Element']);
  const elementText = captureField(text, ['文本', 'Text']);
  const viewport = captureField(text, ['视口', 'Viewport']);
  const repo = captureField(text, ['仓库', 'Repo']);
  const screenshotRaw = captureField(text, ['截图', 'Screenshot']);
  const nudge: NudgeLocation = {
    ...(pageUrl ? { pageUrl: stripBackticks(pageUrl) } : {}),
    ...(elementRaw ? { element: selectorFromElementLine(elementRaw) } : {}),
    ...(elementText ? { text: elementText } : {}),
    ...(viewport ? { viewport } : {}),
    ...(repo ? { repo: stripBackticks(repo) } : {}),
    ...(screenshotRaw ? { screenshot: stripBackticks(screenshotRaw) } : {}),
  };
  return Object.keys(nudge).length > 0 ? nudge : undefined;
}

function gateInfoFrom(result: unknown): BoardGateInfo | undefined {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return undefined;
  const raw = (result as { auditGate?: unknown }).auditGate;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const gate = raw as Record<string, unknown>;
  const profile = typeof gate.profile === 'string' && gate.profile.trim() ? gate.profile.trim() : 'gate';
  const status = typeof gate.status === 'string' ? gate.status : 'unknown';
  const info: BoardGateInfo = { profile, status };
  if (gate.summary && typeof gate.summary === 'object' && !Array.isArray(gate.summary)) {
    const summary = gate.summary as Record<string, unknown>;
    if (typeof summary.passed === 'number') info.passed = summary.passed;
    if (typeof summary.total === 'number') info.total = summary.total;
    if (typeof summary.failed === 'number') info.failed = summary.failed;
    if (typeof summary.requiredFailures === 'number') info.requiredFailures = summary.requiredFailures;
  }
  if (gate.exitCode === null || typeof gate.exitCode === 'number') info.exitCode = gate.exitCode;
  if (typeof gate.error === 'string' && gate.error.trim()) info.error = gate.error.trim();
  return info;
}

/** Fallback when the org task is unavailable: read the `gate …` line evidence carries. */
function gateFromEvidence(evidence: string | null | undefined): BoardGateInfo | undefined {
  if (!evidence) return undefined;
  const match = /^gate\s+(\S+)\s+(\S+)(?:\s+(\d+)\/(\d+))?/m.exec(evidence);
  if (!match) return undefined;
  return {
    profile: match[1]!,
    status: match[2]!,
    ...(match[3] !== undefined ? { passed: Number(match[3]) } : {}),
    ...(match[4] !== undefined ? { total: Number(match[4]) } : {}),
  };
}

function evidenceError(evidence: string | null | undefined): string | undefined {
  if (!evidence) return undefined;
  const match = /^error:\s*(.+)$/m.exec(evidence);
  return match?.[1]?.trim() || undefined;
}

function evidenceOutput(evidence: string | null | undefined): string | undefined {
  if (!evidence) return undefined;
  const match = /^output(?:\s*\(tail\))?:\s*\n([\s\S]+)$/m.exec(evidence);
  return match?.[1]?.trim() || undefined;
}

function evidenceWorktree(evidence: string | null | undefined): string | undefined {
  if (!evidence) return undefined;
  const match = /^worktree\s+(.+)$/m.exec(evidence);
  return match?.[1]?.trim() || undefined;
}

function clipRaw(raw: string | undefined): string | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  const LIMIT = 2000;
  return text.length > LIMIT ? `${text.slice(0, LIMIT)}…` : text;
}

function firstLine(text: string): string {
  return text.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? '';
}

function extractExitCode(corpus: string): number | undefined {
  const match = /(?:exited with code|exit code|退出码)\s*[:=]?\s*(\d+)/i.exec(corpus);
  return match ? Number(match[1]) : undefined;
}

function gateOutputTailFrom(task: BoardTask, orgTask: OrgTask | undefined): string | undefined {
  const result = orgTask?.result;
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    const gate = (result as { auditGate?: { outputTail?: unknown } }).auditGate;
    // The gate's own output is what explains a gate failure. The runtime's
    // agent output can mention words like "timeout" in prose and must not be
    // mistaken for the gate's diagnosis.
    if (gate && typeof gate.outputTail === 'string' && gate.outputTail.trim()) return gate.outputTail;
  }
  return evidenceOutput(task.evidence);
}

export interface DiagnoseFailureInput {
  task: BoardTask;
  orgTask?: OrgTask | undefined;
  run?: ApolloRunRecord | undefined;
  gate?: BoardGateInfo | undefined;
}

/**
 * Turn the raw run error / gate record / output into a human explanation plus
 * a concrete next step. Order matters: a failed gate often also has a non-zero
 * exit code, and a missing audit config surfaces inside the gate output, so
 * the specific causes are tested before the generic exit-code bucket.
 */
export function diagnoseBoardFailure(input: DiagnoseFailureInput): BoardFailureInfo | undefined {
  const { task, orgTask, run, gate } = input;
  const evidence = task.evidence ?? undefined;
  const orgFailed = orgTask?.status === 'failed';
  const orgCancelled = orgTask?.status === 'cancelled';
  const dispatchFailed = !!evidence && /^dispatch failed:/m.test(evidence);
  const evidenceSaysFailed = !!evidence && /^error:/m.test(evidence);
  if (task.status !== 'blocked' && !orgFailed && !orgCancelled && !evidenceSaysFailed) return undefined;

  const error = (orgTask?.error ?? evidenceError(evidence) ?? '').trim();
  const gateOutput = gateOutputTailFrom(task, orgTask)?.trim() ?? '';
  const runOutput = run?.artifacts.output?.trim() ?? '';
  const output = gateOutput || runOutput || evidenceOutput(evidence)?.trim() || '';
  const gateError = gate?.error?.trim() ?? '';
  // Gate failures are explained by the gate's own error/output. Only non-gate
  // failures fall back to the runtime output for classification.
  const corpus = [error, gateError, gateOutput].filter(Boolean).join('\n');
  const raw = clipRaw(output || undefined);

  if (/audit\.config\.json/i.test(corpus) && /(not found|missing|no such file|enoent|找不到|不存在|缺失)/i.test(corpus)) {
    const configLine = corpus.split(/\r?\n/).map(l => l.trim()).find(l => /audit\.config\.json/i.test(l));
    return {
      kind: 'config',
      title: '缺少 audit.config.json',
      detail: `审计门禁读不到配置文件：${configLine || firstLine(error || gateError || output) || 'audit.config.json not found'}`,
      hint: '在仓库根目录补上 audit.config.json（或修正审计门禁的 config 路径），然后重新派发。',
      ...(raw ? { raw } : {}),
    };
  }

  if (gate?.status === 'failed' || /audit gate failed/i.test(corpus)) {
    const profile = gate?.profile ?? 'gate';
    const gateCorpus = [gateError, gateOutput, error].filter(Boolean).join('\n');
    if (/timed?\s*out|timeout|超时/i.test(gateCorpus)) {
      return {
        kind: 'timeout',
        title: '门禁运行超时',
        detail: `审计门禁 ${profile} 超时，未能在时限内给出结果。`,
        hint: '检查门禁命令耗时或提高超时阈值，然后重新派发。',
        ...(raw ? { raw } : {}),
      };
    }
    if (gate && typeof gate.failed === 'number' && typeof gate.total === 'number') {
      const required = typeof gate.requiredFailures === 'number' ? `，其中 ${gate.requiredFailures} 项必选` : '';
      return {
        kind: 'gate',
        title: '门禁未通过',
        detail: `${gate.total} 项检查中 ${gate.failed} 项失败${required}（${gate.passed ?? Math.max(0, gate.total - gate.failed)}/${gate.total} 通过）。`,
        hint: '打开门禁报告或原始输出定位失败项，修复后重新派发。',
        ...(raw ? { raw } : {}),
      };
    }
    return {
      kind: 'gate',
      title: '门禁未通过',
      detail: gateError || error || `门禁退出码 ${gate?.exitCode ?? 'null'}`,
      hint: '查看门禁原始输出定位失败项，修复后重新派发。',
      ...(raw ? { raw } : {}),
    };
  }

  if (orgCancelled) {
    return {
      kind: 'cancelled',
      title: '运行已取消',
      detail: error || '这次运行被取消，没有产出结果。',
      hint: '需要的话直接重新派发。',
      ...(raw ? { raw } : {}),
    };
  }

  if (dispatchFailed) {
    const line = evidence!.split(/\r?\n/).map(l => l.trim()).find(l => l.startsWith('dispatch failed:')) ?? 'dispatch failed';
    return {
      kind: 'dispatch',
      title: '派发失败',
      detail: line.replace(/^dispatch failed:\s*/, ''),
      hint: '检查仓库、员工与运行时配置，修正后重新派发。',
    };
  }

  if (orgFailed && (orgTask?.failedKind === 'timeout' || run?.artifacts.timedOut || /timed?\s*out|timeout|deadline exceeded|超时/i.test(corpus))) {
    return {
      kind: 'timeout',
      title: '运行超时',
      detail: error || '运行超过时限被终止。',
      hint: '缩小任务范围、拆小改动或提高超时后重新派发。',
      ...(raw ? { raw } : {}),
    };
  }

  const exitCode = extractExitCode(corpus);
  if (exitCode !== undefined || /exited with code|exit code/i.test(corpus)) {
    const codeText = exitCode !== undefined ? String(exitCode) : '?';
    const outputLine = firstLine(output);
    return {
      kind: 'exit',
      title: `CLI 异常退出（退出码 ${codeText}）`,
      detail: error || outputLine || '运行时以非零状态退出。',
      hint: '查看原始输出末尾的报错定位原因，修复后重新派发。',
      exitCode: exitCode ?? null,
      ...(raw ? { raw } : {}),
    };
  }

  if (task.status === 'blocked' && !orgFailed && !evidence) {
    return {
      kind: 'unknown',
      title: '卡片被阻塞',
      detail: '这张卡片没有关联的运行失败记录。',
      hint: '补充仓库与指派后可重新派发。',
    };
  }

  const detail = error || firstLine(output) || firstLine(evidence ?? '') || '未提供失败原因。';
  return {
    kind: 'unknown',
    title: '运行失败',
    detail,
    hint: '查看原始输出定位原因，修复后重新派发。',
    ...(raw ? { raw } : {}),
  };
}

function buildRunInfo(
  task: BoardTask,
  orgTask: OrgTask | undefined,
  run: ApolloRunRecord | undefined,
): BoardRunInfo | undefined {
  if (!task.execution) return undefined;
  const info: BoardRunInfo = {
    orgTaskId: task.execution.orgTaskId,
    orgStatus: orgTask?.status ?? 'unknown',
    runtimeId: task.execution.runtimeId,
    repo: task.execution.repo,
    baseRef: task.execution.baseRef,
  };
  if (orgTask?.employeeId) info.employeeId = orgTask.employeeId;
  if (typeof orgTask?.attempts === 'number') info.attempts = orgTask.attempts;
  if (orgTask?.workspacePath) info.worktree = orgTask.workspacePath;
  if (orgTask?.outcome?.startedAt) info.startedAt = orgTask.outcome.startedAt;
  if (typeof orgTask?.outcome?.durationMs === 'number') info.durationMs = orgTask.outcome.durationMs;
  if (run) {
    const startedAt = run.artifacts.startedAt;
    if (startedAt) info.startedAt = startedAt;
    if (typeof run.artifacts.durationMs === 'number') info.durationMs = run.artifacts.durationMs;
    const raw = run.artifacts.output?.trim();
    if (raw) {
      const LIMIT = 1200;
      info.outputTail = raw.length > LIMIT ? raw.slice(-LIMIT) : raw;
      info.outputTruncated = run.artifacts.outputTruncated || raw.length > LIMIT;
    }
  }
  if (!info.worktree) {
    const fromEvidence = evidenceWorktree(task.evidence);
    if (fromEvidence) info.worktree = fromEvidence;
  }
  return info;
}

export interface BoardDiagnosticsDeps {
  org: { getTask(id: string): OrgTask };
  runs?: { listRuns(orgTaskId: string): readonly ApolloRunRecord[] } | undefined;
}

/** Build the full read-only diagnostics record for a card. */
export function boardDiagnosticsForTask(
  task: BoardTask,
  deps?: BoardDiagnosticsDeps | undefined,
): BoardDiagnostics {
  const source = detectBoardSource(task);
  const nudge = source.kind === 'nudge' ? parseNudgeCapture(task.description) : undefined;
  let orgTask: OrgTask | undefined;
  let run: ApolloRunRecord | undefined;
  if (task.execution && deps) {
    try {
      orgTask = deps.org.getTask(task.execution.orgTaskId);
    } catch {
      orgTask = undefined;
    }
    try {
      run = deps.runs?.listRuns(task.execution.orgTaskId).at(-1);
    } catch {
      run = undefined;
    }
  }
  const gate = gateInfoFrom(orgTask?.result) ?? gateFromEvidence(task.evidence);
  const failure = diagnoseBoardFailure({
    task,
    ...(orgTask ? { orgTask } : {}),
    ...(run ? { run } : {}),
    ...(gate ? { gate } : {}),
  });
  const runInfo = buildRunInfo(task, orgTask, run);
  return {
    source,
    ...(nudge ? { nudge } : {}),
    ...(gate ? { gate } : {}),
    ...(failure ? { failure } : {}),
    ...(runInfo ? { run: runInfo } : {}),
  };
}