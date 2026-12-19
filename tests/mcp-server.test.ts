import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { MCP_TOOLS, runMcpServer } from '../src/mcp-server.js';

async function bridge(lines: unknown[], options: { token?: string; fetchImpl?: typeof fetch; profile?: 'all' | 'board' } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on('data', chunk => chunks.push(Buffer.from(chunk)));
  const done = runMcpServer({
    input,
    output,
    env: { ZEUS_MCP_BASE_URL: 'http://zeus.test/', ...(options.token ? { ZEUS_INTERNAL_TOKEN: options.token } : {}) },
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    timeoutMs: 1000,
  });
  for (const line of lines) input.write(`${JSON.stringify(line)}\n`);
  input.end();
  await done;
  return chunks.join('').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
}

describe('apollo MCP bridge', () => {
  it('initializes, lists migrated apollo and board tools, and keeps every schema an object', async () => {
    const responses = await bridge([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 2, method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    ]);
    expect(responses).toHaveLength(2);
    expect((responses[0]!.result as { protocolVersion: string }).protocolVersion).toBe('2025-06-18');
    const tools = (responses[1]!.result as { tools: Array<{ name: string; inputSchema: { type: string; properties: object } }> }).tools;
    expect(tools).toHaveLength(MCP_TOOLS.length);
    expect(tools.every(tool => tool.name.startsWith('apollo_') || tool.name.startsWith('board_'))).toBe(true);
    expect(tools.every(tool => tool.inputSchema.type === 'object' && typeof tool.inputSchema.properties === 'object')).toBe(true);
    expect(tools.map(tool => tool.name)).toContain('apollo_create_task');
    expect(tools.map(tool => tool.name)).toContain('apollo_get_coordinator');
    expect(tools.map(tool => tool.name)).not.toContain('apollo_create_project');
  });

  it('advertises the board tools and keeps destructive or human-gated routes out of the tool surface', () => {
    const names = MCP_TOOLS.map(def => def.name);
    expect(names).toContain('board_list_participants');
    expect(names).toContain('board_search_tasks');
    expect(names).toContain('board_create_task');
    expect(names).toContain('board_get_task');
    expect(names).toContain('board_update_task');
    expect(names).toContain('board_move_task');
    expect(names).toContain('board_add_comment');
    expect(names).toContain('board_run_task');
    expect(names).toContain('board_get_run');
    // Deleting a card and settling review stay behind the human gate.
    expect(names).not.toContain('board_delete_task');
    expect(names).not.toContain('board_accept_review');
    expect(names).not.toContain('board_reject_review');
    expect(MCP_TOOLS.filter(def => def.name.startsWith('board_')).every(def => String(def.method) !== 'DELETE')).toBe(true);

    const byName = new Map(MCP_TOOLS.map(def => [def.name, def]));
    const createProps = (byName.get('board_create_task')!.inputSchema.properties ?? {}) as Record<string, unknown>;
    expect(createProps).not.toHaveProperty('status');
    expect(createProps).toHaveProperty('clientRef');
    const searchTool = byName.get('board_search_tasks')!;
    expect(searchTool.method).toBe('GET');
    const searchProps = (searchTool.inputSchema.properties ?? {}) as Record<string, unknown>;
    expect(searchProps).toHaveProperty('q');
    expect(searchProps).toHaveProperty('status');
    expect(searchProps).toHaveProperty('assignee');
    expect(searchProps).toHaveProperty('limit');
    const moveProps = (byName.get('board_move_task')!.inputSchema.properties ?? {}) as Record<string, { enum?: string[] }>;
    expect(moveProps.status?.enum).toEqual(['backlog', 'todo', 'in_progress', 'in_review', 'blocked']);
    expect(moveProps.status?.enum).not.toContain('done');
    const updateProps = (byName.get('board_update_task')!.inputSchema.properties ?? {}) as Record<string, { oneOf?: Array<{ type: string }> }>;
    expect(updateProps.assignee?.oneOf?.some(option => option.type === 'null')).toBe(true);
    const runProps = (byName.get('board_run_task')!.inputSchema.properties ?? {}) as Record<string, unknown>;
    expect(runProps).not.toHaveProperty('review');
  });

  it('board profile exposes only board tools and rejects legacy apollo tool calls', async () => {
    const responses = await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'apollo_get_task', arguments: { taskId: 't-1' } } },
    ], { profile: 'board', fetchImpl: async () => new Response('{}') });
    const tools = (responses[0]!.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.length).toBe(9);
    expect(tools.every(tool => tool.name.startsWith('board_'))).toBe(true);
    const result = responses[1]!.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('unknown tool');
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

  it('creates a board card through the board POST route with the full body', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: 'b-1', status: 'todo' }), { status: 201 }));
    await bridge([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'board_create_task',
          arguments: {
            title: '给看板加导出按钮',
            description: '把当前筛选结果导出为 CSV',
            acceptance: '点导出能下载文件',
            repo: '/Users/jiangfeng/000mycodes/zeus',
            assignee: '@agent:doubao',
            origin: '@agent:doubao',
            status: 'done',
            clientRef: 'chat-turn-7',
          },
        },
      },
    ], { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('http://zeus.test/api/v1/board/tasks');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      title: '给看板加导出按钮',
      assignee: '@agent:doubao',
      origin: '@agent:doubao',
      repo: '/Users/jiangfeng/000mycodes/zeus',
      clientRef: 'chat-turn-7',
    });
    expect(body).not.toHaveProperty('status');
  });

  it('searches board cards with query filters and a bounded default limit', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ tasks: [] }), { status: 200 }));
    await bridge([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'board_search_tasks',
          arguments: { q: 'export csv', status: 'todo', assignee: '@agent:doubao', organizationId: 'o-1', limit: 10 },
        },
      },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'board_search_tasks', arguments: {} },
      },
    ], { fetchImpl });
    const calls = fetchImpl.mock.calls as unknown as Array<[URL, RequestInit]>;
    const firstUrl = calls[0]![0];
    expect(firstUrl.pathname).toBe('/api/v1/board/tasks');
    expect(firstUrl.searchParams.get('q')).toBe('export csv');
    expect(firstUrl.searchParams.get('status')).toBe('todo');
    expect(firstUrl.searchParams.get('assignee')).toBe('@agent:doubao');
    expect(firstUrl.searchParams.get('organizationId')).toBe('o-1');
    expect(firstUrl.searchParams.get('limit')).toBe('10');
    expect(calls[0]![1].method).toBe('GET');
    expect(calls[0]![1].body).toBeUndefined();
    expect(calls[1]![0].searchParams.get('limit')).toBe('50');
    expect(calls[1]![0].search).toBe('?limit=50');
  });

  it('edits a board card through the PATCH route with a JSON body', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: 'b-1' }), { status: 200 }));
    await bridge([
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'board_update_task', arguments: { taskId: 'b-1', acceptance: null, title: 'new title' } },
      },
    ], { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('http://zeus.test/api/v1/board/tasks/b-1');
    expect(init.method).toBe('PATCH');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual({ acceptance: null, title: 'new title' });
  });

  it('moves, comments, runs and reads the run through the board routes', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'board_move_task', arguments: { taskId: 'b/1', status: 'in_review' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'board_add_comment', arguments: { taskId: 'b-1', content: '已完成，请 review', authorKind: 'agent', authorId: 'doubao' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'board_run_task', arguments: { taskId: 'b-1', repo: '/tmp/repo', review: true } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'board_get_run', arguments: { taskId: 'b-1' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'board_list_participants', arguments: { organizationId: 'o-1' } } },
    ], { fetchImpl });
    const calls = fetchImpl.mock.calls as unknown as Array<[URL, RequestInit]>;
    expect(calls[0]![0].toString()).toBe('http://zeus.test/api/v1/board/tasks/b%2F1/move');
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({ status: 'in_review' });
    expect(calls[1]![0].toString()).toBe('http://zeus.test/api/v1/board/tasks/b-1/comments');
    expect(JSON.parse(String(calls[1]![1].body))).toMatchObject({ content: '已完成，请 review', authorKind: 'agent' });
    expect(calls[2]![0].toString()).toBe('http://zeus.test/api/v1/board/tasks/b-1/run');
    expect(JSON.parse(String(calls[2]![1].body))).toEqual({ repo: '/tmp/repo' });
    // board_get_run reads card diagnostics over GET: no body, no content-type.
    expect(calls[3]![0].toString()).toBe('http://zeus.test/api/v1/board/tasks/b-1');
    expect(calls[3]![1].method).toBe('GET');
    expect(calls[3]![1].body).toBeUndefined();
    expect(calls[4]![0].toString()).toBe('http://zeus.test/api/v1/board/participants?organizationId=o-1');
  });

  it('surfaces board validation errors as tool errors with the service error code', async () => {
    const responses = await bridge([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'board_move_task', arguments: { taskId: 'b-1', status: 'nope' } } },
    ], { fetchImpl: async () => new Response(JSON.stringify({ code: 'BOARD_VALIDATION', message: 'unknown board status: nope' }), { status: 400 }) });
    const result = responses[0]!.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ code: 'BOARD_VALIDATION' });
  });
});
