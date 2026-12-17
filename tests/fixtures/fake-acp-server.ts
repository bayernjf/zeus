/**
 * Fake ACP (Agent Client Protocol) server — a scriptable stdio simulator that
 * plays the *Agent* side of ACP v1 (JSON-RPC 2.0 over newline-delimited stdio).
 *
 * It exists as the integration-test base for the M10a ACP client and the
 * streaming SSE work: the client cannot be exercised against a real codebuddy /
 * doubao process in unit tests, so the failure modes it must survive are
 * reproduced here deterministically.
 *
 * Unlike `src/mcp-server.ts` (which plays the MCP *server* for the apollo
 * bridge), this module answers `initialize` / `session/new` / `session/prompt`,
 * emits `session/update` notifications, and can raise `session/request_permission`
 * to the client — the agent-side half of the wire protocol.
 *
 * Four scenarios (select via `scenario`, default `streaming`):
 *   - `streaming`          chunked agent_thought + agent_message + tool_call lifecycle
 *   - `permission-cancel`  a pending permission answered with the `cancelled` outcome
 *   - `crash`              emit one chunk, then crash (non-zero exit / broken pipe)
 *   - `utf8`               split a multi-byte UTF-8 character across two writes
 */

import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

export type FakeAcpScenario = 'streaming' | 'permission-cancel' | 'crash' | 'utf8';

export type FakeAcpServerOptions = {
  input: Readable;
  output: Writable;
  scenario?: FakeAcpScenario;
  /**
   * Crash action for the `crash` scenario. Defaults to a real non-zero exit;
   * tests inject a throw so the vitest runner is not killed.
   */
  crashImpl?: () => never;
};

type JsonObject = Record<string, unknown>;
type RpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: JsonObject;
};

const PROTOCOL_VERSION = 1;
const JSONRPC = '2.0';

function rpcResult(id: RpcMessage['id'], result: unknown): JsonObject {
  return { jsonrpc: JSONRPC, id: id ?? null, result };
}

function rpcError(id: RpcMessage['id'], code: number, message: string): JsonObject {
  return { jsonrpc: JSONRPC, id: id ?? null, error: { code, message } };
}

export async function runFakeAcpServer(options: FakeAcpServerOptions): Promise<void> {
  const scenario = options.scenario ?? 'streaming';
  const crash = options.crashImpl ?? ((): never => process.exit(1));

  const sessionId = 'fake-session-1';
  let permissionCounter = 0;
  // permission request id -> the session/prompt id it belongs to. The prompt
  // response is deferred until the client answers (or cancels) the permission.
  const pendingPermissions = new Map<string, RpcMessage['id']>();

  const write = (message: unknown): void => {
    options.output.write(`${JSON.stringify(message)}\n`);
  };
  const writeBytes = (chunk: Buffer): void => {
    options.output.write(chunk);
  };
  const update = (payload: JsonObject): void => {
    write({ jsonrpc: JSONRPC, method: 'session/update', params: { sessionId, update: payload } });
  };
  const textChunk = (sessionUpdate: string, text: string): JsonObject => ({
    sessionUpdate,
    content: { type: 'text', text },
  });

  const lines = createInterface({ input: options.input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let request: RpcMessage;
    try {
      request = JSON.parse(line) as RpcMessage;
    } catch {
      write(rpcError(null, -32700, 'parse error'));
      continue;
    }

    // A response to a `session/request_permission` we raised earlier. The only
    // meaningful answer here is `cancelled` (the permission-cancel scenario);
    // a `selected` outcome simply lets the turn keep going in real life, but the
    // fake server has no further work, so either way we close the pending prompt.
    if (request.id !== undefined && request.id !== null && pendingPermissions.has(String(request.id))) {
      const promptId = pendingPermissions.get(String(request.id))!;
      pendingPermissions.delete(String(request.id));
      write(rpcResult(promptId, { stopReason: 'cancelled' }));
      continue;
    }

    if (request.method === 'initialize') {
      const clientInfo = (request.params?.clientInfo ?? {}) as { name?: unknown };
      if (typeof clientInfo.name !== 'string' || clientInfo.name.length === 0) {
        write(rpcError(request.id, -32602, 'Product name is required'));
        continue;
      }
      write(
        rpcResult(request.id, {
          protocolVersion: PROTOCOL_VERSION,
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: {
              resume: true,
              close: true,
              systemPrompt: { mode: 'append' },
            },
            promptCapabilities: { image: false, audio: false, embeddedContext: true },
            mcpCapabilities: { http: true, sse: false },
          },
          agentInfo: { name: 'fake-acp', title: 'Fake ACP Agent', version: '0.0.0' },
          authMethods: [],
        }),
      );
      continue;
    }

    if (request.method === 'session/new') {
      write(rpcResult(request.id, { sessionId, modes: ['default', 'auto'] }));
      continue;
    }

    if (request.method === 'session/cancel') {
      // Notification: no response. A running turn is stopped below by whichever
      // prompt has an in-flight permission or is mid-stream.
      continue;
    }

    if (request.method !== 'session/prompt') {
      write(rpcError(request.id, -32601, `method not found: ${request.method ?? ''}`));
      continue;
    }

    const promptId = request.id;

    if (scenario === 'streaming') {
      update(textChunk('agent_thought_chunk', 'thinking about the answer'));
      update(textChunk('agent_thought_chunk', 'computing the sum'));
      update(textChunk('agent_message_chunk', '1+1 '));
      update(textChunk('agent_message_chunk', '等于 '));
      update(textChunk('agent_message_chunk', '2。'));
      update({ sessionUpdate: 'tool_call', toolCallId: 'call_001', title: 'Verify the result', kind: 'think', status: 'pending' });
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_001', status: 'completed' });
      write(rpcResult(promptId, { stopReason: 'end_turn' }));
      continue;
    }

    if (scenario === 'permission-cancel') {
      update(textChunk('agent_message_chunk', 'running a command'));
      update({ sessionUpdate: 'tool_call', toolCallId: 'call_001', title: 'Run a shell command', kind: 'execute', status: 'pending' });
      permissionCounter += 1;
      const permissionId = `perm-${permissionCounter}`;
      pendingPermissions.set(permissionId, promptId);
      write({
        jsonrpc: JSONRPC,
        id: permissionId,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 'call_001' },
          options: [
            { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
          ],
        },
      });
      // The session/prompt response is deferred until the client answers the
      // permission (handled at the top of the loop).
      continue;
    }

    if (scenario === 'crash') {
      update(textChunk('agent_message_chunk', 'partial output before the crash'));
      crash();
    }

    // scenario === 'utf8'
    {
      const text = 'streaming chunk 😀';
      const lineJson = `${JSON.stringify({
        jsonrpc: JSONRPC,
        method: 'session/update',
        params: { sessionId, update: textChunk('agent_message_chunk', text) },
      })}\n`;
      const buf = Buffer.from(lineJson, 'utf8');
      // '😀' is 4 UTF-8 bytes and everything before it is ASCII, so its char
      // index equals its byte offset. Split one byte in: the first write ends
      // with the lead byte (0xF0) of the emoji.
      const split = lineJson.indexOf('😀') + 1;
      writeBytes(buf.subarray(0, split));
      writeBytes(buf.subarray(split));
      write(rpcResult(promptId, { stopReason: 'end_turn' }));
    }
  }
}
