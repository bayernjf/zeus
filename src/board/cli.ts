#!/usr/bin/env node
/**
 * `zeus board ...` — the apollo board from a terminal.
 *
 * The CLI is a thin HTTP client: the running zeus process owns SQLite, and a
 * second writer would fork the card list. Defaults to `http://127.0.0.1:8787`
 * (overridable with ZEUS_BOARD_URL) and the operator token from
 * ZEUS_BOARD_TOKEN / ZEUS_INTERNAL_TOKEN.
 *
 * Commands:
 *   board task new <title> [--desc …] [--accept …] [--assignee @agent:x]
 *                          [--status backlog|todo] [--depends b-001,b-002] [--from @agent:x]
 *   board task list [--status …] [--assignee id] [--json]
 *   board task show <id> [--json]
 *   board task move <id> <status>
 *   board task claim <id>                 # alias: move → in_progress
 *   board task comment <id> <text> [--from @agent:x]   # comment on a card's thread
 *   board task edit <id> [--title …] [--desc …] [--accept …] [--assignee @…|none]
 *   board task run <id> --repo <path> [--ref <ref>] [--instruction "…"]
 *   board task sync <id>
 *   board task status <id>                # sync then print the run summary
 *   board message "<text>" [--from @agent:x]
 *   board participants
 *   board ui                              # print the /board URL
 *
 * Exit codes: 0 ok · 1 request failed · 2 usage/configuration.
 */
import { pathToFileURL } from 'node:url';
import { guardedFetch } from '../util/outbound-dns.js';
import type { BoardTask, ParticipantRef } from './model.js';
import { isBoardStatus } from './model.js';

const DEFAULT_BASE_URL = 'http://127.0.0.1:8787';

const USAGE = `usage: zeus board <command> [options]

  task new <title>       create a card (--desc, --accept, --assignee @agent:x, --status, --depends, --from @agent:x)
  task list              list cards (--status, --assignee, --json)
  task show <id>         show one card (--json)
  task move <id> <status>  move across the six columns
  task claim <id>        shorthand for move → in_progress
  task comment <id> <text>  comment on a card (--from @agent:<id> | @human:<id>)
  task edit <id>         edit title/desc/accept/assignee
  task run <id>          dispatch a run (--repo required, --ref, --instruction)
  task sync <id>         project the run state back onto the card
  task status <id>       sync and print the card
  message <text>         create a card on behalf of an agent (--from)
  participants           list assignable employees (board_v1)
  ui                     print the board URL

env: ZEUS_BOARD_URL (default ${DEFAULT_BASE_URL}), ZEUS_BOARD_TOKEN / ZEUS_INTERNAL_TOKEN
`;

export interface BoardCliOptions {
  baseUrl?: string | undefined;
  token?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

export interface BoardCliResult {
  code: number;
  stdout: string;
  stderr: string;
}

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | true>;
}

export function parseBoardArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
        flags[body] = argv[i + 1]!;
        i += 1;
      } else {
        flags[body] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function str(flags: Record<string, string | true>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
}

function fail(message: string, code = 1): BoardCliResult {
  return { code, stdout: '', stderr: `${message}\n` };
}

function usageFail(message: string): BoardCliResult {
  return { code: 2, stdout: '', stderr: `${message}\n\n${USAGE}` };
}

function statusLabel(task: BoardTask): string {
  const who = task.assignee ? ` @${task.assignee.type}:${task.assignee.id}` : '';
  return `[${task.status}] ${task.id} ${task.title}${who}`;
}

function taskTable(tasks: readonly BoardTask[]): string {
  if (!tasks.length) return 'no board tasks\n';
  return `${tasks.map(statusLabel).join('\n')}\n`;
}

class BoardClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BoardCliOptions) {
    const env = options.env ?? process.env;
    this.baseUrl = (options.baseUrl ?? env.ZEUS_BOARD_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.token = options.token ?? env.ZEUS_BOARD_TOKEN ?? env.ZEUS_INTERNAL_TOKEN ?? '';
    this.fetchImpl = options.fetchImpl ?? guardedFetch;
  }

  async request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    const method = init.method ?? 'GET';
    // Fastify rejects an empty body when content-type is set, so write-path
    // calls always carry at least `{}` (sync/move take no parameters).
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/board${path}`, {
      method,
      headers,
      ...(method === 'GET' ? {} : { body: JSON.stringify(init.body ?? {}) }),
    });
    const text = await response.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { message: text };
    }
    if (!response.ok) {
      const message =
        typeof parsed === 'object' && parsed !== null && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : `HTTP ${response.status}`;
      throw new Error(message);
    }
    return parsed as T;
  }

  get boardUrl(): string {
    return `${this.baseUrl}/board`;
  }
}

function assigneeFrom(value: string): string | null {
  return value === 'none' || value === '' ? null : value;
}

async function runTaskCommand(
  client: BoardClient,
  args: ParsedArgs,
): Promise<BoardCliResult> {
  const [sub, ...rest] = args.positional;
  const { flags } = args;
  switch (sub) {
    case 'new': {
      const title = rest.join(' ').trim();
      if (!title) return usageFail('task new needs a title');
      const dependsOn = str(flags, 'depends')
        ?.split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      const task = await client.request<BoardTask>('/tasks', {
        method: 'POST',
        body: {
          title,
          description: str(flags, 'desc'),
          acceptance: str(flags, 'accept'),
          assignee: str(flags, 'assignee'),
          origin: str(flags, 'from'),
          status: str(flags, 'status'),
          dependsOn,
        },
      });
      return { code: 0, stdout: `created ${statusLabel(task)}\n`, stderr: '' };
    }
    case 'list': {
      const status = str(flags, 'status');
      if (status && !isBoardStatus(status)) return usageFail(`unknown status: ${status}`);
      const query = status ? `?status=${encodeURIComponent(status)}` : '';
      const res = await client.request<{ tasks: BoardTask[] }>(`/tasks${query}`);
      const tasks = str(flags, 'assignee')
        ? res.tasks.filter((task) => task.assignee?.id === str(flags, 'assignee'))
        : res.tasks;
      return {
        code: 0,
        stdout: flags.json ? `${JSON.stringify(tasks, null, 2)}\n` : taskTable(tasks),
        stderr: '',
      };
    }
    case 'show': {
      const id = rest[0];
      if (!id) return usageFail('task show needs an id');
      const task = await client.request<BoardTask>(`/tasks/${encodeURIComponent(id)}`);
      return {
        code: 0,
        stdout: flags.json ? `${JSON.stringify(task, null, 2)}\n` : `${renderTask(task)}\n`,
        stderr: '',
      };
    }
    case 'move': {
      const [id, status] = rest;
      if (!id || !status) return usageFail('task move needs <id> <status>');
      if (!isBoardStatus(status)) return usageFail(`unknown status: ${status}`);
      const task = await client.request<BoardTask>(`/tasks/${encodeURIComponent(id)}/move`, {
        method: 'POST',
        body: { status },
      });
      return { code: 0, stdout: `moved ${statusLabel(task)}\n`, stderr: '' };
    }
    case 'claim': {
      const id = rest[0];
      if (!id) return usageFail('task claim needs an id');
      const task = await client.request<BoardTask>(`/tasks/${encodeURIComponent(id)}/move`, {
        method: 'POST',
        body: { status: 'in_progress' },
      });
      return { code: 0, stdout: `claimed ${statusLabel(task)}\n`, stderr: '' };
    }
    case 'edit': {
      const id = rest[0];
      if (!id) return usageFail('task edit needs an id');
      const body: Record<string, unknown> = {};
      if (str(flags, 'title') !== undefined) body.title = str(flags, 'title');
      if (str(flags, 'desc') !== undefined) body.description = str(flags, 'desc');
      if (str(flags, 'accept') !== undefined) body.acceptance = str(flags, 'accept');
      if (str(flags, 'assignee') !== undefined) body.assignee = assigneeFrom(str(flags, 'assignee')!);
      if (!Object.keys(body).length) return usageFail('task edit needs at least one field');
      const task = await client.request<BoardTask>(`/tasks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body,
      });
      return { code: 0, stdout: `updated ${statusLabel(task)}\n`, stderr: '' };
    }
    case 'run': {
      const id = rest[0];
      const repo = str(flags, 'repo');
      if (!id) return usageFail('task run needs an id');
      if (!repo) return usageFail('task run needs --repo <path>');
      const task = await client.request<BoardTask>(`/tasks/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        body: {
          repo,
          baseRef: str(flags, 'ref'),
          instruction: str(flags, 'instruction'),
        },
      });
      const runId = task.execution?.orgTaskId ?? 'unknown';
      return { code: 0, stdout: `dispatched ${task.id} → ${runId} (${task.execution?.runtimeId ?? '?'})\n`, stderr: '' };
    }
    case 'sync': {
      const id = rest[0];
      if (!id) return usageFail('task sync needs an id');
      const res = await client.request<{ task: BoardTask; orgStatus: string }>(
        `/tasks/${encodeURIComponent(id)}/sync`,
        { method: 'POST' },
      );
      return {
        code: 0,
        stdout: `[${res.task.status}] ${res.task.id} ${res.task.title} (run ${res.orgStatus})\n${res.task.evidence ?? ''}\n`,
        stderr: '',
      };
    }
    case 'comment': {
      const [id, ...textParts] = rest;
      const content = textParts.join(' ').trim();
      if (!id || !content) return usageFail('task comment needs <id> <text>');
      const from = str(flags, 'from') ?? '@human:operator';
      const match = /^@(human|agent):(.+)$/.exec(from.trim());
      if (!match) return usageFail('--from must look like @agent:<id> or @human:<id>');
      const authorKind = match[1] as 'human' | 'agent';
      const authorId = match[2]!.trim();
      const comment = await client.request<{ id: string; taskId: string; authorName: string }>(
        `/tasks/${encodeURIComponent(id)}/comments`,
        { method: 'POST', body: { content, authorKind, authorId } },
      );
      return { code: 0, stdout: `commented on ${id} as ${comment.authorName} (${comment.id})\n`, stderr: '' };
    }
    case 'status': {
      const id = rest[0];
      if (!id) return usageFail('task status needs an id');
      const task = await client.request<BoardTask>(`/tasks/${encodeURIComponent(id)}`);
      if (!task.execution) {
        return { code: 1, stdout: '', stderr: `${id} has no run yet\n` };
      }
      const res = await client.request<{ task: BoardTask; orgStatus: string }>(
        `/tasks/${encodeURIComponent(id)}/sync`,
        { method: 'POST' },
      );
      return {
        code: 0,
        stdout: `[${res.task.status}] ${res.task.id} ${res.task.title} (run ${res.orgStatus})\n${res.task.evidence ?? ''}\n`,
        stderr: '',
      };
    }
    default:
      return usageFail(`unknown task command: ${String(sub)}`);
  }
}

function renderTask(task: BoardTask): string {
  const lines = [
    `${task.id}  ${task.title}`,
    `status:   ${task.status}`,
    `assignee: ${task.assignee ? `@${task.assignee.type}:${task.assignee.id}` : '—'}`,
    `created:  ${task.createdAt}`,
    `updated:  ${task.updatedAt}`,
  ];
  if (task.description) lines.push('', task.description);
  if (task.acceptance) lines.push('', `acceptance: ${task.acceptance}`);
  if (task.execution) {
    lines.push(
      '',
      `run:      ${task.execution.orgTaskId} (${task.execution.runtimeId}) @ ${task.execution.repo}#${task.execution.baseRef}`,
    );
  }
  if (task.evidence) lines.push('', task.evidence);
  return lines.join('\n');
}

export async function runBoardCli(
  argv: readonly string[],
  options: BoardCliOptions = {},
): Promise<BoardCliResult> {
  const parsed = parseBoardArgs(argv);
  if (!parsed.positional.length || parsed.flags.help === true) {
    return { code: 0, stdout: USAGE, stderr: '' };
  }
  const client = new BoardClient(options);
  const [command, ...rest] = parsed.positional;
  try {
    if (command === 'task') {
      return await runTaskCommand(client, { ...parsed, positional: rest });
    }
    if (command === 'message') {
      const text = rest.join(' ').trim();
      if (!text) return usageFail('message needs text');
      const from = str(parsed.flags, 'from') ?? '@human:cli';
      const task = await client.request<BoardTask>('/tasks', {
        method: 'POST',
        body: { title: text, origin: from },
      });
      return { code: 0, stdout: `created ${statusLabel(task)}\n`, stderr: '' };
    }
    if (command === 'participants') {
      const res = await client.request<{ participants: ParticipantRef[] }>('/participants');
      if (parsed.flags.json === true) {
        return { code: 0, stdout: `${JSON.stringify(res.participants, null, 2)}\n`, stderr: '' };
      }
      const lines = res.participants.map((p) => `@${p.type}:${p.id}\t${p.name}`);
      return { code: 0, stdout: `${lines.join('\n') || 'no participants'}\n`, stderr: '' };
    }
    if (command === 'ui') {
      return { code: 0, stdout: `${client.boardUrl}\n`, stderr: '' };
    }
    return usageFail(`unknown command: ${String(command)}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(message);
  }
}

async function main(): Promise<void> {
  const result = await runBoardCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
