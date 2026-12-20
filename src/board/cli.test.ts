import { describe, expect, it, vi } from 'vitest';
import { runBoardCli } from './cli.js';

interface Call {
  url: string;
  method: string;
  body: unknown;
  auth: string | null;
}

function fakeFetch(
  handler: (call: Call) => { status?: number; body: unknown },
): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      auth: new Headers(init?.headers).get('authorization'),
    };
    calls.push(call);
    const result = handler(call);
    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const card = {
  format: 'zeus-board-task',
  version: 1,
  id: 'b-001',
  title: 'Ship the board',
  status: 'todo',
  assignee: { type: 'agent', id: 'codex', name: 'codex' },
  createdAt: '2026-12-05T00:00:00.000Z',
  updatedAt: '2026-12-05T00:00:00.000Z',
};

describe('board CLI', () => {
  it('creates a card and prints the compact line', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ status: 201, body: card }));
    const result = await runBoardCli(
      ['task', 'new', 'Ship the board', '--assignee', '@agent:codex', '--desc', 'six columns'],
      { baseUrl: 'http://zeus.test', token: 'tok', fetchImpl },
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toBe('created [todo] b-001 Ship the board @agent:codex\n');
    expect(calls[0]?.url).toBe('http://zeus.test/api/v1/board/tasks');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.auth).toBe('Bearer tok');
    expect(calls[0]?.body).toMatchObject({
      title: 'Ship the board',
      description: 'six columns',
      assignee: '@agent:codex',
    });
  });

  it('lists tasks as table or json', async () => {
    const { fetchImpl } = fakeFetch(() => ({ body: { tasks: [card] } }));
    const table = await runBoardCli(['task', 'list'], { fetchImpl, token: 't' });
    expect(table.stdout).toBe('[todo] b-001 Ship the board @agent:codex\n');

    const json = await runBoardCli(['task', 'list', '--json'], { fetchImpl, token: 't' });
    const parsed = JSON.parse(json.stdout) as Array<{ id: string }>;
    expect(parsed[0]?.id).toBe('b-001');
  });

  it('moves and claims a card', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: card }));
    const moved = await runBoardCli(['task', 'move', 'b-001', 'in_progress'], { fetchImpl, token: 't' });
    expect(moved.code).toBe(0);
    expect(calls[0]?.url).toBe('http://127.0.0.1:8787/api/v1/board/tasks/b-001/move');
    expect(calls[0]?.body).toEqual({ status: 'in_progress' });

    await runBoardCli(['task', 'claim', 'b-001'], { fetchImpl, token: 't' });
    expect(calls[1]?.body).toEqual({ status: 'in_progress' });
  });

  it('runs a card with repo/ref/instruction', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      status: 202,
      body: { ...card, execution: { orgTaskId: 'org-t-1', repo: '/tmp/repo', baseRef: 'dev', runtimeId: 'codex' } },
    }));
    const result = await runBoardCli(
      ['task', 'run', 'b-001', '--repo', '/tmp/repo', '--ref', 'dev', '--instruction', 'fast'],
      { fetchImpl, token: 't' },
    );
    expect(result.stdout).toBe('dispatched b-001 → org-t-1 (codex)\n');
    expect(calls[0]?.body).toEqual({ repo: '/tmp/repo', baseRef: 'dev', instruction: 'fast' });
  });

  it('prints the board url and participants', async () => {
    const { fetchImpl } = fakeFetch(() => ({
      body: { participants: [{ type: 'agent', id: 'codex', name: 'codex' }] },
    }));
    const ui = await runBoardCli(['ui'], { baseUrl: 'http://zeus.test/', fetchImpl });
    expect(ui.stdout).toBe('http://zeus.test/board\n');

    const participants = await runBoardCli(['participants'], { fetchImpl, token: 't' });
    expect(participants.stdout).toBe('@agent:codex\tcodex\n');
  });

  it('usage failures exit 2 and HTTP failures exit 1', async () => {
    const usage = await runBoardCli(['task', 'run', 'b-001'], { fetchImpl: fakeFetch(() => ({ body: {} })).fetchImpl });
    expect(usage.code).toBe(2);
    expect(usage.stderr).toContain('--repo');

    const { fetchImpl } = fakeFetch(() => ({ status: 404, body: { code: 'BOARD_NOT_FOUND', message: 'board task b-9 not found' } }));
    const missing = await runBoardCli(['task', 'show', 'b-9'], { fetchImpl, token: 't' });
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('not found');
  });

  it('sends the token from the environment', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { tasks: [] } }));
    await runBoardCli(['task', 'list'], { fetchImpl, env: { ZEUS_BOARD_TOKEN: 'env-token' } });
    expect(calls[0]?.auth).toBe('Bearer env-token');
  });

  it('never lets an empty token header through', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({ body: { tasks: [] } }));
    await runBoardCli(['task', 'list'], { fetchImpl, env: {} });
    expect(calls[0]?.auth).toBeNull();
  });

  it('comments on a card as an agent or a human', async () => {
    const { fetchImpl, calls } = fakeFetch(() => ({
      status: 201,
      body: { id: 'cmt_1', taskId: 'b-001', authorName: 'doubao' },
    }));
    const result = await runBoardCli(
      ['task', 'comment', 'b-001', '看完了', 'LGTM', '--from', '@agent:emp-doubao'],
      { baseUrl: 'http://zeus.test', token: 'tok', fetchImpl },
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('commented on b-001');
    expect(calls[0]?.url).toBe('http://zeus.test/api/v1/board/tasks/b-001/comments');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.body).toEqual({
      content: '看完了 LGTM',
      authorKind: 'agent',
      authorId: 'emp-doubao',
    });

    const human = await runBoardCli(['task', 'comment', 'b-001', '看下'], {
      baseUrl: 'http://zeus.test',
      token: 'tok',
      fetchImpl,
    });
    expect(human.code).toBe(0);
    expect((calls[1]?.body as { authorKind: string; authorId: string }).authorKind).toBe('human');

    const bad = await runBoardCli(['task', 'comment', 'b-001', 'x', '--from', 'nobody'], {
      fetchImpl,
    });
    expect(bad.code).toBe(2);
    const missingText = await runBoardCli(['task', 'comment', 'b-001'], { fetchImpl });
    expect(missingText.code).toBe(2);
  });

  it('has a usage screen', async () => {
    const help = await runBoardCli([], { fetchImpl: vi.fn() as unknown as typeof fetch });
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('zeus board');
  });
});
