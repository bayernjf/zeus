import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MemoryChatStore, type ChatStore } from './chat-store.js';
import { ChatTurnEventHub, type ChatStreamEvent } from './chat-stream.js';
import { TurnRegistry } from './chat-turn-lifecycle.js';
import { ChatTurnService, ChatWorkspaceNotAllowedError } from './chat-turn-service.js';

/**
 * T0-M10c behaviour: private workspace cwd, child env allow-list, permission
 * policy (auto allow / deny / ask), session grants, TTL expiry, first-answer
 * wins, workspace switching and the removed-repo guard.
 */

interface PermissionScript {
  permissionId: string;
  toolCall: Record<string, unknown>;
  options: { optionId: string; name: string; kind: string }[];
  /** Send this permission only after the previous one was answered (for grant tests). */
  afterPrevious?: boolean;
}

interface FakeConfig {
  permissions?: PermissionScript[];
  fsRequests?: { id: number; method: string; params: Record<string, unknown> }[];
  onSpawn?: (options: Record<string, unknown>) => void;
  onSessionNew?: (params: Record<string, unknown>) => void;
}

const CODEBUDDY_OPTIONS = [
  { optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
  { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
];

function makeFakeSpawn(config: FakeConfig = {}) {
  const state = {
    answers: [] as { permissionId: string; result: unknown }[],
    fsResponses: [] as { id: number; message: Record<string, unknown> }[],
    prompts: [] as string[],
  };

  const spawnImpl = ((_command: string, _args: string[], options: Record<string, unknown>) => {
    config.onSpawn?.(options);
    const stdout = new Readable({ read() {} });
    const stderr = new Readable({ read() {} });
    const push = (message: unknown): void => {
      stdout.push(`${JSON.stringify(message)}\n`);
    };
    const update = (sessionId: string, payload: Record<string, unknown>): void => {
      push({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: payload } });
    };
    const textChunk = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

    const child = new EventEmitter() as unknown as ChildProcessWithoutNullStreams;
    let promptId: number | string | undefined;
    let pending = 0;
    const permissions = [...(config.permissions ?? [])];
    let sentFs = false;

    const sendNextPermission = (): void => {
      const next = permissions.shift();
      if (!next) {
        maybeFinishPrompt();
        return;
      }
      pending += 1;
      push({
        jsonrpc: '2.0',
        id: next.permissionId,
        method: 'session/request_permission',
        params: {
          sessionId: 'fake-session-1',
          toolCall: { toolCallId: next.permissionId, ...next.toolCall },
          options: next.options,
        },
      });
    };

    const maybeFinishPrompt = (): void => {
      if (promptId === undefined) return;
      if (pending > 0) return;
      if (!sentFs && config.fsRequests && config.fsRequests.length > 0) {
        sentFs = true;
        pending += config.fsRequests.length;
        for (const request of config.fsRequests) {
          push({ jsonrpc: '2.0', id: request.id, method: request.method, params: request.params });
        }
        return;
      }
      const id = promptId;
      promptId = undefined;
      push({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    };

    const stdin = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        try {
          const parsed = JSON.parse(chunk.toString()) as {
            id?: number | string;
            method?: string;
            params?: Record<string, unknown>;
            result?: unknown;
            error?: unknown;
          };
          if (parsed.method === 'initialize' && parsed.id !== undefined) {
            push({
              jsonrpc: '2.0',
              id: parsed.id,
              result: {
                protocolVersion: 1,
                agentCapabilities: { loadSession: true },
                agentInfo: { name: 'fake-acp' },
                authMethods: [],
              },
            });
          } else if (parsed.method === 'session/new' && parsed.id !== undefined) {
            config.onSessionNew?.(parsed.params ?? {});
            push({ jsonrpc: '2.0', id: parsed.id, result: { sessionId: 'fake-session-1' } });
          } else if (parsed.method === 'session/prompt' && parsed.id !== undefined) {
            const blocks = (parsed.params?.prompt ?? []) as { text?: string }[];
            state.prompts.push(blocks.map(block => block.text ?? '').join(''));
            update('fake-session-1', textChunk('working'));
            promptId = parsed.id;
            if ((config.permissions ?? []).length > 0) sendNextPermission();
            else maybeFinishPrompt();
          } else if (parsed.id !== undefined && parsed.result !== undefined && typeof parsed.id === 'string' && config.permissions?.some(p => p.permissionId === parsed.id)) {
            state.answers.push({ permissionId: parsed.id, result: parsed.result });
            pending -= 1;
            if (permissions.length > 0) sendNextPermission();
            else maybeFinishPrompt();
          } else if (parsed.id !== undefined && typeof parsed.id === 'number' && config.fsRequests?.some(r => r.id === parsed.id)) {
            state.fsResponses.push({ id: parsed.id, message: parsed as Record<string, unknown> });
            pending -= 1;
            maybeFinishPrompt();
          }
        } catch {
          // ignore non-JSON
        }
        callback();
      },
    });
    Object.assign(child, { pid: 4343, stdin, stdout, stderr, kill() {} });
    return child;
  }) as unknown as typeof import('node:child_process').spawn;

  return { spawnImpl, state };
}

function makeService(options: {
  spawnImpl?: typeof import('node:child_process').spawn;
  workspacesRoot?: string;
  workspaceAllowedRepos?: () => readonly string[];
  permissionTtlMs?: number;
} = {}): { store: ChatStore; hub: ChatTurnEventHub; service: ChatTurnService; workspacesRoot: string } {
  const store = new MemoryChatStore();
  const hub = new ChatTurnEventHub();
  const workspacesRoot = options.workspacesRoot ?? mkdtempSync(join(tmpdir(), 'zeus-wsroot-'));
  const service = new ChatTurnService({
    store,
    hub,
    registry: new TurnRegistry(),
    runsRoot: mkdtempSync(join(tmpdir(), 'zeus-chat-')),
    workspacesRoot,
    defaultRuntime: 'doubao',
    ...(options.workspaceAllowedRepos ? { workspaceAllowedRepos: options.workspaceAllowedRepos } : {}),
    ...(options.permissionTtlMs !== undefined ? { permissionTtlMs: options.permissionTtlMs } : {}),
    ...(options.spawnImpl ? { spawnImpl: options.spawnImpl } : {}),
  });
  return { store, hub, service, workspacesRoot };
}

function settle(hub: ChatTurnEventHub, turnId: string): Promise<ChatStreamEvent> {
  return new Promise(resolve => {
    const unsubscribe = hub.subscribe(turnId, event => {
      if (event.type === 'done' || event.type === 'error' || event.type === 'cancelled') {
        unsubscribe();
        resolve(event);
      }
    });
  });
}

async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('condition not met in time');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

describe('ChatTurnService workspace (M10c)', () => {
  it('runs in the conversation private workspace by default (0700, never a scratch dir)', async () => {
    let cwd: string | undefined;
    const { spawnImpl } = makeFakeSpawn({
      onSessionNew: params => { cwd = params.cwd as string; },
    });
    const { store, hub, service, workspacesRoot } = makeService({ spawnImpl });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn, userMessage } = service.startTurn({ conversation, skills: [], history: [], userText: 'hello' });
    expect(userMessage.role).toBe('user');
    await settle(hub, turn.id);

    const expected = join(workspacesRoot, conversation.id);
    expect(cwd).toBe(expected);
    expect(existsSync(expected)).toBe(true);
    expect(store.getConversation(conversation.id)?.workspaceDir).toBe(expected);
    expect(store.getConversation(conversation.id)?.workspaceKind).toBe('private');
    const attempt = store.listTurnAttempts(turn.id)[0];
    expect(attempt?.cwd).toBe(expected);
  });

  it('hands the ACP child an explicit env allow-list (no ZEUS_*TOKEN*, DB path or cloud creds)', async () => {
    let captured: Record<string, unknown> = {};
    const { spawnImpl } = makeFakeSpawn({ onSpawn: options => { captured = options; } });
    const { store, hub, service } = makeService({ spawnImpl });
    const original = { ...process.env };
    process.env.ZEUS_INTERNAL_TOKEN = 'internal-secret';
    process.env.ZEUS_BOARD_TOKEN = 'board-secret';
    process.env.ZEUS_DB_FILE = '/tmp/zeus.sqlite';
    process.env.AWS_SECRET_ACCESS_KEY = 'aws-secret';
    try {
      const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
      const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'hi' });
      await settle(hub, turn.id);
    } finally {
      for (const key of ['ZEUS_INTERNAL_TOKEN', 'ZEUS_BOARD_TOKEN', 'ZEUS_DB_FILE', 'AWS_SECRET_ACCESS_KEY']) {
        if (original[key] === undefined) delete process.env[key];
        else process.env[key] = original[key];
      }
    }
    const childEnv = (captured.env ?? {}) as Record<string, string>;
    expect(childEnv.HOME).toBe(process.env.HOME);
    expect(childEnv.PATH).toBe(process.env.PATH);
    expect(Object.keys(childEnv).some(key => /^ZEUS_.*TOKEN/i.test(key))).toBe(false);
    expect(childEnv.ZEUS_DB_FILE).toBeUndefined();
    expect(childEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it('asks before running a command, answers once, and never lets a second answer win', async () => {
    const fake = makeFakeSpawn({
      permissions: [{
        permissionId: 'perm-exec-1',
        toolCall: { kind: 'execute', title: 'Bash', rawInput: { command: 'ls -la' } },
        options: CODEBUDDY_OPTIONS,
      }],
    });
    const { store, hub, service } = makeService({ spawnImpl: fake.spawnImpl });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'list files' });
    const done = settle(hub, turn.id);

    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission' && e.status === 'pending'));
    const pending = store.listEvents(turn.id).find(e => e.kind === 'permission')!;
    const payload = JSON.parse(pending.payloadJson) as { detail: { command?: string; toolKind?: string } };
    expect(payload.detail.command).toBe('ls -la');
    expect(payload.detail.toolKind).toBe('execute');

    const first = service.answerPermissionDetailed(turn.id, 'perm-exec-1', 'selected', undefined, 'once');
    expect(first).toMatchObject({ ok: true, outcome: 'selected', optionId: 'allow' });
    const second = service.answerPermissionDetailed(turn.id, 'perm-exec-1', 'selected');
    expect(second).toMatchObject({ ok: false, reason: 'already_resolved' });

    await done;
    expect(fake.state.answers).toHaveLength(1);
    expect(fake.state.answers[0]).toMatchObject({
      permissionId: 'perm-exec-1',
      result: { outcome: { outcome: 'selected', optionId: 'allow' } },
    });
    expect(store.getEvent(pending.id)?.status).toBe('answered');
  });

  it('remembers "allow for this session" and clears it on a workspace switch', async () => {
    const fake = makeFakeSpawn({
      permissions: [
        {
          permissionId: 'perm-1',
          toolCall: { kind: 'execute', title: 'Bash', rawInput: { command: 'ls' } },
          options: CODEBUDDY_OPTIONS,
        },
        {
          permissionId: 'perm-2',
          toolCall: { kind: 'execute', title: 'Bash', rawInput: { command: 'pwd' } },
          options: CODEBUDDY_OPTIONS,
        },
      ],
    });
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-repo-')));
    const { store, hub, service } = makeService({ spawnImpl: fake.spawnImpl, workspaceAllowedRepos: () => [repo] });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'run' });
    const done = settle(hub, turn.id);

    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission' && e.status === 'pending'));
    const granted = service.answerPermissionDetailed(turn.id, 'perm-1', 'selected', undefined, 'session');
    expect(granted).toMatchObject({ ok: true, optionId: 'allow_always' });

    // The second request of the same attempt is auto-allowed by the session grant.
    await until(() => store.listEvents(turn.id).filter(e => e.kind === 'permission').length === 2);
    await until(() => store.listEvents(turn.id).filter(e => e.kind === 'permission').every(e => e.status === 'answered'));
    const second = store.listEvents(turn.id).find(e => e.kind === 'permission' && e.payloadJson.includes('perm-2'))!;
    expect(second.status).toBe('answered');
    expect((JSON.parse(second.payloadJson) as { detail?: { auto?: unknown } }).detail?.auto).toBe('session-grant');
    await done;
    expect(fake.state.answers.some(a => a.permissionId === 'perm-2')).toBe(true);

    // Switch the conversation to a repo: a fresh execution context, grants cleared.
    const switched = service.switchWorkspace(conversation.id, { kind: 'repo', repoPath: repo });
    expect(switched.ok).toBe(true);
    if (switched.ok) {
      expect(switched.conversation.workspaceKind).toBe('repo');
      expect(switched.conversation.workspaceDir).toBe(repo);
      expect(switched.message?.role).toBe('system');
      expect(switched.message?.content).toContain('工作区已切换');
      expect(switched.generation?.kind).toBe('new');
    }
  });

  it('auto-allows an inside-workspace read request without showing a card', async () => {
    let cwd = '';
    const fake = makeFakeSpawn({
      onSessionNew: params => { cwd = params.cwd as string; },
      permissions: [],
    });
    const workspacesRoot = mkdtempSync(join(tmpdir(), 'zeus-wsroot-'));
    const { store, hub, service } = makeService({ spawnImpl: fake.spawnImpl, workspacesRoot });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const wsDir = join(workspacesRoot, conversation.id);
    mkdirSync(wsDir, { recursive: true });
    writeFileSync(join(wsDir, 'notes.md'), 'hello', 'utf8');

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'read notes' });
    await settle(hub, turn.id);
    expect(cwd).toBe(wsDir);
    expect(store.listEvents(turn.id).some(e => e.kind === 'permission')).toBe(false);
  });

  it('answers an auto-allowed request with allow-once when the option list has it', async () => {
    const script: PermissionScript = { permissionId: 'perm-edit', toolCall: {}, options: CODEBUDDY_OPTIONS };
    const fake = makeFakeSpawn({ permissions: [script] });
    const { store, hub, service, workspacesRoot } = makeService({ spawnImpl: fake.spawnImpl });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    script.toolCall = { kind: 'edit', title: 'Edit', rawInput: { path: join(workspacesRoot, conversation.id, 'notes.md') } };

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'edit notes' });
    expect((await settle(hub, turn.id)).type).toBe('done');

    expect(fake.state.answers).toEqual([
      { permissionId: 'perm-edit', result: { outcome: { outcome: 'selected', optionId: 'allow' } } },
    ]);
    const permission = store.listEvents(turn.id).find(e => e.kind === 'permission');
    expect(permission?.status).toBe('answered');
    expect((JSON.parse(permission!.payloadJson) as { detail?: { auto?: unknown } }).detail?.auto).toBe('allowed');
  });

  it.each([
    ['only allow-always and reject', [
      { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
      { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
    ]],
    ['only a reject option', [{ optionId: 'reject', name: 'Reject', kind: 'reject_once' }]],
  ])('asks the operator when an auto-allowed request offers %s', async (_label, options) => {
    const script: PermissionScript = { permissionId: 'perm-no-once', toolCall: {}, options };
    const fake = makeFakeSpawn({ permissions: [script] });
    const { store, hub, service, workspacesRoot } = makeService({ spawnImpl: fake.spawnImpl });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    script.toolCall = { kind: 'edit', title: 'Edit', rawInput: { path: join(workspacesRoot, conversation.id, 'notes.md') } };

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'edit notes' });
    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission'));

    // Nothing was answered on the agent's behalf: "allow always" would let it
    // stop asking for the rest of the session, and the reject option would
    // silently refuse a workspace edit.
    expect(fake.state.answers).toEqual([]);
    const permission = store.listEvents(turn.id).find(e => e.kind === 'permission');
    expect(permission?.status).toBe('pending');
    expect((JSON.parse(permission!.payloadJson) as { detail?: { auto?: unknown } }).detail?.auto).toBeUndefined();

    const done = settle(hub, turn.id);
    expect(service.answerPermission(turn.id, 'perm-no-once', 'selected', 'reject')).toBe(true);
    expect((await done).type).toBe('done');
  });

  it('denies sensitive paths outright (no pending card)', async () => {
    const fake = makeFakeSpawn({
      permissions: [{
        permissionId: 'perm-sensitive',
        toolCall: { kind: 'execute', title: 'Bash', rawInput: { command: 'cat ~/.ssh/id_rsa' } },
        options: CODEBUDDY_OPTIONS,
      }],
    });
    const { store, hub, service } = makeService({ spawnImpl: fake.spawnImpl });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'read key' });
    await settle(hub, turn.id);

    const permission = store.listEvents(turn.id).find(e => e.kind === 'permission');
    expect(permission?.status).toBe('cancelled');
    expect((JSON.parse(permission!.payloadJson) as { detail?: { auto?: unknown } }).detail?.auto).toBe('denied');
    expect(fake.state.answers[0]).toMatchObject({
      permissionId: 'perm-sensitive',
      result: { outcome: { outcome: 'selected', optionId: 'reject' } },
    });
  });

  it('expires a pending permission after the TTL and rejects it (no deadlock)', async () => {
    const fake = makeFakeSpawn({
      permissions: [{
        permissionId: 'perm-ttl',
        toolCall: { kind: 'execute', title: 'Bash', rawInput: { command: 'sleep 1' } },
        options: CODEBUDDY_OPTIONS,
      }],
    });
    const { store, hub, service } = makeService({ spawnImpl: fake.spawnImpl, permissionTtlMs: 30 });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'wait' });
    const done = settle(hub, turn.id);

    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission' && e.status === 'expired'));
    await done;
    const event = store.listEvents(turn.id).find(e => e.kind === 'permission');
    expect(event?.status).toBe('expired');
    expect(fake.state.answers[0]).toMatchObject({
      permissionId: 'perm-ttl',
      result: { outcome: { outcome: 'cancelled' } },
    });
    expect(store.getTurn(turn.id)?.status).toBe('completed');
  });

  it('switches only while idle, only to allowed repos, and refuses a conversation bound to a removed repo', async () => {
    const fake = makeFakeSpawn();
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-repo-')));
    let allowed: string[] = [repo];
    const { store, hub, service } = makeService({
      spawnImpl: fake.spawnImpl,
      workspaceAllowedRepos: () => allowed,
    });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'hi' });
    expect(service.switchWorkspace(conversation.id, { kind: 'repo', repoPath: repo })).toEqual({ ok: false, reason: 'running' });
    await settle(hub, turn.id);

    expect(service.switchWorkspace(conversation.id, { kind: 'repo', repoPath: '/not/allowed' })).toEqual({ ok: false, reason: 'not_allowed' });
    const switched = service.switchWorkspace(conversation.id, { kind: 'repo', repoPath: repo });
    expect(switched.ok).toBe(true);

    // Remove the repo from the allow-list: the bound conversation refuses to run
    // again, but the repo directory stays on disk untouched.
    allowed = [];
    const bound = store.getConversation(conversation.id)!;
    expect(() => service.startTurn({ conversation: bound, skills: [], history: [], userText: 'again' }))
      .toThrow(ChatWorkspaceNotAllowedError);
    expect(existsSync(repo)).toBe(true);

    // Switching back to private restores the default workspace.
    const back = service.switchWorkspace(conversation.id, { kind: 'private' });
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.conversation.workspaceKind).toBe('private');
  });

  it('serves inside-workspace fs requests and asks before an outside-workspace one', async () => {
    const outsideDir = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-outside-')));
    writeFileSync(join(outsideDir, 'secret.txt'), 'nope', 'utf8');
    const config: FakeConfig = {};
    const fake = makeFakeSpawn(config);
    const workspacesRoot = mkdtempSync(join(tmpdir(), 'zeus-wsroot-'));
    const { store, hub, service } = makeService({ spawnImpl: fake.spawnImpl, workspacesRoot });
    const conversation = store.createConversation({ employeeId: 'doubao', runtimeId: 'doubao' });
    const wsDir = join(workspacesRoot, conversation.id);
    mkdirSync(wsDir, { recursive: true });
    writeFileSync(join(wsDir, 'inside.txt'), 'inside-content', 'utf8');
    config.fsRequests = [
      { id: 901, method: 'fs/read_text_file', params: { path: join(wsDir, 'inside.txt') } },
      { id: 902, method: 'fs/read_text_file', params: { path: join(outsideDir, 'secret.txt') } },
    ];

    const { turn } = service.startTurn({ conversation, skills: [], history: [], userText: 'read files' });
    await until(() => store.listEvents(turn.id).some(e => e.kind === 'permission' && e.status === 'pending'));
    const inside = fake.state.fsResponses.find(r => r.id === 901);
    expect(inside?.message.result).toEqual({ content: 'inside-content' });
    const pending = store.listEvents(turn.id).find(e => e.kind === 'permission')!;
    const payload = JSON.parse(pending.payloadJson) as { permissionId: string; detail: { path: string } };
    expect(payload.detail.path).toBe(join(outsideDir, 'secret.txt'));

    // Deny the outside read: the agent gets a JSON-RPC error and never the file.
    expect(service.answerPermissionDetailed(turn.id, payload.permissionId, 'cancelled')).toMatchObject({ ok: true });
    await settle(hub, turn.id);
    const outside = fake.state.fsResponses.find(r => r.id === 902);
    expect(outside?.message.error).toBeTruthy();
    expect(JSON.stringify(outside?.message ?? {})).not.toContain('nope');
  });
});
