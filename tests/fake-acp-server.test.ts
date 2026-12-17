import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { runFakeAcpServer, type FakeAcpScenario } from './fixtures/fake-acp-server.js';

/**
 * The fake ACP server is the integration-test base for the M10a ACP client:
 * it reproduces the four failure modes (streaming / permission-cancel / crash /
 * UTF-8 chunk split) deterministically, over the same PassThrough bridge used
 * by `tests/mcp-server.test.ts`, so the client's protocol layer can be driven
 * without a real codebuddy/doubao process.
 */

type WireMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string };
  params?: Record<string, unknown>;
};

const initialize = { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: 1, clientInfo: { name: 'test-client' } } };
const sessionNew = { jsonrpc: '2.0', id: 1, method: 'session/new', params: { cwd: '/tmp', mcpServers: [] } };
const prompt = { jsonrpc: '2.0', id: 2, method: 'session/prompt', params: { sessionId: 'fake-session-1', prompt: [{ type: 'text', text: 'hi' }] } };

/** A Writable that records each write() call verbatim, for byte-boundary asserts. */
class RecordingWritable extends Writable {
  readonly writes: Buffer[] = [];
  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.writes.push(Buffer.from(chunk));
    callback();
  }
}

async function bridge(inputs: unknown[], scenario?: FakeAcpScenario): Promise<WireMessage[]> {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on('data', chunk => chunks.push(Buffer.from(chunk)));
  const done = runFakeAcpServer({ input, output, ...(scenario === undefined ? {} : { scenario }) });
  for (const line of inputs) input.write(`${JSON.stringify(line)}\n`);
  input.end();
  await done;
  return Buffer.concat(chunks)
    .toString('utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as WireMessage);
}

function updatesOf(messages: WireMessage[]): WireMessage[] {
  return messages.filter(message => message.method === 'session/update');
}

describe('fake ACP server', () => {
  it('rejects initialize without clientInfo.name with -32602', async () => {
    const responses = await bridge([
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: 1 } },
    ]);
    expect(responses).toHaveLength(1);
    expect(responses[0]!.error!.code).toBe(-32602);
  });

  it('negotiates protocol v1 and advertises session capabilities', async () => {
    const responses = await bridge([initialize]);
    const result = responses[0]!.result as {
      protocolVersion: number;
      agentCapabilities: { loadSession: boolean; sessionCapabilities: { resume: boolean; close: boolean; systemPrompt: { mode: string } } };
    };
    expect(result.protocolVersion).toBe(1);
    expect(result.agentCapabilities.loadSession).toBe(true);
    expect(result.agentCapabilities.sessionCapabilities.resume).toBe(true);
    expect(result.agentCapabilities.sessionCapabilities.close).toBe(true);
    expect(result.agentCapabilities.sessionCapabilities.systemPrompt.mode).toBe('append');
  });

  it('creates a session with a stable session id', async () => {
    const responses = await bridge([initialize, sessionNew]);
    const result = responses[1]!.result as { sessionId: string };
    expect(result.sessionId).toBe('fake-session-1');
  });

  it('streams thought/message/tool updates and ends the turn', async () => {
    const responses = await bridge([initialize, sessionNew, prompt]);
    const updates = updatesOf(responses);
    expect(updates.map(update => (update.params!.update as { sessionUpdate: string }).sessionUpdate)).toEqual([
      'agent_thought_chunk',
      'agent_thought_chunk',
      'agent_message_chunk',
      'agent_message_chunk',
      'agent_message_chunk',
      'tool_call',
      'tool_call_update',
    ]);
    const messageText = updates
      .map(update => (update.params!.update as { sessionUpdate: string; content?: { text?: string } }))
      .filter(update => update.sessionUpdate === 'agent_message_chunk')
      .map(update => update.content!.text!)
      .join('');
    expect(messageText).toBe('1+1 等于 2。');
    const promptResponse = responses.find(message => message.id === 2);
    expect((promptResponse!.result as { stopReason: string }).stopReason).toBe('end_turn');
  });

  it('raises a permission request and closes the turn as cancelled on a cancelled outcome', async () => {
    const responses = await bridge([
      initialize,
      sessionNew,
      prompt,
      { jsonrpc: '2.0', id: 'perm-1', result: { outcome: { outcome: 'cancelled' } } },
    ], 'permission-cancel');
    const permissionRequest = responses.find(message => message.method === 'session/request_permission');
    expect(permissionRequest).toBeDefined();
    const options = (permissionRequest!.params as { options: Array<{ optionId: string }> }).options;
    expect(options.map(option => option.optionId)).toContain('allow-once');
    const promptResponse = responses.find(message => message.id === 2);
    expect((promptResponse!.result as { stopReason: string }).stopReason).toBe('cancelled');
  });

  it('emits a partial chunk then crashes without a stop reason', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', chunk => chunks.push(Buffer.from(chunk)));
    const done = runFakeAcpServer({
      input,
      output,
      scenario: 'crash',
      crashImpl: () => {
        throw new Error('fake crash');
      },
    });
    for (const line of [initialize, sessionNew, prompt]) input.write(`${JSON.stringify(line)}\n`);
    input.end();
    await expect(done).rejects.toThrow('fake crash');
    const text = Buffer.concat(chunks).toString('utf8');
    expect(text).toContain('partial output before the crash');
    expect(text).not.toContain('stopReason');
  });

  it('splits a multi-byte UTF-8 character across two writes without losing bytes', async () => {
    const input = new PassThrough();
    const output = new RecordingWritable();
    const done = runFakeAcpServer({ input, output, scenario: 'utf8' });
    for (const line of [initialize, sessionNew, prompt]) input.write(`${JSON.stringify(line)}\n`);
    input.end();
    await done;

    const joined = Buffer.concat(output.writes).toString('utf8');
    expect(joined).toContain('streaming chunk 😀');
    // '😀' is U+1F600 (UTF-8 F0 9F 98 80): the split writes one byte in, so some
    // write() ends with the lead byte 0xF0 — proof the boundary cut mid-character.
    expect(output.writes.some(write => write.length > 0 && write[write.length - 1] === 0xf0)).toBe(true);
  });

  it('answers unknown methods with -32601', async () => {
    const responses = await bridge([initialize, { jsonrpc: '2.0', id: 3, method: 'nope' }]);
    const error = responses.find(message => message.id === 3);
    expect(error!.error!.code).toBe(-32601);
  });
});
