import { EventEmitter } from 'node:events';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  AcpClient,
  AcpError,
  probeCapabilities,
  type AcpChatEvent,
} from './acp-client.js';

/**
 * The ACP client is exercised against a scriptable fake *agent* subprocess
 * (injected through `spawnImpl`, the same seam as `tests/mcp-stdio-client.test.ts`).
 * The real `tests/fixtures/fake-acp-server.ts` covers the wire format; here the
 * fake speaks the agent half in-process so the client's notification routing,
 * session semantics and `session/update` → event mapping can be asserted without
 * a real codebuddy/doubao binary.
 */

interface FakeAcpChild {
  child: ChildProcessWithoutNullStreams;
  sent: string[];
  emitLine: (line: string) => void;
  kills: string[];
  spawnOptions: Record<string, unknown>;
}

type Scenario = 'streaming' | 'permission-cancel' | 'permission-numeric';

function fakeAcpSpawn(
  options: { scenario?: Scenario; rejectInitialize?: boolean; hangOn?: string } = {},
): { spawnImpl: typeof import('node:child_process').spawn; take: () => FakeAcpChild } {
  const scenario = options.scenario ?? 'streaming';
  let current: FakeAcpChild | undefined;
  let spawnSeq = 0;

  const spawnImpl = (() => {
    const stdout = new Readable({ read() {} });
    const stderr = new Readable({ read() {} });
    const sent: string[] = [];
    const kills: string[] = [];
    // The prompt response deferred until the client answers the permission.
    let pendingPermissionPromptId: number | string | undefined;
    let pendingPermissionId: number | string | undefined;

    const push = (message: unknown): void => {
      stdout.push(`${JSON.stringify(message)}\n`);
    };
    const pushUpdate = (sessionId: string, update: Record<string, unknown>): void => {
      push({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
    };
    const textChunk = (sessionUpdate: string, text: string): Record<string, unknown> => ({
      sessionUpdate,
      content: { type: 'text', text },
    });

    const respond = (request: { id?: number | string; method?: string }) => {
      if (request.id === undefined) return; // notification → no response
      if (request.method === options.hangOn) return; // a wedged agent never answers
      if (request.method === 'initialize' && options.rejectInitialize) {
        push({ jsonrpc: '2.0', id: request.id, error: { code: -32602, message: 'Product name is required' } });
        return;
      }
      if (request.method === 'session/prompt') {
        if (scenario === 'permission-numeric') {
          push({
            jsonrpc: '2.0',
            id: 7,
            method: 'session/request_permission',
            params: {
              sessionId: 'fake-session-1',
              toolCall: { toolCallId: 'call_num' },
              options: [
                { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
                { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
              ],
            },
          });
          pendingPermissionPromptId = request.id;
          pendingPermissionId = 7;
          return;
        }
        if (scenario === 'permission-cancel') {
          push({
            jsonrpc: '2.0',
            id: 'perm-1',
            method: 'session/request_permission',
            params: {
              sessionId: 'fake-session-1',
              toolCall: { toolCallId: 'call_001' },
              options: [
                { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
                { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
              ],
            },
          });
          pendingPermissionPromptId = request.id;
          pendingPermissionId = 'perm-1';
          return;
        }
        pushUpdate('fake-session-1', textChunk('agent_thought_chunk', 'thinking'));
        pushUpdate('fake-session-1', textChunk('agent_message_chunk', '1+1 '));
        pushUpdate('fake-session-1', textChunk('agent_message_chunk', '等于 '));
        pushUpdate('fake-session-1', textChunk('agent_message_chunk', '2。'));
        pushUpdate('fake-session-1', { sessionUpdate: 'tool_call', toolCallId: 'call_001', title: 'Verify', kind: 'think', status: 'pending' });
        pushUpdate('fake-session-1', { sessionUpdate: 'tool_call_update', toolCallId: 'call_001', status: 'completed' });
        push({ jsonrpc: '2.0', id: request.id, result: { stopReason: 'end_turn' } });
        return;
      }
      let result: unknown = {};
      if (request.method === 'initialize') {
        result = {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { resume: true, close: true, systemPrompt: { mode: 'append' } },
            promptCapabilities: { image: false, audio: false, embeddedContext: true },
            mcpCapabilities: { http: true, sse: false },
          },
          agentInfo: { name: 'fake-acp', version: '0.0.0' },
          authMethods: [],
        };
      } else if (request.method === 'session/new') {
        result = { sessionId: 'fake-session-1', modes: ['default', 'auto'] };
      }
      push({ jsonrpc: '2.0', id: request.id, result });
    };

    const stdin = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        const text = chunk.toString();
        sent.push(text);
        try {
          const parsed = JSON.parse(text) as { id?: number | string; method?: string; result?: unknown };
          if (pendingPermissionPromptId !== undefined && pendingPermissionId !== undefined && parsed.id === pendingPermissionId && parsed.result !== undefined) {
            const promptId = pendingPermissionPromptId;
            pendingPermissionPromptId = undefined;
            pendingPermissionId = undefined;
            push({ jsonrpc: '2.0', id: promptId, result: { stopReason: scenario === 'permission-numeric' ? 'end_turn' : 'cancelled' } });
          } else {
            respond(parsed);
          }
        } catch {
          // non-JSON line; ignore in the fake
        }
        callback();
      },
    });

    const child = new EventEmitter() as unknown as ChildProcessWithoutNullStreams;
    Object.assign(child, {
      pid: 4242 + spawnSeq++,
      stdin,
      stdout,
      stderr,
      kill(signal?: string) {
        kills.push(signal ?? 'SIGTERM');
      },
    });
    current = {
      child,
      sent,
      kills,
      spawnOptions: {},
      emitLine: (line: string) => stdout.push(`${line}\n`),
    };
    return child;
  }) as unknown as typeof import('node:child_process').spawn;

  const capturing = ((command: string, args: string[], spawnOptions: Record<string, unknown>) => {
    const child = spawnImpl(command, args, spawnOptions as never);
    current!.spawnOptions = spawnOptions;
    return child;
  }) as unknown as typeof import('node:child_process').spawn;

  return { spawnImpl: capturing, take: () => current! };
}

function collect(client: AcpClient): { events: AcpChatEvent[]; permission: Promise<AcpChatEvent> } {
  const events: AcpChatEvent[] = [];
  let resolvePermission!: (event: AcpChatEvent) => void;
  const permission = new Promise<AcpChatEvent>(resolve => {
    resolvePermission = resolve;
  });
  client.onEvent(event => {
    events.push(event);
    if (event.kind === 'permission_request') resolvePermission(event);
  });
  return { events, permission };
}

describe('AcpClient', () => {
  it('sends clientInfo.name on initialize and normalizes the capability probe', async () => {
    const { spawnImpl, take } = fakeAcpSpawn();
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const result = await client.initialize({ name: 'zeus', version: '0.1.0' });
    const probe = probeCapabilities(result);
    expect(probe.protocolVersion).toBe(1);
    expect(probe.loadSession).toBe(true);
    expect(probe.resume).toBe(true);
    expect(probe.close).toBe(true);
    expect(probe.systemPrompt).toEqual({ supported: true, mode: 'append' });
    expect(probe.mcpCapabilities).toEqual({ http: true, sse: false });
    expect(probe.authMethods).toEqual([]);

    const init = take().sent.map(line => JSON.parse(line) as { method: string; params?: { clientInfo?: { name: string } } }).find(m => m.method === 'initialize');
    expect(init?.params?.clientInfo?.name).toBe('zeus');
    client.close();
  });

  it('creates a session and records its id', async () => {
    const { spawnImpl } = fakeAcpSpawn();
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const session = await client.newSession({ cwd: '/tmp' });
    expect(session.sessionId).toBe('fake-session-1');
    expect(session.modes).toEqual(['default', 'auto']);
    client.close();
  });

  it('sends systemPrompt on session/new and cwd/mcpServers/systemPrompt on load/resume (M10d)', async () => {
    const { spawnImpl, take } = fakeAcpSpawn();
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const systemPrompt = { mode: 'append' as const, content: [{ type: 'text' as const, text: '你是小豆。' }] };
    await client.newSession({ cwd: '/ws', mcpServers: [], systemPrompt });
    await client.load({ sessionId: 's1', cwd: '/ws', mcpServers: [], systemPrompt });
    await client.resume({ sessionId: 's2', cwd: '/ws', mcpServers: [] });

    const sent = take().sent.map(line => JSON.parse(line) as { method: string; params?: Record<string, unknown> });
    expect(sent.find(m => m.method === 'session/new')?.params).toMatchObject({ cwd: '/ws', mcpServers: [], systemPrompt });
    expect(sent.find(m => m.method === 'session/load')?.params).toMatchObject({
      sessionId: 's1',
      cwd: '/ws',
      mcpServers: [],
      systemPrompt,
    });
    expect(sent.find(m => m.method === 'session/resume')?.params).toMatchObject({
      sessionId: 's2',
      cwd: '/ws',
      mcpServers: [],
    });
    client.close();
  });

  it('normalizes the schema 1.16 systemPrompt capability shapes', () => {
    const base = { protocolVersion: 1 };
    expect(
      probeCapabilities({ ...base, agentCapabilities: { sessionCapabilities: { systemPrompt: {} } } }).systemPrompt,
    ).toEqual({ supported: true, mode: 'append' });
    expect(
      probeCapabilities({
        ...base,
        agentCapabilities: { sessionCapabilities: { systemPrompt: { mode: { override: {} } } } },
      }).systemPrompt,
    ).toEqual({ supported: true, mode: 'override' });
    expect(probeCapabilities({ ...base, agentCapabilities: {} }).systemPrompt).toEqual({ supported: false });
  });

  it('maps session/update notifications to chat events and resolves the stop reason', async () => {
    const { spawnImpl } = fakeAcpSpawn();
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const { events } = collect(client);
    const result = await client.prompt('fake-session-1', [{ type: 'text', text: 'hi' }]);
    expect(result.stopReason).toBe('end_turn');

    const kinds = events.map(event => event.kind);
    expect(kinds).toEqual(['thought_chunk', 'message_chunk', 'message_chunk', 'message_chunk', 'tool_call', 'tool_call_update']);
    const messageText = events
      .filter((event): event is Extract<AcpChatEvent, { kind: 'message_chunk' }> => event.kind === 'message_chunk')
      .map(event => event.text)
      .join('');
    expect(messageText).toBe('1+1 等于 2。');
    const toolCall = events.find((event): event is Extract<AcpChatEvent, { kind: 'tool_call' }> => event.kind === 'tool_call');
    expect(toolCall?.toolCallId).toBe('call_001');
    client.close();
  });

  it('answers a pending permission and resolves the turn as cancelled', async () => {
    const { spawnImpl } = fakeAcpSpawn({ scenario: 'permission-cancel' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const { permission } = collect(client);
    const resultPromise = client.prompt('fake-session-1', [{ type: 'text', text: 'run a command' }]);
    const request = await permission;
    expect(request).toMatchObject({
      kind: 'permission_request',
      permissionId: 'perm-1',
      toolCallId: 'call_001',
    });
    const options = (request as Extract<AcpChatEvent, { kind: 'permission_request' }>).options;
    expect(options.map(option => option.optionId)).toContain('allow-once');
    client.answerPermission('perm-1', 'cancelled');
    expect((await resultPromise).stopReason).toBe('cancelled');
    client.close();
  });

  it('cancel answers every pending permission with cancelled and notifies the agent', async () => {
    const { spawnImpl, take } = fakeAcpSpawn({ scenario: 'permission-cancel' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const { permission } = collect(client);
    const resultPromise = client.prompt('fake-session-1', [{ type: 'text', text: 'run a command' }]);
    await permission;
    client.cancel('fake-session-1');
    expect((await resultPromise).stopReason).toBe('cancelled');

    const lines = take().sent.map(line => JSON.parse(line) as { id?: number | string; method?: string; result?: { outcome?: { outcome: string } } });
    const answer = lines.find(line => line.id === 'perm-1');
    expect(answer?.result?.outcome?.outcome).toBe('cancelled');
    expect(lines.some(line => line.method === 'session/cancel' && line.id === undefined)).toBe(true);
    client.close();
  });

  it('answers a numeric permission request id with the same JSON-RPC id type', async () => {
    const { spawnImpl, take } = fakeAcpSpawn({ scenario: 'permission-numeric' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const { permission } = collect(client);
    const resultPromise = client.prompt('fake-session-1', [{ type: 'text', text: 'run tool' }]);
    const event = await permission;
    expect(event.kind === 'permission_request' ? event.permissionId : '').toBe('7');
    client.answerPermission('7', 'selected', 'allow_once');
    expect((await resultPromise).stopReason).toBe('end_turn');
    const lines = take().sent.map(line => JSON.parse(line) as { id?: number | string; method?: string; result?: { outcome?: { outcome: string; optionId?: string } } });
    const answer = lines.find(line => line.method === undefined && line.result?.outcome?.outcome === 'selected');
    expect(answer?.id).toBe(7);
    expect(typeof answer?.id).toBe('number');
    expect(answer?.result?.outcome?.optionId).toBe('allow_once');
    client.close();
  });

  it('surfaces a JSON-RPC error from the agent (e.g. initialize without a product name)', async () => {
    const { spawnImpl } = fakeAcpSpawn({ rejectInitialize: true });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    await expect(client.initialize({ name: 'zeus' })).rejects.toMatchObject({ name: 'AcpError' });
    await expect(client.initialize({ name: 'zeus' })).rejects.toBeInstanceOf(AcpError);
    client.close();
  });

  it('routes an unknown server-initiated request (fs/read_text_file) to a server_request event', async () => {
    const { spawnImpl, take } = fakeAcpSpawn();
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    await client.initialize({ name: 'zeus' });
    const { events } = collect(client);
    take().emitLine(JSON.stringify({ jsonrpc: '2.0', id: 'srv-1', method: 'fs/read_text_file', params: { path: '/tmp/x' } }));
    await new Promise(resolve => setImmediate(resolve));
    const request = events.find((event): event is Extract<AcpChatEvent, { kind: 'server_request' }> => event.kind === 'server_request');
    expect(request?.method).toBe('fs/read_text_file');
    client.close();
  });

  it('rejects every pending call immediately on close without waiting for process exit', async () => {
    const { spawnImpl, take } = fakeAcpSpawn({ scenario: 'permission-cancel' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    const promise = client.prompt('fake-session-1', [{ type: 'text', text: 'hi' }]);
    let settled = false;
    promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    // Wait for the prompt to be written before closing.
    await new Promise(resolve => setImmediate(resolve));
    void take;
    client.close();
    await new Promise(resolve => setImmediate(resolve));
    expect(settled).toBe(true);
    await expect(promise).rejects.toThrow(/closed/);
  });

  it('SIGKILLs SIGTERM-ignoring grandchildren after the direct child exits (B-5)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acp-b5-'));
    const pidFile = join(dir, 'grandchild.pid');
    const grandchildJs = join(dir, 'grandchild.js');
    const childJs = join(dir, 'child.js');
    // The grandchild ignores SIGTERM and keeps itself alive; a safety net
    // self-exits so a failed test can never leak it past this run.
    writeFileSync(
      grandchildJs,
      "process.on('SIGTERM', function () {}); setInterval(function () {}, 1000); setTimeout(function () { process.exit(0); }, 10000);",
    );
    // The direct child spawns the grandchild in its own process group, records
    // the grandchild pid, then idles until signalled (SIGTERM exits by default).
    writeFileSync(
      childJs,
      [
        "const { spawn } = require('node:child_process');",
        "const fs = require('node:fs');",
        "const g = spawn(process.execPath, [process.env.GRANDCHILD_JS], { stdio: 'ignore' });",
        "fs.writeFileSync(process.env.GRANDCHILD_PID_FILE, String(g.pid));",
        'setInterval(function () {}, 1000);',
      ].join('\n'),
    );
    const client = new AcpClient({
      command: process.execPath,
      args: [childJs],
      env: { GRANDCHILD_JS: grandchildJs, GRANDCHILD_PID_FILE: pidFile },
      callTimeoutSeconds: 2,
    });
    try {
      // The agent never answers, so initialize wedges and the per-request
      // timeout terminates the process group.
      await expect(client.initialize({ name: 'zeus' })).rejects.toMatchObject({ name: 'AcpError' });
      const gpid = Number(readFileSync(pidFile, 'utf8'));
      expect(gpid).toBeGreaterThan(0);
      // The direct child exited on SIGTERM, but the SIGTERM-ignoring grandchild
      // is still alive in the group before the SIGKILL escalation fires.
      expect(() => process.kill(gpid, 0)).not.toThrow();
      // Wait out the escalation grace period, then poll for the reap.
      await new Promise(resolve => setTimeout(resolve, 2500));
      let alive = true;
      for (let i = 0; i < 20; i++) {
        try {
          process.kill(gpid, 0);
        } catch {
          alive = false;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      expect(alive).toBe(false);
    } finally {
      client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('treats EPERM like ESRCH and never lets a signal failure escape a timer callback (B-6)', async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => {
      const error = new Error('EPERM: operation not permitted') as NodeJS.ErrnoException;
      error.code = 'EPERM';
      throw error;
    });
    const { spawnImpl, take } = fakeAcpSpawn({ hangOn: 'session/prompt' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl, callTimeoutSeconds: 1 });
    try {
      const promise = client.prompt('fake-session-1', [{ type: 'text', text: 'hi' }]);
      promise.catch(() => {}); // handled below; keep the fake-clock rejection off the unhandled channel
      await vi.advanceTimersByTimeAsync(1000);
      // EPERM on -pid falls back to signalling the direct child, never throws.
      expect(take().kills).toContain('SIGTERM');
      await expect(promise).rejects.toThrow(/timed out/);
      // The SIGKILL escalation must swallow the same EPERM inside its callback.
      await vi.advanceTimersByTimeAsync(2000);
      expect(take().kills).toContain('SIGKILL');
    } finally {
      client.close();
      killSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('bounds a wedged management RPC with the 30s default when callTimeoutSeconds is unset (#49)', async () => {
    vi.useFakeTimers();
    const { spawnImpl } = fakeAcpSpawn({ hangOn: 'initialize' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    try {
      const promise = client.initialize({ name: 'zeus' });
      let settled = false;
      promise.catch(() => {
        settled = true;
      });
      // Below the management default the call is still in flight.
      await vi.advanceTimersByTimeAsync(29_000);
      expect(settled).toBe(false);
      // At 30s the default per-request bound fires on initialize.
      await vi.advanceTimersByTimeAsync(1000);
      await expect(promise).rejects.toThrow(/timed out after 30s/);
    } finally {
      client.close();
      vi.useRealTimers();
    }
  });

  it('leaves session/prompt to maxWallSeconds, not the 30s management default (#49)', async () => {
    vi.useFakeTimers();
    const { spawnImpl } = fakeAcpSpawn({ hangOn: 'session/prompt' });
    const client = new AcpClient({ command: 'codebuddy', spawnImpl });
    try {
      const promise = client.prompt('fake-session-1', [{ type: 'text', text: 'hi' }]);
      let rejected = false;
      promise.catch(() => {
        rejected = true;
      });
      // A hung prompt must NOT trip a per-request timer: with no
      // callTimeoutSeconds and no maxWallSeconds the 30s management default is
      // deliberately not applied, so the turn stays in flight at 30s.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(rejected).toBe(false);
    } finally {
      client.close();
      vi.useRealTimers();
    }
  });
});
