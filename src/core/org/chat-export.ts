/**
 * Turn one chat conversation into a markdown file a person can keep.
 *
 * Answers live only in SQLite and in the supervisor window; a long decision
 * trail is worth keeping as a file. This module is pure so the markdown shape
 * and the filename can be pinned by tests, while the HTTP layer stays a thin
 * wrapper around it.
 */
import type { ChatMessage, Conversation } from './chat-store.js';
import { RUN_FAILURE_LABELS } from './run-failure.js';

export interface ChatExportOptions {
  /** Wall clock for the trailing "exported at" line; injected so tests are stable. */
  now?: Date | undefined;
  /** IANA zone for the human timestamps; defaults to the host zone. */
  timeZone?: string | undefined;
  /** Roster name for the conversation's employee, when the caller can resolve it. */
  employeeName?: string | undefined;
}

/** Characters no common filesystem accepts, plus control codes. */
const UNSAFE_FILENAME = /[\\/:*?"<>|\u0000-\u001f]/g;

const CHAT_ROLE_LABELS: Record<ChatMessage['role'], string> = {
  user: '用户',
  agent: '助手',
  system: '系统',
};

function zoneOf(options: ChatExportOptions): string {
  return options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
}

/** `2026-12-15 20:00:12` in the export zone, or the raw ISO when unparseable. */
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
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(human)) return 'chat';
  return `${human.slice(0, 10).replace(/-/g, '')}-${human.slice(11, 13)}${human.slice(14, 16)}`;
}

/**
 * `<conversation title>-<yyyyMMdd-HHmm>.md`, safe for macOS, Windows and Linux.
 *
 * The title stays in its own language: this file lands in the operator's
 * downloads folder, not in a URL path, so a Chinese name is a feature.
 */
export function exportChatFilename(conversation: Conversation, options: ChatExportOptions = {}): string {
  const zone = zoneOf(options);
  const raw = conversation.title || options.employeeName || conversation.id;
  const base = raw.replace(UNSAFE_FILENAME, '-').replace(/\s+/g, ' ').trim();
  const clipped = base.length > 60 ? base.slice(0, 60).trim() : base;
  return `${clipped || 'chat'}-${fileStamp(conversation.createdAt, zone)}.md`;
}

function workspaceLine(conversation: Conversation): string {
  if (conversation.workspaceLabel) return conversation.workspaceLabel;
  if (conversation.workspaceKind === 'repo') return `仓库 ${conversation.workspaceDir ?? ''}`.trim();
  return '私有临时目录';
}

function roleHeading(message: ChatMessage, employeeName: string | undefined, timeZone: string): string {
  const label = message.role === 'agent' && employeeName
    ? `助手（${employeeName}）`
    : CHAT_ROLE_LABELS[message.role] ?? message.role;
  return `## ${label} · ${stamp(message.createdAt, timeZone)}`;
}

function messageMeta(message: ChatMessage): string {
  const parts: string[] = [];
  if (message.role === 'agent') {
    if (message.runtime) {
      const fallback = message.requestedRuntime && message.requestedRuntime !== message.runtime
        ? `（回退：请求 ${message.requestedRuntime}）`
        : '';
      parts.push(`运行时 ${message.runtime}${fallback}`);
    }
    if (typeof message.durationMs === 'number' && message.durationMs > 0) parts.push(`耗时 ${Math.round(message.durationMs / 1000)} 秒`);
    if (message.status === 'failed') parts.push('失败');
    if (message.status === 'cancelled') parts.push('已取消');
    if (message.status === 'streaming') parts.push('流式输出中');
  }
  if (message.role === 'system' && message.failureKind) {
    const known = (RUN_FAILURE_LABELS as Record<string, string | undefined>)[message.failureKind];
    parts.push(`失败类型 ${message.failureKind}${known ? `（${known}）` : ''}`);
  }
  return parts.length ? `> ${parts.join(' · ')}` : '';
}

function messageBody(message: ChatMessage): string {
  const trimmed = message.content.replace(/\s+$/, '');
  return trimmed.trim() ? trimmed : '_（空消息）_';
}

/**
 * The whole retained history as markdown: a short header that says who and
 * which runtime this was, a rule, then each message in chronological order
 * with its own heading. Message bodies are kept byte for byte — a table or a
 * fenced block the model produced must survive the trip to disk.
 */
export function exportChatMarkdown(
  conversation: Conversation,
  messages: readonly ChatMessage[],
  options: ChatExportOptions = {},
): string {
  const zone = zoneOf(options);
  const now = options.now ?? new Date();
  const employee = options.employeeName
    ? `${options.employeeName}（${conversation.employeeId}）`
    : conversation.employeeId;
  const lines = [
    `# ${conversation.title || '对话'}`,
    '',
    `- 会话：${conversation.id}`,
    `- 员工：${employee}`,
    `- 运行时：${conversation.runtimeId}`,
    `- 工作区：${workspaceLine(conversation)}`,
    `- 消息数：${messages.length}`,
    `- 创建时间：${stamp(conversation.createdAt, zone)}（${zone}）`,
    '',
    '---',
    '',
  ];
  if (!messages.length) {
    lines.push('_这个会话还没有消息。_', '');
  } else {
    for (const message of messages) {
      const meta = messageMeta(message);
      lines.push(roleHeading(message, options.employeeName, zone), '');
      if (meta) lines.push(meta, '');
      lines.push(messageBody(message), '');
    }
  }
  lines.push('---', '', `导出时间：${stamp(now.toISOString(), zone)}`, '');
  return lines.join('\n');
}