#!/usr/bin/env node
/**
 * Scheduled prompt cron end-to-end suite (E2E gap after 6.10).
 *
 * The scheduled chain (cron due → runner tick → runtime exec → run row →
 * export) was covered by unit tests and a waiting-room HTTP test, but no test
 * drove it through the real `dist/http/serve.js` with a real wall clock and a
 * real SQLite file. This script does: an isolated serve on a free port with a
 * temp DB and one fake `doubao` executable on PATH (it replaces the model call
 * only; the adapter argv, the runner tick, the executor, the store and the
 * export route are all real). Nothing touches the resident 8787 service.
 *
 * Steps:
 *   1. create a `* * * * *` cron prompt → cronExpression + a future nextRunAt
 *   2. wait for the runner tick (≤ 30 s) → one `schedule` run settles `done`
 *      with the fake runtime's marker output
 *   3. export the settled run as markdown (`text/markdown`, header + answer)
 *   4. disable the prompt and restart the server → the run row is still there
 *   5. delete the prompt → 204; its runs answer 404 afterwards
 *
 * Run: `npm run e2e:scheduled` (after `npm run build`). Takes roughly 15–45 s
 * (one 30 s runner tick). Evidence stays in a temp dir; pass `--keep` to keep
 * it and print the serve log path.
 */
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));
const ZEUS_ROOT = resolve(SCRIPT_DIR, '..');
const SERVE_ENTRY = join(ZEUS_ROOT, 'dist', 'http', 'serve.js');
const KEEP = process.argv.includes('--keep');

const TOKEN = 'zeus-e2e-scheduled-token';
const ORG = 'org:e2e-scheduled';
const MARKER = 'E2E-SCHEDULED-ANSWER: 定时任务答案';
const PROMPT_NAME = 'E2E 定时任务';

const log = (...args) => console.log('[e2e:scheduled]', ...args);
const sleep = ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    log(`PASS ${name}`);
  } else {
    failures += 1;
    log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolvePort(port));
    });
  });
}

// ── fixture: a fake `doubao` on PATH (replaces the model call only) ─────────

function makeFakeDoubao(root) {
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  const cli = join(binDir, 'doubao');
  writeFileSync(
    cli,
    [
      '#!/bin/sh',
      '# fake doubao CLI: ignore argv, answer with the deterministic marker',
      `printf '%s\\n' ${JSON.stringify(MARKER)}`,
      '',
    ].join('\n'),
  );
  chmodSync(cli, 0o755);
  return { binDir, cli };
}

// ── server lifecycle ─────────────────────────────────────────────────────────

async function waitHealth(baseUrl, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`server did not become healthy within ${timeoutMs}ms`);
}

function startServer({ env, logFile }) {
  const child = spawn(process.execPath, [SERVE_ENTRY], {
    cwd: ZEUS_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let buffer = '';
  const capture = chunk => {
    buffer += String(chunk);
    if (buffer.length > 200_000) buffer = buffer.slice(-100_000);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.on('exit', code => {
    writeFileSync(logFile, `${buffer}\n[exit ${code}]\n`);
  });
  return { child, getLog: () => buffer };
}

async function stopServer(server) {
  if (server.child.exitCode !== null) return;
  server.child.kill('SIGTERM');
  const deadline = Date.now() + 10_000;
  while (server.child.exitCode === null && Date.now() < deadline) await sleep(100);
  if (server.child.exitCode === null) server.child.kill('SIGKILL');
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────

function makeApi(baseUrl) {
  return async function api(path, { method = 'GET', body, expect } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    if (expect !== undefined && res.status !== expect) {
      throw new Error(`${method} ${path} → ${res.status} (expected ${expect}): ${text.slice(0, 400)}`);
    }
    return { status: res.status, body: parsed, text };
  };
}

async function waitForSettledRun(api, promptId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastRuns = [];
  while (Date.now() < deadline) {
    const res = await api(`/api/v1/scheduled-prompts/${promptId}/runs`, { expect: 200 });
    lastRuns = res.body?.runs ?? [];
    const hit = lastRuns.find(run => run.status === 'done' || run.status === 'failed');
    if (hit) return { run: hit, runs: lastRuns };
    await sleep(1000);
  }
  return { run: undefined, runs: lastRuns };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  if (!existsSync(SERVE_ENTRY)) {
    throw new Error(`missing ${SERVE_ENTRY}; run \`npm run build\` first`);
  }

  const root = mkdtempSync(join(tmpdir(), 'zeus-e2e-scheduled-'));
  const { binDir } = makeFakeDoubao(root);
  const dbFile = join(root, 'zeus.sqlite');
  const logFile = join(root, 'serve.log');
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  log(`fixture root ${root}`);

  const baseEnv = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
    ZEUS_HOST: '127.0.0.1',
    ZEUS_PORT: String(port),
    ZEUS_INTERNAL_TOKEN: TOKEN,
    ZEUS_DB_FILE: dbFile,
    ZEUS_SCHEDULED_ORG: ORG,
    ZEUS_SCHEDULED_RUNTIME: 'doubao',
    ZEUS_SCHEDULED_FALLBACK_RUNTIME: '',
    ZEUS_PROMPT_RUNS_DIR: join(root, 'prompt-runs'),
    // The org scheduler must not inject goal tasks during the run.
    ZEUS_ORG_SCHEDULER_INTERVAL_MS: '3600000',
  };
  for (const key of [
    'NODE_ENV',
    'ZEUS_AUDIT_GATE_CLI',
    'ZEUS_AUDIT_GATE_CONFIG',
    'ZEUS_APOLLO_ARM',
    'ZEUS_DECISION_WEBHOOK_URL',
    'ZEUS_SCHEDULED_WEBHOOK_TOKEN',
    'ZEUS_PROMPT_RUN_KEEP',
    'ZEUS_CHAT_DEFAULT_RUNTIME',
  ]) {
    delete baseEnv[key];
  }

  let server = startServer({ env: baseEnv, logFile });
  let promptId;
  try {
    await waitHealth(baseUrl);
    const api = makeApi(baseUrl);

    // 1 ── create a cron prompt that is due in the current/next minute
    const created = (await api('/api/v1/scheduled-prompts', {
      method: 'POST',
      body: {
        organizationId: ORG,
        name: PROMPT_NAME,
        prompt: '给 E2E 一个确定答案',
        runtime: 'doubao',
        hourLocal: 0,
        minuteLocal: 0,
        cronExpression: '* * * * *',
        timezone: 'UTC',
      },
      expect: 201,
    })).body;
    promptId = created.id;
    check('prompt created with cron expression', created.cronExpression === '* * * * *', JSON.stringify(created));
    check('organization defaults to ZEUS_SCHEDULED_ORG', created.organizationId === ORG, String(created.organizationId));
    check(
      'nextRunAt is a future ISO instant',
      typeof created.nextRunAt === 'string' && Date.parse(created.nextRunAt) > Date.now() - 60_000,
      String(created.nextRunAt),
    );

    // 2 ── the real runner tick fires it (≤ 30 s; no manual run involved)
    log('waiting for the runner tick (up to ~90 s)…');
    const { run, runs } = await waitForSettledRun(api, promptId, 90_000);
    check('a scheduled run settled', Boolean(run), `runs=${JSON.stringify(runs).slice(0, 300)}`);
    if (!run) throw new Error('no settled run within 90 s — see serve log');
    check('run settled done', run.status === 'done', `${run.status} ${run.error ?? ''}`);
    check('run trigger is schedule (not manual)', run.trigger === 'schedule', String(run.trigger));
    check('run runtime is doubao', run.runtime === 'doubao', String(run.runtime));
    check('run output carries the fake runtime marker', String(run.output ?? '').includes(MARKER), String(run.output));
    check('run window key is the local minute', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(run.windowKey ?? '')), String(run.windowKey));
    check('run carries firedAt + durationMs', typeof run.firedAt === 'string' && typeof run.durationMs === 'number', JSON.stringify({ firedAt: run.firedAt, durationMs: run.durationMs }));

    // Disable before exporting so the next minute cannot squeeze in a second run.
    const disabled = await api(`/api/v1/scheduled-prompts/${promptId}`, { method: 'PATCH', body: { enabled: false }, expect: 200 });
    check('prompt can be disabled after the fire', disabled.body?.enabled === false, JSON.stringify(disabled.body));

    // 3 ── export the settled run as markdown
    const exported = await fetch(`${baseUrl}/api/v1/scheduled-prompts/${promptId}/runs/${run.id}/export`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const markdown = await exported.text();
    check('export answers 200', exported.status === 200, String(exported.status));
    check('export content-type is markdown', (exported.headers.get('content-type') ?? '').startsWith('text/markdown'), exported.headers.get('content-type') ?? '');
    check('export is an attachment', (exported.headers.get('content-disposition') ?? '').includes('attachment'), exported.headers.get('content-disposition') ?? '');
    check('export header names the prompt', markdown.startsWith(`# ${PROMPT_NAME}`), markdown.slice(0, 60));
    check('export marks the schedule trigger', markdown.includes('- 触发：定时'), markdown.slice(0, 200));
    check('export carries the runtime answer', markdown.includes(MARKER), markdown.slice(-200));

    // 4 ── restart and read the row back: SQLite durability
    await stopServer(server);
    server = startServer({ env: baseEnv, logFile });
    await waitHealth(baseUrl);
    const api2 = makeApi(baseUrl);
    const afterRestart = await api2(`/api/v1/scheduled-prompts/${promptId}/runs`, { expect: 200 });
    const persisted = (afterRestart.body?.runs ?? []).find(row => row.id === run.id);
    check('run row survives a server restart', Boolean(persisted) && persisted.output === run.output, JSON.stringify(persisted).slice(0, 200));
    check('no extra run fired while disabled after restart', (afterRestart.body?.runs ?? []).filter(row => row.id !== run.id).length === 0, JSON.stringify(afterRestart.body?.runs ?? []));

    // 5 ── delete cascades; the prompt and its runs answer 404 afterwards
    const removed = await api2(`/api/v1/scheduled-prompts/${promptId}`, { method: 'DELETE', expect: 204 });
    check('delete answers 204', removed.status === 204);
    promptId = undefined;
    const gone = await api2(`/api/v1/scheduled-prompts/${created.id}/runs`);
    check('deleted prompt runs answer 404', gone.status === 404 && gone.body?.code === 'SCHEDULED_PROMPT_NOT_FOUND', `${gone.status} ${JSON.stringify(gone.body)}`);
  } catch (error) {
    failures += 1;
    log(`FAIL unexpected — ${error instanceof Error ? error.message : String(error)}`);
    log(`serve log tail:\n${(server.getLog() ?? '').slice(-1500)}`);
  } finally {
    await stopServer(server);
    if (KEEP) {
      log(`kept fixture root ${root}; serve log ${logFile}`);
    } else {
      rmSync(root, { recursive: true, force: true });
    }
  }

  if (failures > 0) {
    log(`FAILED (${failures} failing check${failures === 1 ? '' : 's'})`);
    process.exitCode = 1;
  } else {
    log('ALL PASS');
  }
}

main().catch(error => {
  console.error('[e2e:scheduled] fatal', error);
  process.exitCode = 1;
});