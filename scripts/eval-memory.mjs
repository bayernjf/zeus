#!/usr/bin/env node
// @ts-check
/**
 * AM-05 memory-benefit eval runner (realistic fixture).
 *
 * Seeds a >=50-fact diverse dataDomain (scripts/am05-fixture.mjs), then runs a
 * fixed query set twice — with memory (seeded + consolidated) and without
 * memory (empty store) — recording task success, recall hits, target-fact hits,
 * and a token/latency ledger. The with/without delta is the memory-benefit
 * signal: with memory the target fact is recalled, without it nothing is.
 *
 * The facts are a realistic synthetic fixture, NOT operator ground truth, so
 * the numbers here are a structural benchmark over that fixture, not a
 * production memory-benefit claim. Stale-fact exclusion is a consolidation
 * property covered by the unit suite, not this benefit eval.
 *
 * Loopback-only: scripted agent, no network, no state written outside
 * outputs/am-01-05-baseline/. Requires `npm run build` first (it exercises the
 * shipped artifact in dist/).
 *
 * Usage:
 *   node scripts/eval-memory.mjs                # run + write baseline JSON
 * Exit codes: 0 all queries collected, 2 missing build.
 */

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootRuntime } from '../dist/state/boot.js';
import { CORPUS as SYNTHETIC_CORPUS, QUERIES as SYNTHETIC_QUERIES } from './am05-fixture.mjs';
import { CORPUS as REAL_CORPUS, QUERIES as REAL_QUERIES } from './am05-fixture-real.mjs';

const USE_REAL = process.env.AM05_FIXTURE === 'real';
const CORPUS = USE_REAL ? REAL_CORPUS : SYNTHETIC_CORPUS;
const QUERIES = USE_REAL ? REAL_QUERIES : SYNTHETIC_QUERIES;

const REPO = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = join(REPO, 'outputs', 'am-01-05-baseline');
const BASELINE_NAME = USE_REAL ? 'baseline-real.json' : 'baseline.json';

/** @param {{ subject: string; predicate: string; object: unknown; category?: string; }} m */
function memoryClaim(m) {
  return {
    eventId: `seed-${m.subject}-${m.predicate}`.replace(/[^A-Za-z0-9._-]/g, '-'),
    dataDomainId: 'personal',
    runId: 'eval-memory-seed',
    source: { agentId: 'eval-seed' },
    kind: 'claim',
    content: {
      subject: m.subject,
      predicate: m.predicate,
      object: m.object,
      ...(m.category !== undefined ? { category: m.category } : {}),
    },
    refs: [],
    confidence: 0.9,
    occurredAt: '2026-11-29T00:00:00.000Z',
  };
}

/**
 * Scripted loopback agent + outbound capture. Returns the agent-card for the
 * one seeded executor and settles every task `completed` (stance approve); the
 * outbound tasks/send params are captured so the runner can read the
 * contextAppendix (recall hits) and memoryIndex the branch actually received.
 */
function makeCapture() {
  /** @type {Array<{ contextAppendix?: unknown[]; memoryIndex?: string }>} */
  const sent = [];
  const fetchImpl = /** @type {typeof fetch} */ ((input, init) => {
    const url = String(input);
    if (url.includes('/api/a2a/agent-card')) {
      return Promise.resolve(new Response(JSON.stringify({
        name: 'eval-agent',
        url: 'http://127.0.0.1/eval-agent/api/a2a/tasks',
        version: '0.1.0',
        provider: { organization: 'bayjf', url: 'http://bayjf.test' },
        capabilities: { streaming: true, pushNotifications: false, stateTransitionHistory: true },
        defaultInputModes: ['application/json'],
        defaultOutputModes: ['application/json'],
        skills: [{ id: 'research', name: 'Research', description: '', tags: [] }],
        authentication: { schemes: ['bearer'] },
        preferredTransport: 'JSONRPC',
        'x-zeus-handshake': {
          version: '1', swornTo: 'zeus', domain: 'eval-domain',
          dataDomains: ['personal'], dataPolicy: 'read-task-scope',
          reportBack: true, escalationPolicy: 'auto',
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    const body = JSON.parse(String(init?.body));
    const data = body?.params?.message?.parts?.[0]?.data ?? {};
    sent.push({
      contextAppendix: Array.isArray(data.contextAppendix) ? data.contextAppendix : undefined,
      memoryIndex: typeof data.memoryIndex === 'string' ? data.memoryIndex : undefined,
    });
    const task = {
      kind: 'task',
      id: 'eval-agent-task',
      contextId: 'eval',
      status: { state: 'completed' },
      artifacts: [{ artifactId: 'a', name: 'verdict', parts: [{ kind: 'data', data: { stance: 'approve' } }] }],
    };
    const frames = [
      `data: ${JSON.stringify({ jsonrpc: '2.0', id: body?.id ?? 1, result: { kind: 'status-update', taskId: 'eval-agent-task', contextId: 'eval', status: { state: 'working' }, final: false }})}\n\n`,
      `data: ${JSON.stringify({ jsonrpc: '2.0', id: body?.id ?? 1, result: task })}\n\n`,
    ];
    return Promise.resolve(new Response(frames.join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
  });
  return { fetchImpl, sent };
}

/**
 * Boot one runtime, optionally seed the full corpus, then run every query
 * against that single shared store. Returns one row per query.
 * @param {boolean} withMemory
 */
async function runQueries(withMemory) {
  const { fetchImpl, sent } = makeCapture();
  /** @type {import('../dist/dispatch/dispatcher.js').AuditEntry[]} */
  const audits = [];
  const runtime = await bootRuntime({
    fetchImpl,
    executorSeeds: ['http://127.0.0.1/eval-agent/api/a2a/agent-card'],
    dispatchAudit: e => audits.push(e),
  });
  if (withMemory) {
    for (const fact of CORPUS) runtime.memoryStore?.append(memoryClaim(fact));
    await runtime.memoryStore?.consolidateDataDomain('personal');
  }

  const rows = [];
  for (let i = 0; i < QUERIES.length; i += 1) {
    const query = QUERIES[i];
    const started = Date.now();
    const outcome = await runtime.orchestrator.fanOut({
      skill: 'research',
      params: { message: query.query },
      dataDomain: 'personal',
      dataDomainId: 'personal',
      executors: ['eval-agent'],
    });
    const elapsed = Date.now() - started;
    const appendix = /** @type {Array<{ text: string }>} */ (sent[i]?.contextAppendix ?? []);
    const targetHit = query.targetSubject
      ? appendix.some(entry => entry.text.includes(query.targetSubject))
      : false;
    const tokens = appendix.reduce((sum, entry) => sum + entry.text.length, 0);
    rows.push({
      queryId: query.id,
      success: outcome.branches[0]?.ok === true,
      recallHits: appendix.length,
      targetHit,
      tokens,
      elapsed,
    });
  }
  return rows;
}

/** @param {string} reason @returns {never} */
function fail(reason) {
  console.error(`FAIL  ${reason}`);
  process.exit(2);
}

if (!existsSync(join(REPO, 'dist/state/boot.js'))) {
  fail('run `npm run build` first - the runner exercises the shipped artifact, not the sources');
}

const withRows = await runQueries(true);
const withoutRows = await runQueries(false);

for (const row of withRows) {
  const without = withoutRows.find(r => r.queryId === row.queryId);
  const delta = row.recallHits - (without?.recallHits ?? 0);
  console.log(`QUERY ${row.queryId.padEnd(24)} targetHit=${row.targetHit ? 'Y' : 'N'} with.hits=${row.recallHits} without.hits=${without?.recallHits ?? 0} delta=${delta >= 0 ? '+' : ''}${delta}`);
}

const summary = {
  ranAt: new Date().toISOString(),
  kind: USE_REAL ? 'real-fixture' : 'realistic-fixture',
  fixture: USE_REAL ? 'real' : 'synthetic',
  note: USE_REAL
    ? 'structural memory-benefit benchmark over a real dataDomain extracted from the operator repo (not fabricated). Negative-control recall may be non-zero because the offline hashing embedder admits low-cosine noise through its hybrid>0 gate — an embedder limitation, not a fixture error.'
    : 'structural memory-benefit benchmark over a >=50-fact realistic synthetic fixture; NOT production data or a real recall-quality number. Negative-control recall is non-zero because the offline hashing embedder admits low-cosine noise through its hybrid>0 gate — a known embedder limitation, not a fixture error.',
  corpusFactCount: CORPUS.length,
  queryCount: QUERIES.length,
  totals: {
    withRecallHits: withRows.reduce((s, r) => s + r.recallHits, 0),
    withoutRecallHits: withoutRows.reduce((s, r) => s + r.recallHits, 0),
    withTargetHits: withRows.filter(r => r.targetHit).length,
    withoutTargetHits: withoutRows.filter(r => r.targetHit).length,
    withSuccess: withRows.filter(r => r.success).length,
    withoutSuccess: withoutRows.filter(r => r.success).length,
    withTokens: withRows.reduce((s, r) => s + r.tokens, 0),
    withoutTokens: withoutRows.reduce((s, r) => s + r.tokens, 0),
  },
  with: withRows,
  without: withoutRows,
};
mkdirSync(OUT_DIR, { recursive: true });
const outPath = join(OUT_DIR, BASELINE_NAME);
writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`\nbaseline -> ${outPath} (fixture: ${summary.fixture})`);
console.log(`corpus facts: ${CORPUS.length}; queries: ${QUERIES.length}`);
console.log(`target hits: ${summary.totals.withTargetHits}/${summary.totals.withoutTargetHits} (with/without)`);
console.log(`recall hits: ${summary.totals.withRecallHits}/${summary.totals.withoutRecallHits} (with/without)`);
process.exit(0);
