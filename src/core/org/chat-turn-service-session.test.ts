import { EventEmitter } from 'node:events';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MemoryChatStore, type ChatStore } from './chat-store.js';
import { ChatTurnEventHub, type ChatStreamEvent } from './chat-stream.js';
import { TurnRegistry, INTERRUPTED_TURN_NOTE, reconcileInterruptedTurns } from './chat-turn-lifecycle.js';
import { ChatTurnService } from './chat-turn-service.js';
import { buildChatIdentityText, hashChatIdentity, parseProfileSnapshot } from './chat-identity.js';
import type { Employee } from './roster.js';

/**
 * T0-M10d: session generations, `session/load` / `session/resume` continuity
 * (across turns and simulated restarts), profile snapshots, systemPrompt
 * injection (protocol field vs first-prompt fallback block) and rate-limit
 * fallback that never pretends to be one continuous reply.
 */

interface Behavior {
  capabilities?: { loadSession?: boolean; resume?: boolean; systemPrompt?: boolean };
  sessionId?: string;
  newError?: string;
  loadError?: string;
  resumeError?: string;
  /** session/update replay emitted while loading (must be ignored by the turn). */
  replayOnLoad?: string[];
  promptChunks?: string[];
  promptError?: string;
  /** Emit a tool_call before finishing (marks a side effect). */
  promptTool?: boolean;
}

interface Records {
  commands: { command: string; args: string[] }[];
  newSessions: Record<string, unknown>[];
  loads: Record<string, unknown>[];
  resumes: Record<string, unknown>[];
  prompts: { sessionId: string; blocks: { type?: string; text?: string }[] }[];
}

function scriptedSpawn(behaviors: Behavior[], records: Records): typeof import('node:child_process').spawn {
  let index = 0;
  return ((command: string, args: string[]) => {
    records.commands.push({ command, args });
    const behavior = behaviors[Math.min(index, behaviors.length - 1)] ?? {};
    const spawnNo = index + 1;
    index += 1;
    const sessionId = behavior.sessionId ?? `sess-${spawnNo}`;
    const stdout = new Readable({ read() {} });
    const stderr = new Readable({ read() {} });
    const push = (message: unknown): void => {
      stdout.push(`${JSON.stringify(message)}\n`);
    };
    const pushUpdate = (update: Record<string, unknown>): void => {
      push({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
    };

    const respond = (id: number | string | undefined, method: string | undefined, params: Record<string, unknown> | undefined): void => {
      if (id === undefined) return;
      const caps = behavior.capabilities ?? {};
      if (method === 'initialize') {
        push({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: 1,
            agentCapabilities: {
              ...(caps.loadSession ? { loadSession: true } : {}),
              sessionCapabilities: {
                ...(caps.resume ? { resume: true } : {}),
                ...(caps.systemPrompt ? { systemPrompt: { mode: { override: {} } } } : {}),
              },
            },
            agentInfo: { name: `fake-${spawnNo}`, version: '0.0.0' },
            authMethods: [],
          },
        });
        return;
      }
      if (method === 'session/new') {
        records.newSessions.push(params ?? {});
        if (behavior.newError) push({ jsonrpc: '2.0', id, error: { code: -32000, message: behavior.newError } });
        else push({ jsonrpc: '2.0', id, result: { sessionId } });
        return;
      }
      if (method === 'session/load' || method === 'session/resume') {
        const isLoad = method === 'session/load';
        if (isLoad) records.loads.push(params ?? {});
        else records.resumes.push(params ?? {});
        const failure = isLoad ? behavior.loadError : behavior.resumeError;
        if (failure) {
          push({ jsonrpc: '2.0', id, error: { code: -32000, message: failure } });
          return;
        }
        for (const text of behavior.replayOnLoad ?? []) {
          pushUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
        }
        push({ jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (method === 'session/prompt') {
        const blocks = (params?.prompt ?? []) as { type?: string; text?: string }[];
        records.prompts.push({ sessionId: typeof params?.sessionId === 'string' ? params.sessionId : '', blocks });
        if (behavior.promptTool) {
          pushUpdate({ sessionUpdate: 'tool_call', toolCallId: 'call-1', title: 'Run', kind: 'execute', status: 'pending' });
        }
        for (const text of behavior.promptChunks ?? []) {
          pushUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
        }
        if (behavior.promptError) push({ jsonrpc: '2.0', id, error: { code: -32000, message: behavior.promptError } });
        else push({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
        return;
      }
      push({ jsonrpc: '2.0', id, result: {} });
    };

    const stdin = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        try {
          const parsed = JSON.parse(chunk.toString()) as {
            id?: number | string;
            method?: string;
            params?: Record<string, unknown>;
          };
          respond(parsed.id, parsed.method, parsed.params);
        } catch {
          // ignore non-JSON
        }
        callback();
      },
    });
    const child = new EventEmitter() as unknown as ChildProcessWithoutNullStreams;
    Object.assign(child, { pid: 4600 + spawnNo, stdin, stdout, stderr, kill() {} });
    return child;
  }) as unknown as typeof import('node:child_process').spawn;
}

function agentEmployee(overrides: Partial<Employee> = {}): Employee {
  return {
    format: 'zeus-employee',
    version: 1,
    id: 'emp-1',
    organizationId: 'org-1',
    staffId: 'ZJ-0001',
    name: '小豆',
    nameNorm: '小豆',
    type: 'agent',
    status: 'active',
    profile: {
      runtimeId: 'doubao',
      role: '文档助手',
      systemPrompt: '你是小豆。',
      skills: ['docs'],
    },
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

interface Harness {
  store: ChatStore;
  hub: ChatTurnEventHub;
  service: ChatTurnService;
  workspacesRoot: string;
  records: Records;
}

function makeHarness(options: {
  behaviors: Behavior[];
  store?: ChatStore;
  fallbackRuntime?: string;
  workspacesRoot?: string;
  mcpServers?: () => unknown[];
}): Harness {
  const store = options.store ?? new MemoryChatStore();
  const hub = new ChatTurnEventHub();
  const workspacesRoot = options.workspacesRoot ?? mkdtempSync(join(tmpdir(), 'zeus-session-ws-'));
  const records: Records = { commands: [], newSessions: [], loads: [], resumes: [], prompts: [] };
  const service = new ChatTurnService({
    store,
    hub,
    registry: new TurnRegistry(),
    runsRoot: mkdtempSync(join(tmpdir(), 'zeus-session-runs-')),
    workspacesRoot,
    defaultRuntime: 'doubao',
    ...(options.fallbackRuntime ? { fallbackRuntime: options.fallbackRuntime } : {}),
    ...(options.mcpServers ? { mcpServers: options.mcpServers } : {}),
    spawnImpl: scriptedSpawn(options.behaviors, records),
  });
  return { store, hub, service, workspacesRoot, records };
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

function promptTexts(record: Records['prompts'][number] | undefined): string[] {
  return (record?.blocks ?? []).map(block => block.text ?? '');
}

describe('ChatTurnService session generations (T0-M10d)', () => {
  it('opens a new generation, snapshots the profile, and injects identity/fallback skills on a fresh session', async () => {
    const h = makeHarness({
      behaviors: [{ capabilities: { loadSession: true }, promptChunks: ['答-1'] }],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const { turn } = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [{ id: 'docs', instructions: 'DOCS-MANUAL' }],
      history: [],
      userText: '你好',
    });
    expect((await settle(h.hub, turn.id)).type).toBe('done');

    const generations = h.store.listSessionGenerations(conversation.id);
    expect(generations).toHaveLength(1);
    const generation = generations[0]!;
    expect(generation).toMatchObject({ kind: 'new', runtime: 'doubao', acpSessionId: 'sess-1' });
    expect(h.store.getTurn(turn.id)?.skillIdsJson).toBe('["docs"]');
    expect(generation.cwd).toBe(join(h.workspacesRoot, conversation.id));
    const snapshot = parseProfileSnapshot(generation.profileSnapshotJson)!;
    expect(snapshot).toMatchObject({
      employeeId: 'emp-1',
      role: '文档助手',
      systemPrompt: '你是小豆。',
      skills: ['docs'],
    });
    expect(generation.systemPromptHash).toBe(hashChatIdentity(buildChatIdentityText(snapshot)));
    expect(h.store.getConversation(conversation.id)?.harnessSessionId).toBe('sess-1');

    const attempt = h.store.listTurnAttempts(turn.id)[0]!;
    expect(attempt.generationId).toBe(generation.id);
    expect(attempt.acpSessionId).toBe('sess-1');

    // systemPrompt capability is absent → protocol field omitted; the first
    // prompt carries the delimited identity block plus the selected skill.
    const firstNew = h.records.newSessions[0]!;
    expect(firstNew.cwd).toBe(generation.cwd);
    expect(firstNew.mcpServers).toEqual([]);
    expect(firstNew.systemPrompt).toBeUndefined();
    const blocks = promptTexts(h.records.prompts[0]);
    expect(blocks[0]).toContain('[员工身份上下文]');
    expect(blocks[0]).toContain('你是小豆。');
    expect(blocks[0]).toContain('角色：文档助手');
    expect(blocks[0]).toContain('可用技能：docs');
    expect(blocks.join('\n')).toContain('[技能: docs]\nDOCS-MANUAL');
    expect(blocks[blocks.length - 1]).toBe('你好');
  });

  it('forwards configured MCP servers on session/new and session/load', async () => {
    const mcpServers = [{
      type: 'stdio',
      name: 'zeus-board',
      command: '/usr/bin/node',
      args: ['bin/zeus.mjs', 'mcp', '--profile', 'board'],
      env: [{ name: 'ZEUS_MCP_TOKEN', value: 'scoped-token' }],
    }];
    const h = makeHarness({
      behaviors: [
        { capabilities: { loadSession: true }, promptChunks: ['答-1'] },
        { capabilities: { loadSession: true }, promptChunks: ['答-2'] },
      ],
      mcpServers: () => mcpServers,
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '第一问',
    });
    expect((await settle(h.hub, first.turn.id)).type).toBe('done');
    expect(h.records.newSessions[0]?.mcpServers).toEqual(mcpServers);

    const second = h.service.startTurn({
      conversation: h.store.getConversation(conversation.id)!,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: h.store.listMessages(conversation.id),
      userText: '第二问',
    });
    expect((await settle(h.hub, second.turn.id)).type).toBe('done');
    expect(h.records.loads[0]?.mcpServers).toEqual(mcpServers);
  });

  it('resumes the second turn via session/load, re-sends the snapshot systemPrompt and does not replay history', async () => {
    const h = makeHarness({
      behaviors: [
        { capabilities: { loadSession: true, systemPrompt: true }, promptChunks: ['答-1'] },
        { capabilities: { loadSession: true, systemPrompt: true }, promptChunks: ['答-2'] },
      ],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '第一问',
    });
    expect((await settle(h.hub, first.turn.id)).type).toBe('done');

    // Protocol field path: session/new carries the structured systemPrompt, and
    // the prompt itself does NOT inject the identity block.
    const newParams = h.records.newSessions[0]!;
    expect(newParams.systemPrompt).toMatchObject({
      mode: 'append',
      content: [{ type: 'text' }],
    });
    expect(JSON.stringify(newParams.systemPrompt)).toContain('你是小豆。');
    expect(promptTexts(h.records.prompts[0]).join('\n')).not.toContain('[员工身份上下文]');

    // Mid-conversation profile edit: the next turn arrives with a new prompt,
    // but the open generation keeps its snapshot.
    const refreshed = h.store.getConversation(conversation.id)!;
    const history = h.store.listMessages(conversation.id);
    const second = h.service.startTurn({
      conversation: refreshed,
      employee: agentEmployee({ profile: { ...employee.profile!, systemPrompt: '改版提示词' } }),
      systemPrompt: '改版提示词',
      skills: [],
      history,
      userText: '第二问',
    });
    expect((await settle(h.hub, second.turn.id)).type).toBe('done');

    expect(h.records.newSessions).toHaveLength(1);
    expect(h.records.loads).toHaveLength(1);
    expect(h.records.loads[0]).toMatchObject({
      sessionId: 'sess-1',
      cwd: join(h.workspacesRoot, conversation.id),
      mcpServers: [],
    });
    expect(h.records.loads[0]?.systemPrompt).toMatchObject({
      mode: 'append',
      content: [{ type: 'text' }],
    });
    expect(JSON.stringify(h.records.loads[0]?.systemPrompt)).toContain('你是小豆。');
    expect(JSON.stringify(h.records.loads[0]?.systemPrompt)).not.toContain('改版提示词');

    const secondPrompt = h.records.prompts[1]!;
    expect(secondPrompt.sessionId).toBe('sess-1');
    expect(promptTexts(secondPrompt)).toEqual(['第二问']);
    expect(h.store.listSessionGenerations(conversation.id)).toHaveLength(1);
    expect(h.store.listMessages(conversation.id).filter(message => message.role === 'agent').map(message => message.content))
      .toEqual(['答-1', '答-2']);
  });

  it('does not re-inject the identity block when the degraded path resumes an existing session', async () => {
    const h = makeHarness({
      behaviors: [
        { capabilities: { loadSession: true }, promptChunks: ['答-1'] },
        { capabilities: { loadSession: true }, promptChunks: ['答-2'] },
      ],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '第一问',
    });
    expect((await settle(h.hub, first.turn.id)).type).toBe('done');
    expect(promptTexts(h.records.prompts[0])[0]).toContain('[员工身份上下文]');

    const second = h.service.startTurn({
      conversation: h.store.getConversation(conversation.id)!,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: h.store.listMessages(conversation.id),
      userText: '第二问',
    });
    expect((await settle(h.hub, second.turn.id)).type).toBe('done');
    // Resumed: identity was injected into this session's first prompt already.
    expect(promptTexts(h.records.prompts[1])).toEqual(['第二问']);
  });

  it('resumes after a simulated service restart via session/load and keeps the original profile snapshot', async () => {
    const store = new MemoryChatStore();
    const employee = agentEmployee();
    const firstHarness = makeHarness({
      store,
      behaviors: [{ capabilities: { loadSession: true, systemPrompt: true }, promptChunks: ['答-1'] }],
    });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const first = firstHarness.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '重启前',
    });
    expect((await settle(firstHarness.hub, first.turn.id)).type).toBe('done');

    // A new service instance = a restarted process: no in-memory state, only DB
    // rows. The employee profile was edited meanwhile; the restored generation
    // must keep executing with the snapshot taken when it opened.
    const restarted = makeHarness({
      store,
      workspacesRoot: firstHarness.workspacesRoot,
      behaviors: [
        { capabilities: { loadSession: true, systemPrompt: true }, replayOnLoad: ['历史回放不应进正文'], promptChunks: ['答-2'] },
      ],
    });
    const editedEmployee = agentEmployee({ profile: { ...employee.profile!, systemPrompt: '重启后改的提示词' } });
    const second = restarted.service.startTurn({
      conversation: store.getConversation(conversation.id)!,
      employee: editedEmployee,
      systemPrompt: '重启后改的提示词',
      skills: [],
      history: store.listMessages(conversation.id),
      userText: '重启后',
    });
    expect((await settle(restarted.hub, second.turn.id)).type).toBe('done');

    expect(restarted.records.loads[0]).toMatchObject({ sessionId: 'sess-1' });
    expect(JSON.stringify(restarted.records.loads[0]?.systemPrompt)).toContain('你是小豆。');
    expect(JSON.stringify(restarted.records.loads[0]?.systemPrompt)).not.toContain('重启后改的提示词');
    expect(restarted.records.newSessions).toHaveLength(0);
    // Load replay updates must not leak into the turn's answer.
    expect(store.listMessages(conversation.id).filter(message => message.role === 'agent').at(-1)?.content).toBe('答-2');
    expect(restarted.records.prompts[0]?.sessionId).toBe('sess-1');
    const blocks = promptTexts(restarted.records.prompts[0]);
    expect(blocks).toEqual(['重启后']);
  });

  it('reuses the generation created by a workspace switch on the next turn', async () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'zeus-session-repo-')));
    const store = new MemoryChatStore();
    const hub = new ChatTurnEventHub();
    const records: Records = { commands: [], newSessions: [], loads: [], resumes: [], prompts: [] };
    const service = new ChatTurnService({
      store,
      hub,
      registry: new TurnRegistry(),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-session-runs-')),
      workspacesRoot: mkdtempSync(join(tmpdir(), 'zeus-session-ws-')),
      defaultRuntime: 'doubao',
      workspaceAllowedRepos: () => [repo],
      spawnImpl: scriptedSpawn(
        [
          { capabilities: { loadSession: true }, promptChunks: ['答-1'] },
          { capabilities: { loadSession: true }, promptChunks: ['答-2'] },
        ],
        records,
      ),
    });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = service.startTurn({ conversation, employee, systemPrompt: '你是小豆。', skills: [], history: [], userText: '一' });
    expect((await settle(hub, first.turn.id)).type).toBe('done');

    const switched = service.switchWorkspace(conversation.id, { kind: 'repo', repoPath: repo });
    expect(switched.ok).toBe(true);
    if (!switched.ok || !switched.generation) throw new Error('switch failed');
    const plannedId = switched.generation.id;

    const second = service.startTurn({
      conversation: store.getConversation(conversation.id)!,
      employee,
      systemPrompt: '你是小豆。',
      skills: [],
      history: store.listMessages(conversation.id),
      userText: '二',
    });
    expect((await settle(hub, second.turn.id)).type).toBe('done');

    const generations = store.listSessionGenerations(conversation.id);
    expect(generations).toHaveLength(2);
    expect(generations[0]).toMatchObject({ closedReason: 'cwd_switch' });
    expect(generations[1]).toMatchObject({ id: plannedId, acpSessionId: 'sess-2', cwd: repo, kind: 'new' });
    expect(store.getConversation(conversation.id)?.harnessSessionId).toBe('sess-2');
    // A workspace switch reopens the execution context: no history replay block.
    expect(promptTexts(records.prompts[1]).some(text => text.includes('[对话历史（重建）]'))).toBe(false);
  });

  it('resumes a resumable interrupted turn on retry after a restart via session/load', async () => {
    const store = new MemoryChatStore();
    const hub = new ChatTurnEventHub();
    const workspacesRoot = mkdtempSync(join(tmpdir(), 'zeus-session-ws-'));
    const records: Records = { commands: [], newSessions: [], loads: [], resumes: [], prompts: [] };
    const firstService = new ChatTurnService({
      store,
      hub,
      registry: new TurnRegistry(),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-session-runs-')),
      workspacesRoot,
      defaultRuntime: 'doubao',
      spawnImpl: scriptedSpawn([{ capabilities: { loadSession: true }, promptChunks: ['答-1'] }], records),
    });
    const conversation = store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = firstService.startTurn({
      conversation,
      employee,
      systemPrompt: '你是小豆。',
      skills: [],
      history: [],
      userText: '一',
    });
    expect((await settle(hub, first.turn.id)).type).toBe('done');

    // Simulate a turn that was running when the process died, then reconcile at boot.
    const interrupted = store.createTurn({ conversationId: conversation.id, employeeId: 'emp-1', runtime: 'doubao' });
    store.appendMessage({ conversationId: conversation.id, role: 'user', content: '中断的问题', turnId: interrupted.id });
    store.updateTurn(interrupted.id, { status: 'running' });
    expect(reconcileInterruptedTurns(store)).toBe(1);
    expect(store.getTurn(interrupted.id)?.status).toBe('interrupted');
    expect(store.listMessages(conversation.id).some(message => message.role === 'system' && message.content === INTERRUPTED_TURN_NOTE)).toBe(true);

    // The retry runs through a fresh service instance with a fresh fake agent;
    // the conversation's persisted session id resumes via session/load.
    const retryHub = new ChatTurnEventHub();
    const retryService = new ChatTurnService({
      store,
      hub: retryHub,
      registry: new TurnRegistry(),
      runsRoot: mkdtempSync(join(tmpdir(), 'zeus-session-runs-')),
      workspacesRoot,
      defaultRuntime: 'doubao',
      spawnImpl: scriptedSpawn([{ capabilities: { loadSession: true }, promptChunks: ['答-2'] }], records),
    });
    const retried = retryService.retryTurn(interrupted.id, { employee, systemPrompt: '你是小豆。', skills: [] });
    expect(retried.ok).toBe(true);
    if (!retried.ok) throw new Error('retry failed');
    expect((await settle(retryHub, interrupted.id)).type).toBe('done');

    expect(records.loads[0]).toMatchObject({ sessionId: 'sess-1' });
    expect(records.prompts[1]?.sessionId).toBe('sess-1');
    expect(promptTexts(records.prompts[1])).toEqual(['中断的问题']);
    expect(store.getTurn(interrupted.id)).toMatchObject({ status: 'completed', attemptCount: 1 });
  });

  it('reopens a new generation with rebuilt history and a system note when session/load fails', async () => {
    const h = makeHarness({
      behaviors: [
        { capabilities: { loadSession: true }, promptChunks: ['答-1'] },
        { capabilities: { loadSession: true }, loadError: 'session not found', promptChunks: ['答-2'] },
      ],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: '旧提示词',
      skills: [],
      history: [],
      userText: '第一问',
    });
    expect((await settle(h.hub, first.turn.id)).type).toBe('done');

    const second = h.service.startTurn({
      conversation: h.store.getConversation(conversation.id)!,
      employee: agentEmployee({ profile: { ...employee.profile!, systemPrompt: '新提示词' } }),
      systemPrompt: '新提示词',
      skills: [],
      history: h.store.listMessages(conversation.id),
      userText: '第二问',
    });
    expect((await settle(h.hub, second.turn.id)).type).toBe('done');

    const generations = h.store.listSessionGenerations(conversation.id);
    expect(generations).toHaveLength(2);
    expect(generations[0]).toMatchObject({ acpSessionId: 'sess-1', closedReason: 'session_lost' });
    expect(generations[1]).toMatchObject({ kind: 'reopen', acpSessionId: 'sess-2', runtime: 'doubao' });
    expect(parseProfileSnapshot(generations[1]!.profileSnapshotJson)?.systemPrompt).toBe('新提示词');
    expect(h.store.getConversation(conversation.id)?.harnessSessionId).toBe('sess-2');

    const attempt = h.store.listTurnAttempts(second.turn.id)[0]!;
    expect(attempt.generationId).toBe(generations[1]!.id);
    expect(attempt.acpSessionId).toBe('sess-2');

    // Fresh session carries rebuilt recent history + the new snapshot identity.
    const blocks = promptTexts(h.records.prompts[1]);
    expect(blocks[0]).toContain('新提示词');
    expect(blocks.some(text => text.includes('[对话历史（重建）]'))).toBe(true);
    expect(blocks.join('\n')).toContain('[user] 第一问');
    expect(blocks.join('\n')).toContain('[agent] 答-1');
    expect(blocks[blocks.length - 1]).toBe('第二问');

    const system = h.store.listMessages(conversation.id).filter(message => message.role === 'system').map(message => message.content);
    expect(system.some(text => text.includes('已重新开启执行会话') && text.includes('重建上下文'))).toBe(true);
  });

  it('prefers session/resume when only resume is advertised, and reopens when neither capability exists', async () => {
    // Only `sessionCapabilities.resume`: the second turn calls session/resume.
    const resumeHarness = makeHarness({
      behaviors: [
        { capabilities: { resume: true }, promptChunks: ['答-1'] },
        { capabilities: { resume: true }, promptChunks: ['答-2'] },
      ],
    });
    const convA = resumeHarness.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const firstA = resumeHarness.service.startTurn({
      conversation: convA,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '一',
    });
    expect((await settle(resumeHarness.hub, firstA.turn.id)).type).toBe('done');
    const secondA = resumeHarness.service.startTurn({
      conversation: resumeHarness.store.getConversation(convA.id)!,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: resumeHarness.store.listMessages(convA.id),
      userText: '二',
    });
    expect((await settle(resumeHarness.hub, secondA.turn.id)).type).toBe('done');
    expect(resumeHarness.records.resumes).toHaveLength(1);
    expect(resumeHarness.records.loads).toHaveLength(0);

    // Neither loadSession nor resume: cannot continue the ACP session → reopen.
    const noResume = makeHarness({
      behaviors: [
        { capabilities: {}, promptChunks: ['答-1'] },
        { capabilities: {}, promptChunks: ['答-2'] },
      ],
    });
    const convB = noResume.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const firstB = noResume.service.startTurn({
      conversation: convB,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '一',
    });
    expect((await settle(noResume.hub, firstB.turn.id)).type).toBe('done');
    const secondB = noResume.service.startTurn({
      conversation: noResume.store.getConversation(convB.id)!,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: noResume.store.listMessages(convB.id),
      userText: '二',
    });
    expect((await settle(noResume.hub, secondB.turn.id)).type).toBe('done');
    expect(noResume.records.loads).toHaveLength(0);
    expect(noResume.records.resumes).toHaveLength(0);
    const generations = noResume.store.listSessionGenerations(convB.id);
    expect(generations.map(generation => generation.kind)).toEqual(['new', 'reopen']);
    expect(generations[0]?.closedReason).toBe('session_lost');
    const blocks = promptTexts(noResume.records.prompts[1]);
    expect(blocks.some(text => text.includes('[对话历史（重建）]'))).toBe(true);
  });

  it('adopts a legacy harnessSessionId as a load generation when no generation row exists yet', async () => {
    const h = makeHarness({
      behaviors: [{ capabilities: { loadSession: true }, promptChunks: ['续上了'] }],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    h.store.updateConversation(conversation.id, { harnessSessionId: 'legacy-sess' });
    const employee = agentEmployee();
    const { turn } = h.service.startTurn({
      conversation: h.store.getConversation(conversation.id)!,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '继续',
    });
    expect((await settle(h.hub, turn.id)).type).toBe('done');
    expect(h.records.loads[0]).toMatchObject({ sessionId: 'legacy-sess' });
    const generations = h.store.listSessionGenerations(conversation.id);
    expect(generations).toHaveLength(1);
    expect(generations[0]).toMatchObject({ kind: 'load', acpSessionId: 'legacy-sess' });
    expect(parseProfileSnapshot(generations[0]!.profileSnapshotJson)?.systemPrompt).toBe('你是小豆。');
  });
});

describe('ChatTurnService rate-limit fallback (T0-M10d)', () => {
  const RATE_LIMIT_TEXT = '429 您的使用量已超出频率限制，将在 2026-12-18 14:00:00 UTC+8 重置';

  it('switches to the fallback runtime as a new generation + attempt with rebuilt context and a system note', async () => {
    const h = makeHarness({
      fallbackRuntime: 'codebuddy',
      behaviors: [
        { capabilities: { loadSession: true }, promptChunks: ['答-1'] },
        { capabilities: { loadSession: true }, promptError: RATE_LIMIT_TEXT },
        { capabilities: { loadSession: true }, promptChunks: ['备用答案'] },
      ],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const first = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '第一问',
    });
    expect((await settle(h.hub, first.turn.id)).type).toBe('done');

    const second = h.service.startTurn({
      conversation: h.store.getConversation(conversation.id)!,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: h.store.listMessages(conversation.id),
      userText: '第二问',
    });
    const terminal = await settle(h.hub, second.turn.id);
    expect(terminal).toMatchObject({ type: 'done', runtime: 'codebuddy', requestedRuntime: 'doubao' });

    expect(h.records.commands.map(entry => entry.command)).toEqual(['doubao', 'doubao', 'codebuddy']);
    const turn = h.store.getTurn(second.turn.id)!;
    expect(turn).toMatchObject({ status: 'completed', attemptCount: 2, runtime: 'codebuddy', requestedRuntime: 'doubao' });

    const attempts = h.store.listTurnAttempts(second.turn.id);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toMatchObject({ runtime: 'doubao', closeReason: 'crashed', failureKind: 'rate_limit' });
    expect(attempts[1]).toMatchObject({ runtime: 'codebuddy', requestedRuntime: 'doubao', closeReason: 'completed' });

    const generations = h.store.listSessionGenerations(conversation.id);
    expect(generations).toHaveLength(2);
    expect(generations[0]).toMatchObject({ runtime: 'doubao', acpSessionId: 'sess-1', closedReason: 'fallback' });
    expect(generations[1]).toMatchObject({ kind: 'reopen', runtime: 'codebuddy', acpSessionId: 'sess-3' });
    expect(attempts[1]?.generationId).toBe(generations[1]!.id);
    expect(attempts[1]?.acpSessionId).toBe('sess-3');
    expect(h.store.getConversation(conversation.id)?.harnessSessionId).toBe('sess-3');

    // Two agent rows: the throttled attempt (empty, failed) and the backup answer.
    const agents = h.store.listMessages(conversation.id).filter(message => message.role === 'agent');
    const secondTurnAgents = agents.filter(message => message.turnId === second.turn.id);
    expect(secondTurnAgents).toHaveLength(2);
    expect(secondTurnAgents[0]).toMatchObject({
      attempt: 1,
      content: '',
      status: 'failed',
      runtime: 'doubao',
      requestedRuntime: 'doubao',
      failureKind: 'rate_limit',
    });
    expect(secondTurnAgents[1]).toMatchObject({
      attempt: 2,
      content: '备用答案',
      status: 'complete',
      runtime: 'codebuddy',
      requestedRuntime: 'doubao',
    });

    const system = h.store.listMessages(conversation.id).filter(message => message.role === 'system').map(message => message.content);
    expect(system.some(text => text.includes('运行时 doubao 被限流') && text.includes('codebuddy') && text.includes('最近 2 条消息'))).toBe(true);

    // The fallback generation rebuilds the recent transcript from messages.
    const fallbackBlocks = promptTexts(h.records.prompts[2]);
    const historyBlock = fallbackBlocks.find(text => text.includes('[对话历史（重建）]')) ?? '';
    expect(historyBlock).toContain('[user] 第一问');
    expect(historyBlock).toContain('[agent] 答-1');
    expect(fallbackBlocks[fallbackBlocks.length - 1]).toBe('第二问');
  });

  it('never switches runtimes after body output or a tool side effect: partial text stays and the turn fails', async () => {
    const h = makeHarness({
      fallbackRuntime: 'codebuddy',
      behaviors: [{ capabilities: { loadSession: true }, promptChunks: ['半截正文'], promptError: RATE_LIMIT_TEXT }],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const employee = agentEmployee();
    const { turn } = h.service.startTurn({
      conversation,
      employee,
      systemPrompt: employee.profile!.systemPrompt,
      skills: [],
      history: [],
      userText: '来一段',
    });
    const terminal = await settle(h.hub, turn.id);
    expect(terminal).toMatchObject({ type: 'error', kind: 'rate_limit' });
    expect(h.records.commands.map(entry => entry.command)).toEqual(['doubao']);
    expect(h.store.getTurn(turn.id)).toMatchObject({
      status: 'failed',
      attemptCount: 1,
      runtime: 'doubao',
      requestedRuntime: 'doubao',
      failureKind: 'rate_limit',
    });
    const agent = h.store.listMessages(conversation.id).find(message => message.role === 'agent');
    expect(agent).toMatchObject({ content: '半截正文', status: 'failed', failureKind: 'rate_limit' });
    const system = h.store.listMessages(conversation.id).filter(message => message.role === 'system').map(message => message.content);
    expect(system.some(text => text.includes('自动切换'))).toBe(false);
    expect(h.store.listSessionGenerations(conversation.id)).toHaveLength(1);
  });

  it('treats a throttled answer that arrives as plain body text as a rate-limit failure', async () => {
    const h = makeHarness({
      behaviors: [{ capabilities: { loadSession: true }, promptChunks: [RATE_LIMIT_TEXT] }],
    });
    const conversation = h.store.createConversation({ employeeId: 'emp-1', runtimeId: 'doubao' });
    const { turn } = h.service.startTurn({
      conversation,
      employee: agentEmployee(),
      systemPrompt: '你是小豆。',
      skills: [],
      history: [],
      userText: '问一下',
    });
    const terminal = await settle(h.hub, turn.id);
    expect(terminal).toMatchObject({ type: 'error', kind: 'rate_limit' });
    expect(h.store.getTurn(turn.id)).toMatchObject({ status: 'failed', failureKind: 'rate_limit' });
    const agent = h.store.listMessages(conversation.id).find(message => message.role === 'agent');
    expect(agent).toMatchObject({ status: 'failed', failureKind: 'rate_limit' });
    expect(agent?.content).toContain('429');
  });
});