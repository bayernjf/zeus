import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { MCP_TOOLS, runMcpServer } from '../src/mcp-server.js';

async function bridge(lines: unknown[], options: { token?: string; fetchImpl?: typeof fetch } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on('data', chunk => chunks.push(Buffer.from(chunk)));
  const done = runMcpServer({
    input,
    output,
    env: { ZEUS_MCP_BASE_URL: 'http://zeus.test/', ...(options.token ? { ZEUS_INTERNAL_TOKEN: options.token } : {}) },
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    timeoutMs: 1000,
  });
  for (const line of lines) input.write(`${JSON.stringify(line)}\n`);
  input.end();
  await done;
  return chunks.join('').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
}

describe('apollo MCP bridge', () => {
  it('initializes, lists only migrated apollo tools, and keeps every schema an object', async () => {
    const responses = await bridge([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    ]);
    expect(responses).toHaveLength(2);
    expect((responses[0]!.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18');
    const tools = (responses[1]!.result as { tools: Array<{ name: string; inputSchema: { type: string; properties: object } }> }).tools;
    expect(tools).toHaveLength(MCP_TOOLS.length);
    expect(tools.every(tool => tool.name.startsWith('apollo_'))).toBe(true);
    expect(tools.every(tool => tool.inputSchema.type === 'object' && typeof tool.inputSchema.properties === 'object')).toBe(true);
    expect(tools.map(tool => tool.name)).toContain('apollo_create_task');
    expect(tools.map(tool => tool.name)).toContain('apollo_get_coordinator');
    expect(tools.map(tool => tool.name)).not.toContain('apollo_create_project');
  });

  it('calls a read tool with bearer auth and returns upstream JSON as text', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: 't-1', title: 'Migration' }), { status: 200 }));
    const responses = await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'apollo_get_task', arguments: { taskId: 't-1' } } },
    ], { token: 'tok', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('http://zeus.test/api/v1/apollo/tasks/t-1');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    const result = responses[0]!.result as { content: Array<{ text: string }>; isError?: boolean };
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0]!.text)).toEqual({ id: 't-1', title: 'Migration' });
  });

  it('posts a task body to create a task', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: 't-2' }), { status: 201 }));
    await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'apollo_create_task', arguments: { organizationId: 'o-1', title: 'Task', runtimeId: 'codex', instruction: 'do it' } } },
    ], { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('http://zeus.test/api/v1/apollo/tasks');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({ organizationId: 'o-1', title: 'Task', runtimeId: 'codex' });
  });

  it('marks HTTP errors and unknown tools as tool errors instead of crashing the bridge', async () => {
    const responses = await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'apollo_get_task', arguments: { taskId: 'missing' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'apollo_nope', arguments: {} } },
      { jsonrpc: '2.0', id: 3, method: 'nope' },
    ], { fetchImpl: async () => new Response('not found', { status: 404 }) });
    const first = responses[0]!.result as { isError: boolean; content: Array<{ text: string }> };
    expect(first.isError).toBe(true);
    expect(first.content[0]!.text).toBe('not found');
    const second = responses[1]!.result as { isError: boolean; content: Array<{ text: string }> };
    expect(second.isError).toBe(true);
    expect(second.content[0]!.text).toContain('unknown tool');
    expect((responses[2]!.error as { code: number }).code).toBe(-32601);
  });

  it('reports parse and invalid-request errors with JSON-RPC codes', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on('data', chunk => chunks.push(Buffer.from(chunk)));
    const done = runMcpServer({ input, output, fetchImpl: async () => new Response('{}') });
    input.write('not json\n');
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 9 })}\n`);
    input.end();
    await done;
    const responses = chunks.join('').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
    expect((responses[0]!.error as { code: number }).code).toBe(-32700);
    expect((responses[1]!.error as { code: number }).code).toBe(-32600);
  });

  it('builds audit query strings without dropping numeric limits', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 }));
    await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'apollo_list_audit', arguments: { executor: 'codex', limit: 5 } } },
    ], { fetchImpl });
    const [url] = fetchImpl.mock.calls[0]! as unknown as [URL];
    expect(url.toString()).toBe('http://zeus.test/api/audit?executor=codex&limit=5');
  });
});
