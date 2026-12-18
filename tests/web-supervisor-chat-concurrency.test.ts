import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * T0-M10b b5 follow-up: a 409 CHAT_CONCURRENCY_LIMIT becomes a readable
 * bilingual toast instead of the raw JSON response text. The helper, the real
 * api() error shape and both i18n tables are exercised directly.
 */
const HTML = readFileSync('web/supervisor/index.html', 'utf8');
const SCRIPT = HTML.slice(HTML.indexOf('// I18N-RES-END'));

function slice(startMarker: string, endMarker: string): string {
  const begin = SCRIPT.indexOf(startMarker);
  const end = SCRIPT.indexOf(endMarker, begin);
  expect(begin, `start marker not found: ${startMarker}`).toBeGreaterThan(-1);
  expect(end, `end marker not found: ${endMarker}`).toBeGreaterThan(begin);
  return SCRIPT.slice(begin, end);
}

function loadHelper() {
  const calls: { key: string; params: Record<string, unknown> }[] = [];
  const sandbox = {
    t: (key: string, params: Record<string, unknown>) => {
      calls.push({ key, params });
      return `${key}:${String(params.running)}/${String(params.limit)}`;
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${slice('function chatConcurrencyLimitMessage(e) {', 'async function sendChat() {')}
     this.chatConcurrencyLimitMessage = chatConcurrencyLimitMessage;`,
    sandbox,
  );
  return {
    helper: (sandbox as unknown as {
      chatConcurrencyLimitMessage: (e: unknown) => string | null;
    }).chatConcurrencyLimitMessage,
    calls,
  };
}

describe('supervisor chat concurrency toast (M10b b5)', () => {
  it('formats global and per-employee 409 caps as readable messages', () => {
    const { helper, calls } = loadHelper();
    const body = { code: 'CHAT_CONCURRENCY_LIMIT', scope: 'global', limit: 1, running: 1 };
    expect(
      helper(Object.assign(new Error('raw'), { status: 409, code: 'CHAT_CONCURRENCY_LIMIT', body })),
    ).toBe('chat.concurrencyLimit:1/1');
    expect(
      helper(
        Object.assign(new Error('raw'), {
          status: 409,
          code: 'CHAT_CONCURRENCY_LIMIT',
          body: { ...body, scope: 'employee', limit: 2, running: 2 },
        }),
      ),
    ).toBe('chat.concurrencyLimitEmployee:2/2');
    expect(calls.map(c => c.params)).toEqual([
      { limit: 1, running: 1 },
      { limit: 2, running: 2 },
    ]);
  });

  it('ignores other errors, statuses and codes', () => {
    const { helper } = loadHelper();
    expect(helper(new Error('boom'))).toBeNull();
    expect(
      helper(Object.assign(new Error('raw'), { status: 409, code: 'CHAT_TURN_IN_PROGRESS' })),
    ).toBeNull();
    expect(
      helper(Object.assign(new Error('raw'), { status: 500, code: 'CHAT_CONCURRENCY_LIMIT' })),
    ).toBeNull();
  });

  it('reads scope/limit/running from the 409 body and survives missing numbers', () => {
    const { helper } = loadHelper();
    expect(
      helper(
        Object.assign(new Error('raw'), {
          status: 409,
          body: { code: 'CHAT_CONCURRENCY_LIMIT', scope: 'employee', limit: 3, running: 1 },
        }),
      ),
    ).toBe('chat.concurrencyLimitEmployee:1/3');
    expect(
      helper(
        Object.assign(new Error('raw'), {
          status: 409,
          code: 'CHAT_CONCURRENCY_LIMIT',
          body: {},
        }),
      ),
    ).toBe('chat.concurrencyLimit:?/?');
  });

  it('keeps the structured code and body on errors thrown by api()', async () => {
    const payload = {
      code: 'CHAT_CONCURRENCY_LIMIT',
      message: 'chat concurrency limit reached (global): 1/1',
      scope: 'global',
      limit: 1,
      running: 1,
    };
    const sandbox = {
      state: { conn: { base: 'http://127.0.0.1:8787', token: 'tok' } },
      fetch: async () => ({
        ok: false,
        status: 409,
        text: async () => JSON.stringify(payload),
      }),
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${slice('async function api(method, path, body) {', '// 文本面')}
       this.api = api;`,
      sandbox,
    );
    const api = (sandbox as unknown as {
      api: (method: string, path: string, body?: unknown) => Promise<unknown>;
    }).api;
    let caught: { status?: number; code?: string; body?: unknown; message?: string } | null = null;
    try {
      await api('POST', '/api/v1/chat/turns/t1/retry', {});
    } catch (e) {
      caught = e as typeof caught;
    }
    expect(caught).toBeTruthy();
    expect(caught!.status).toBe(409);
    expect(caught!.code).toBe('CHAT_CONCURRENCY_LIMIT');
    expect(caught!.body).toEqual(payload);
    expect(caught!.message).toContain('409');
  });

  it('carries both concurrency strings in both i18n tables', () => {
    const begin = HTML.indexOf('// I18N-RES-BEGIN');
    const end = HTML.indexOf('// I18N-RES-END');
    const match = HTML.slice(begin, end).match(/const RES = (\{[\s\S]*\});/);
    expect(match).toBeTruthy();
    const sandbox: { RES?: Record<string, Record<string, string>> } = {};
    vm.createContext(sandbox);
    vm.runInContext(`RES = ${match![1]!};`, sandbox);
    for (const table of ['zh-CN', 'en'] as const) {
      for (const key of ['chat.concurrencyLimit', 'chat.concurrencyLimitEmployee']) {
        const value = sandbox.RES![table]![key] ?? '';
        expect(value, `${table} ${key}`).toBeTruthy();
        expect(value).toContain('{running}');
        expect(value).toContain('{limit}');
      }
    }
    expect(sandbox.RES!['zh-CN']!['chat.concurrencyLimit']).not.toBe(
      sandbox.RES!.en!['chat.concurrencyLimit'],
    );
  });
});
