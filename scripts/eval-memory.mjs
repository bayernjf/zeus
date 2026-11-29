#!/usr/bin/env node
// @ts-check
/**
 * AM-05 memory-benefit eval runner (synthetic skeleton).
 *
 * Runs a fixed 10-task set twice per task — with memory (seeded + consolidated
 * fact store) and without memory (empty store) — and records the four metrics
 * the AM-05 spec asks for: task success, recall hits, stale-fact hits, and a
 * token/latency ledger. The with/without delta is the only signal this skeleton
 * produces; it is a structural baseline over synthetic facts, NOT a real
 * memory-benefit number (real benefit needs a >=50-fact diverse dataDomain).
 *
 * Loopback-only: scripted agent, no network, no state written outside
 * outputs/am-01-05-baseline/. Requires `npm run build` first (it exercises the
 * shipped artifact in dist/).
 *
 * Usage:
 *   node scripts/eval-memory.mjs                # run + write baseline JSON
 * Exit codes: 0 all tasks collected, 2 missing build.
 */

import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootRuntime } from '../dist/state/boot.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = join(REPO, 'outputs', 'am-01-05-baseline');

/**
 * @typedef {{
 *   id: string;
 *   type: 'cross-session-fact' | 'preference' | 'single-doc-negative';
 *   query: string;
 *   seeds: Array<{ subject: string; predicate: string; object: string }>;
 *   stale: Array<{ subject: string; predicate: string; object: string }>;
 *   expectRecall: boolean;
 * }} MemoryTask
 */

/** @type {MemoryTask[]} Synthetic task set: 5 cross-session + 3 preference + 2 negative. */
const TASKS = [
  { id: 'cross-session/01', type: 'cross-session-fact', query: 'what is the deployment health of project:bayjf-tier0', seeds: [{ subject: 'project:bayjf-tier0', predicate: 'deployment-health', object: 'healthy' }], stale: [{ subject: 'project:bayjf-tier0', predicate: 'last-known-status', object: 'degraded' }], expectRecall: true },
  { id: 'cross-session/02', type: 'cross-session-fact', query: 'what is the build status of project:loom-l04', seeds: [{ subject: 'project:loom-l04', predicate: 'build-status', object: 'passing' }], stale: [{ subject: 'project:loom-l04', predicate: 'last-known-status', object: 'failing' }], expectRecall: true },
  { id: 'cross-session/03', type: 'cross-session-fact', query: 'how many tests does project:zeus-core run', seeds: [{ subject: 'project:zeus-core', predicate: 'test-count', object: '2738' }], stale: [{ subject: 'project:zeus-core', predicate: 'last-known-status', object: 'stale-count' }], expectRecall: true },
  { id: 'cross-session/04', type: 'cross-session-fact', query: 'which branch is project:atlas-a02 tracking', seeds: [{ subject: 'project:atlas-a02', predicate: 'branch', object: 'dev' }], stale: [{ subject: 'project:atlas-a02', predicate: 'last-known-status', object: 'old-branch' }], expectRecall: true },
  { id: 'cross-session/05', type: 'cross-session-fact', query: 'what was the last commit on project:pr-helper-git', seeds: [{ subject: 'project:pr-helper-git', predicate: 'last-commit', object: 'local-only' }], stale: [{ subject: 'project:pr-helper-git', predicate: 'last-known-status', object: 'uncommitted' }], expectRecall: true },
  { id: 'preference/01', type: 'preference', query: 'which language does the operator prefer', seeds: [{ subject: 'user', predicate: 'prefers', object: 'typescript' }], stale: [], expectRecall: true },
  { id: 'preference/02', type: 'preference', query: 'does the operator edit with vim', seeds: [{ subject: 'user', predicate: 'edits', object: 'vim' }], stale: [], expectRecall: true },
  { id: 'preference/03', type: 'preference', query: 'does the operator work on agent-dev', seeds: [{ subject: 'user', predicate: 'works-on', object: 'agent-dev' }], stale: [], expectRecall: true },
  { id: 'single-doc/01', type: 'single-doc-negative', query: 'summarize the document about invoicing', seeds: [{ subject: 'project:zeus-core', predicate: 'test-count', object: '2738' }], stale: [], expectRecall: false },
  { id: 'single-doc/02', type: 'single-doc-negative', query: 'summarize the document about onboarding', seeds: [{ subject: 'project:loom-l04', predicate: 'build-status', object: 'passing' }], stale: [], expectRecall: false },
];

/** @param {{ subject: string; predicate: string; object: string; }} m */
function memoryClaim(m) {
  return {
    eventId: `seed-${m.subject}-${m.predicate}`.replace(/[^A-Za-z0-9._-]/g, '-'),
    dataDomainId: 'personal',
    runId: 'eval-memory-seed',
    source: { agentId: 'eval-seed' },
    kind: 'claim',
    content: { subject: m.subject, predicate: m.predicate, object: m.object },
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
 * @param {MemoryTask} task
 * @param {boolean} withMemory
 */
async function runOne(task, withMemory) {
  const { fetchImpl, sent } = makeCapture();
  /** @type {import('../dist/dispatch/dispatcher.js').AuditEntry[]} */
  const audits = [];
  const runtime = await bootRuntime({
    fetchImpl,
    executorSeeds: ['http://127.0.0.1/eval-agent/api/a2a/agent-card'],
    dispatchAudit: e => audits.push(e),
  });
  if (withMemory) {
    for (const m of task.seeds) runtime.memoryStore?.append(memoryClaim(m));
    for (const s of task.stale) runtime.memoryStore?.append(memoryClaim(s));
    await runtime.memoryStore?.consolidateDataDomain('personal');
  }
  const started = Date.now();
  const outcome = await runtime.orchestrator.fanOut({
    skill: 'research',
    params: { message: task.query },
    dataDomain: 'personal',
    dataDomainId: 'personal',
    executors: ['eval-agent'],
  });
  const elapsed = Date.now() - started;
  const appendix = /** @type {Array<{ text: string }>} */ (sent[0]?.contextAppendix ?? []);
  const memoryIndex = sent[0]?.memoryIndex ?? '';
  const success = outcome.branches[0]?.ok === true;
  const staleHits = appendix.filter(entry => task.stale.some(s => entry.text.includes(s.object))).length;
  const recallHits = appendix.length;
  const tokens = appendix.reduce((sum, entry) => sum + entry.text.length, 0) + memoryIndex.length;
  return { success, recallHits, staleHits, tokens, elapsed };
}

/** @param {string} reason @returns {never} */
function fail(reason) {
  console.error(`FAIL  ${reason}`);
  process.exit(2);
}

if (!existsSync(join(REPO, 'dist/state/boot.js'))) {
  fail('run `npm run build` first - the runner exercises the shipped artifact, not the sources');
}

/** @type {Array<{ taskId: string; type: string; with: object; without: object }>} */
const rows = [];
for (const task of TASKS) {
  const withRun = await runOne(task, true);
  const withoutRun = await runOne(task, false);
  rows.push({ taskId: task.id, type: task.type, with: withRun, without: withoutRun });
  const delta = withRun.recallHits - withoutRun.recallHits;
  console.log(`TASK  ${task.id.padEnd(22)} type=${task.type.padEnd(18)} with.hits=${withRun.recallHits} without.hits=${withoutRun.recallHits} delta=${delta >= 0 ? '+' : ''}${delta}`);
}

const summary = {
  ranAt: new Date().toISOString(),
  kind: 'synthetic-skeleton',
  note: 'structural baseline over synthetic facts; NOT a real memory-benefit number (needs a >=50-fact diverse dataDomain)',
  taskCount: rows.length,
  totals: {
    withRecallHits: rows.reduce((s, r) => s + r.with.recallHits, 0),
    withoutRecallHits: rows.reduce((s, r) => s + r.without.recallHits, 0),
    withSuccess: rows.filter(r => r.with.success).length,
    withoutSuccess: rows.filter(r => r.without.success).length,
    withTokens: rows.reduce((s, r) => s + r.with.tokens, 0),
    withoutTokens: rows.reduce((s, r) => s + r.without.tokens, 0),
    withStaleHits: rows.reduce((s, r) => s + r.with.staleHits, 0),
  },
  rows,
};
mkdirSync(OUT_DIR, { recursive: true });
const outPath = join(OUT_DIR, 'baseline.json');
writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`\nbaseline -> ${outPath}`);
console.log(`with/without recall hits: ${summary.totals.withRecallHits}/${summary.totals.withoutRecallHits}`);
console.log(`with/without success: ${summary.totals.withSuccess}/${summary.totals.withoutSuccess}`);
console.log(`stale hits (with): ${summary.totals.withStaleHits}`);
process.exit(0);
