import vm from 'node:vm';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { JsonlEvalRunsStore } from '../src/evals/runs-store.js';
import type { EvalRunRecord } from '../src/evals/runs-store.js';

/**
 * 6.23 operator-surface guard: GET /api/v1/eval-runs used to sit in
 * READ_API_ONLY. The supervisor evals view now reads it: run rows with
 * suite/model/case counts, plus a detail panel with family stats and failed
 * checks. The view mounts no write call site.
 */
const HTML = readSupervisorHtml();

function loadRes(): Record<string, Record<string, string>> {
  const begin = HTML.indexOf('// I18N-RES-BEGIN');
  const end = HTML.indexOf('// I18N-RES-END');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const block = HTML.slice(begin, end);
  const match = block.match(/const RES = (\{[\s\S]*\});/);
  expect(match).toBeTruthy();
  const sandbox: { RES?: Record<string, Record<string, string>> } = {};
  vm.createContext(sandbox);
  vm.runInContext(`RES = ${match![1]!};`, sandbox);
  return sandbox.RES!;
}

const RES = loadRes();

const EVAL_KEYS = [
  'nav.evals',
  'eval.title',
  'eval.hint',
  'eval.colRanAt',
  'eval.colSuite',
  'eval.colModel',
  'eval.colJudge',
  'eval.colRevision',
  'eval.colCases',
  'eval.colPassed',
  'eval.colFailed',
  'eval.colBlocked',
  'eval.colWarned',
  'eval.colActions',
  'eval.open',
  'eval.empty',
  'eval.loadFailed',
  'eval.detailTitle',
  'eval.familyTitle',
  'eval.colFamily',
  'eval.colTotal',
  'eval.noFamilies',
  'eval.failuresTitle',
  'eval.noFailures',
  'eval.colCase',
  'eval.colCheck',
  'eval.colSeverity',
  'eval.colDetail',
];

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const dirs: string[] = [];

async function dir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'zeus-supervisor-evals-'));
  dirs.push(path);
  return path;
}

async function server(path: string, withStore: boolean): Promise<FastifyInstance> {
  const store = withStore ? new JsonlEvalRunsStore(path) : undefined;
  return createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    ...(store ? { evalRunsStore: store } : {}),
  });
}

afterEach(async () => {
  while (dirs.length > 0) {
    const path = dirs.pop();
    if (path) await rm(path, { recursive: true, force: true });
  }
});

describe('supervisor eval runs read-only view (6.23)', () => {
  it('renders the evals view shell and its navigation entry', () => {
    for (const id of ['view-evals', 'btnEvalsRefresh', 'evalCount', 'evalsBody', 'evalDetailPanel', 'evalDetailHint', 'evalDetailBody']) {
      expect(HTML.includes(`id="${id}"`), id).toBe(true);
    }
    expect(HTML.includes('data-view="evals" href="#/evals"'), 'nav entry').toBe(true);
    for (const key of ['nav.evals', 'eval.title', 'eval.hint', 'eval.detailTitle']) {
      expect(HTML.includes(`data-i18n="${key}"`), key).toBe(true);
    }
    expect(HTML.includes('<section id="view-evals" hidden>'), 'hidden section').toBe(true);
  });

  it('wires the read call site, keeps the view read-only and escapes rendered fields', () => {
    expect(HTML.includes('evals: 1'), 'VIEWS membership').toBe(true);
    expect(HTML.includes("['evals', 'nav.evals']"), 'command palette entry').toBe(true);
    expect(HTML.includes("api('GET', '/api/v1/eval-runs')"), 'list call');
    expect(HTML.includes("$('evalsBody').addEventListener('click'"), 'delegated row open');
    expect(HTML.includes('data-eval-open="${esc(runId)}"'), 'row button attr');
    expect(HTML.includes("$('btnEvalsRefresh').addEventListener('click', loadEvals)"), 'refresh binding');
    expect(HTML.includes("else if (view === 'evals') await loadEvals();"), 'view refresh branch');
    for (const fragment of ['esc(r.suite)', 'esc(r.model)', 'esc(k.name)', 'esc(k.detail || \'—\')', 'esc(f.caseId)']) {
      expect(HTML.includes(fragment), fragment).toBe(true);
    }
    const evalBlock = HTML.slice(HTML.indexOf('6.23 评测运行只读视图'), HTML.indexOf('// ===== 写操作 ====='));
    expect(evalBlock.length, 'evals block found').toBeGreaterThan(500);
    expect(evalBlock).not.toMatch(/api(?:Text)?\(\s*'(?:POST|PUT|PATCH|DELETE)'/);
    expect(evalBlock).not.toContain('/api/v1/eval-runs?');
  });

  it('has every eval key in both zh-CN and en tables with matching placeholders', () => {
    const zh = RES['zh-CN']!;
    const en = RES.en!;
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const key of EVAL_KEYS) {
      expect(Object.hasOwn(zh, key), `zh ${key}`).toBe(true);
      expect(Object.hasOwn(en, key), `en ${key}`).toBe(true);
      expect(zh[key]!.length, `zh ${key} empty`).toBeGreaterThan(0);
      expect(en[key]!.length, `en ${key} empty`).toBeGreaterThan(0);
      const placeholders = (v: string) => [...v.matchAll(/\{([a-zA-Z]+)\}/g)].map(m => m[1]).sort();
      expect(placeholders(en[key]!), `en ${key} placeholders`).toEqual(placeholders(zh[key]!));
    }
  });

  it('serves the eval run list shape the view reads from a real HTTP server', async () => {
    const path = await dir();
    const store = new JsonlEvalRunsStore(join(path, 'runs.jsonl'));
    const record: EvalRunRecord = {
      runId: 'run-ui',
      suite: 'core',
      model: 'rules-only',
      judgeModel: 'judge-x',
      revision: 'abc1234',
      ranAt: '2026-12-26T00:00:00.000Z',
      cases: [{
        caseId: 'decision/unanimous-approve',
        checks: [
          { name: 'all checks pass', family: 'decision', passed: true, severity: 'block' },
          { name: 'budget stays bounded', family: 'budget', passed: false, severity: 'warn', detail: 'over by 2 micros' },
        ],
      }],
      report: {
        caseCount: 1, passed: 1, failed: 1, blocked: 0, warned: 1,
        byFamily: { decision: { total: 1, passed: 1, blocked: 0 }, budget: { total: 1, passed: 0, blocked: 0 } },
      },
    };
    await store.append(record);
    const app = await server(join(path, 'runs.jsonl'), true);
    try {
      const res = await app.inject({ method: 'GET', url: '/api/v1/eval-runs', headers: AUTH });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ runs: EvalRunRecord[]; count: number }>();
      expect(body.count).toBe(1);
      expect(body.runs[0]).toMatchObject({ runId: 'run-ui', suite: 'core', model: 'rules-only', judgeModel: 'judge-x', revision: 'abc1234' });
      expect(body.runs[0]!.report).toMatchObject({ caseCount: 1, passed: 1, failed: 1, warned: 1 });
      expect(body.runs[0]!.cases[0]!.checks[1]).toMatchObject({ name: 'budget stays bounded', family: 'budget', passed: false, detail: 'over by 2 micros' });
      const anon = await app.inject({ method: 'GET', url: '/api/v1/eval-runs' });
      expect(anon.statusCode).toBe(401);
    } finally {
      await app.close();
    }
    const bare = await server(join(path, 'unused.jsonl'), false);
    try {
      const missing = await bare.inject({ method: 'GET', url: '/api/v1/eval-runs', headers: AUTH });
      expect(missing.statusCode).toBe(404);
    } finally {
      await bare.close();
    }
  });
});
