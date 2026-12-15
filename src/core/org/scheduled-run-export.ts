/**
 * Turn a scheduled run into a file a person can keep.
 *
 * A scheduled prompt answers with text that lives only in SQLite and in the
 * result dialog's clipboard button; the daily word list is the canonical case
 * of something worth keeping as a file. This module is pure so the shape of
 * the markdown and the filename can be pinned by tests, while the HTTP layer
 * stays a thin wrapper around it.
 */
import type { ScheduledPrompt } from './scheduled-prompts.js';
import { RUN_FAILURE_HINTS, RUN_FAILURE_LABELS } from './run-failure.js';
import type { ScheduledPromptRun } from '../persistence/sqlite-scheduled-prompt-store.js';

export interface ExportOptions {
  /** Wall clock for the trailing "exported at" line; injected so tests are stable. */
  now?: Date | undefined;
  /** IANA zone for the human timestamps; defaults to `prompt.timezone`, then the host zone. */
  timeZone?: string | undefined;
}

/** Characters no common filesystem accepts, plus control codes. */
const UNSAFE_FILENAME = /[\\/:*?"<>|\u0000-\u001f]/g;

function zoneOf(prompt: ScheduledPrompt, options: ExportOptions): string {
  return options.timeZone ?? prompt.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
}

/** `2026-12-15 20:00:12` in the prompt's zone, or the raw ISO when unparseable. */
function stamp(iso: string, timeZone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(at);
  } catch {
    // An unknown zone must not fail the export; the raw ISO is still readable.
    return iso;
  }
}

/** `20261215-2000`, the part of the name that sorts chronologically. */
function fileStamp(iso: string, timeZone: string): string {
  const human = stamp(iso, timeZone);
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(human)) return 'run';
  return `${human.slice(0, 10).replace(/-/g, '')}-${human.slice(11, 13)}${human.slice(14, 16)}`;
}

/**
 * `<prompt name>-<yyyyMMdd-HHmm>.md`, safe for macOS, Windows and Linux.
 *
 * The name is kept in the prompt's own language: this file lands in the
 * operator's downloads folder, not in a URL path, so a Chinese name is a
 * feature rather than a problem.
 */
export function exportRunFilename(
  prompt: ScheduledPrompt,
  run: ScheduledPromptRun,
  options: ExportOptions = {},
): string {
  const zone = zoneOf(prompt, options);
  const base = (prompt.name || prompt.id).replace(UNSAFE_FILENAME, '-').replace(/\s+/g, ' ').trim();
  const clipped = base.length > 60 ? base.slice(0, 60).trim() : base;
  return `${clipped || 'scheduled-run'}-${fileStamp(run.firedAt, zone)}.md`;
}

function statusLine(run: ScheduledPromptRun): string {
  if (run.error) {
    const label = run.failureKind ? RUN_FAILURE_LABELS[run.failureKind] : '';
    return label ? `失败（${label}）：${run.error}` : `失败：${run.error}`;
  }
  if (run.output && run.output.trim()) return '成功';
  return '成功（没有产出文本）';
}

/**
 * The whole answer as markdown: a short header that says which prompt fired
 * when, a rule, then the runtime's own text untouched. Nothing is reflowed —
 * a table the model produced must survive the trip to disk byte for byte.
 */
export function exportRunMarkdown(
  prompt: ScheduledPrompt,
  run: ScheduledPromptRun,
  options: ExportOptions = {},
): string {
  const zone = zoneOf(prompt, options);
  const now = options.now ?? new Date();
  const lines = [
    `# ${prompt.name || prompt.id}`,
    '',
    `- 定时任务：${prompt.id}`,
    `- 触发：${run.trigger === 'manual' ? '手动' : '定时'}`,
    `- 运行时间：${stamp(run.firedAt, zone)}（${zone}）`,
    `- 运行时：${run.runtime ?? '未记录'}${run.durationMs != null ? ` · ${Math.round(run.durationMs / 1000)} 秒` : ''}`,
    `- 状态：${statusLine(run)}`,
    ...(run.error && run.failureKind ? [`- 怎么处理：${RUN_FAILURE_HINTS[run.failureKind]}`] : []),
    '',
    '---',
    '',
    run.output && run.output.trim() ? run.output.trim() : '_这次没有产出文本。_',
    '',
    '---',
    '',
    `导出时间：${stamp(now.toISOString(), zone)}`,
    '',
  ];
  return lines.join('\n');
}

/** RFC 5987 `filename*` value, so a Chinese name survives the header. */
export function contentDisposition(filename: string, fallback = 'scheduled-run.md'): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii || fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}