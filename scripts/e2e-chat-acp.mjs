#!/usr/bin/env node
/**
 * Chat ACP timeout end-to-end suite (deferred #49).
 *
 * The chat path spawns an ACP runtime as a child process. ACP's handshake and
 * session-management RPCs are bounded by the 30s management default, while
 * `session/prompt` is deliberately left to the turn's wall-clock bound so a
 * slow model answer is not cut off at 30 seconds. Unit tests cover the client
 * with fake timers; this script proves the same behavior through the real
 * `dist/http/serve.js`, real SQLite and the real `/api/v1/chat/*` routes.
 *
 * One fake `codebuddy` executable on PATH (a wrapper around
 * `scripts/fixtures/fake-acp-cli.mjs`) plays the ACP agent. Each turn sets the
 * fixture scenario before posting a chat message:
 *   1. streaming          the normal path still works end to end.
 *   2. hang-initialize    the turn fails after the 30s management timeout
 *                         (not the 60s chat turn timeout), classified timeout.
 *   3. slow-prompt        session/prompt answers after 31s and succeeds,
 *                         proving it is exempt from the 30s management default.
 *   4. hang-prompt + 3s   after a server restart with
 *      ZEUS_CHAT_TURN_TIMEOUT_MS=3000, a wedged prompt is killed by the 3s
 *      wall-clock bound instead of waiting for the 30s management default.
 *
 * Run: `npm run e2e:chat-acp` (after `npm run build`; node 24 recommended).
 * It takes a little over one minute because the real 30s/31s bounds run
 * without shortened timers. Evidence stays in a temp dir; pass `--keep` to
 * keep it and print the serve log path.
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
const FAKE_ACP_CLI = join(SCRIPT_DIR, 'fixtures', 'fake-acp-cli.mjs');
const KEEP = process.argv.includes('--keep');

const TOKEN = 'zeus-e2e-chat-acp-token';
const RUNTIME_ID = 'codebuddy';
const ORG_CODE = 'ecp';
const SLOW_PROMPT_MARKER = 'slow ACP answer after 31s';
const STREAM_MARKER = 'fake ACP streaming answer';

const log = (...args) => console.log('[e2e:chat-acp]', ...args);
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

// ── fixture: fake ACP CLI wrapper + scenario file ───────────────────────────

function makeFakeAcpCli(root) {
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  const scenarioFile = join(root, 'acp-scenario.txt');
  writeFileSync(scenarioFile, 'streaming\n');
  const wrapper = join(binDir, RUNTIME_ID);
  writeFileSync(
    wrapper,
    [
      '#!/bin/sh',
      '# deterministically play the ACP agent side for the scenario in acp-scenario.txt',
      `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_ACP_CLI)} "$(cat ${JSON.stringify(scenarioFile)})"`,
      '',
    ].join('\n'),
  );
  chmodSync(wrapper, 0o755);
  return { binDir, scenarioFile };
}

function setScenario(scenarioFile, scenario) {
  writeFileSync(scenarioFile, `${scenario}\n`);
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
    return { status: res.status, body: parsed };
  };
}

async function createConversation(api, employeeId) {
  const res = await api('/api/v1/chat/conversations', {
    method: 'POST',
    body: { employeeId, runtimeId: RUNTIME_ID },
    expect: 201,
  });
  return res.body?.conversation;
}

async function sendChatMessage(api, conversationId, content) {
  const res = await api(`/api/v1/chat/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: { content },
    expect: 202,
  });
  return res.body?.turn;
}

async function waitForConversationMessage(api, conversationId, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let messages = [];
  while (Date.now() < deadline) {
    const res = await api(`/api/v1/chat/conversations/${conversationId}/messages`, { expect: 200 });
    messages = res.body?.messages ?? [];
    const hit = messages.find(predicate);
    if (hit) return { hit, messages };
    await sleep(250);
  }
  return { hit: undefined, messages };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  if (!existsSync(SERVE_ENTRY)) {
    throw new Error(`missing ${SERVE_ENTRY}; run \`npm run build\` first`);
  }
  if (!existsSync(FAKE_ACP_CLI)) {
    throw new Error(`missing fake ACP fixture ${FAKE_ACP_CLI}`);
  }

  const root = mkdtempSync(join(tmpdir(), 'zeus-e2e-chat-acp-'));
  const { binDir, scenarioFile } = makeFakeAcpCli(root);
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
    ZEUS_CHAT_RUNS_DIR: join(root, 'chat-runs'),
    ZEUS_CHAT_WORKSPACES_DIR: join(root, 'chat-workspaces'),
    ZEUS_CHAT_ALLOWED_RUNTIMES: RUNTIME_ID,
    ZEUS_CHAT_DEFAULT_RUNTIME: RUNTIME_ID,
    ZEUS_CHAT_FALLBACK_RUNTIME: '',
    ZEUS_CHAT_TURN_TIMEOUT_MS: '60000',
    // The scheduler must not inject goal tasks during the run.
    ZEUS_ORG_SCHEDULER_INTERVAL_MS: '3600000',
  };
  delete baseEnv.NODE_ENV; // production would refuse to boot without a real RSK
  delete baseEnv.ZEUS_AUDIT_GATE_CLI;
  delete baseEnv.ZEUS_AUDIT_GATE_CONFIG;
  delete baseEnv.ZEUS_APOLLO_ARM;

  let server = startServer({ env: baseEnv, logFile });
  try {
    await waitHealth(baseUrl);
    const api = makeApi(baseUrl);

    // 1 ── org + employee
    const org = (await api('/api/v1/org/organizations', {
      method: 'POST',
      body: { name: 'Chat ACP 超时验证组织', code: ORG_CODE },
      expect: 201,
    })).body;
    check('org created with code', org.code === ORG_CODE, JSON.stringify(org));

    const team = (await api('/api/v1/org/teams', {
      method: 'POST',
      body: { organizationId: org.id, name: '聊天验证组' },
      expect: 201,
    })).body;
    check('team created', Boolean(team.id));

    const owner = (await api('/api/v1/org/employees', {
      method: 'POST',
      body: {
        organizationId: org.id,
        teamId: team.id,
        name: '验证负责人',
        type: 'human',
        authority: { org: 'owner' },
      },
      expect: 201,
    })).body;
    check('human owner created', owner.authority?.org === 'owner', JSON.stringify(owner.authority));

    const employee = (await api('/api/v1/org/employees', {
      method: 'POST',
      body: {
        organizationId: org.id,
        teamId: team.id,
        name: '聊天验证员工',
        type: 'agent',
        profile: {
          role: 'executor',
          runtimeId: RUNTIME_ID,
          systemPrompt: 'E2E-CHAT-SYSTEM-PROMPT',
          skills: [],
        },
      },
      expect: 201,
    })).body;
    check('agent employee created for codebuddy', employee.profile?.runtimeId === RUNTIME_ID, JSON.stringify(employee.profile));

    // 2 ── normal streaming turn still works
    setScenario(scenarioFile, 'streaming');
    const streamConversation = await createConversation(api, employee.id);
    check('chat conversation created', Boolean(streamConversation?.id), JSON.stringify(streamConversation));
    const streamStarted = Date.now();
    await sendChatMessage(api, streamConversation.id, '请回答一个短问题');
    const streamWait = await waitForConversationMessage(
      api,
      streamConversation.id,
      message => message.role === 'agent' && message.status === 'complete' && String(message.content ?? '').includes(STREAM_MARKER),
      15_000,
    );
    check(
      'streaming ACP turn completes with the fake answer',
      Boolean(streamWait.hit),
      JSON.stringify(streamWait.messages.map(m => ({ role: m.role, status: m.status, content: m.content })).slice(-4)),
    );
    check('streaming answer carries the runtime id', streamWait.hit?.runtime === RUNTIME_ID, String(streamWait.hit?.runtime));
    check('streaming turn finishes quickly', Date.now() - streamStarted < 15_000, `${Date.now() - streamStarted}ms`);

    // 3 ── a hanging initialize is cut by the 30s management default
    setScenario(scenarioFile, 'hang-initialize');
    const hungInitConversation = await createConversation(api, employee.id);
    const hungInitStarted = Date.now();
    await sendChatMessage(api, hungInitConversation.id, '初始化挂起验证');
    const hungInitWait = await waitForConversationMessage(
      api,
      hungInitConversation.id,
      message => message.role === 'system'
        && String(message.content ?? '').includes("ACP request 'initialize' timed out after 30s"),
      45_000,
    );
    const hungInitElapsed = Date.now() - hungInitStarted;
    check(
      'hanging initialize fails with the 30s management timeout',
      Boolean(hungInitWait.hit),
      JSON.stringify(hungInitWait.messages.map(m => ({ role: m.role, content: m.content })).slice(-4)),
    );
    check('initialize timeout is classified as timeout', hungInitWait.hit?.failureKind === 'timeout', String(hungInitWait.hit?.failureKind));
    check(
      'initialize timeout fires near 30s, not the 60s turn bound',
      hungInitElapsed >= 29_000 && hungInitElapsed <= 45_000,
      `${hungInitElapsed}ms`,
    );
    check(
      'hanging initialize produced no agent answer',
      !hungInitWait.messages.some(message => message.role === 'agent' && message.status === 'complete'),
    );

    // 4 ── session/prompt is exempt from the 30s management default
    setScenario(scenarioFile, 'slow-prompt');
    const slowConversation = await createConversation(api, employee.id);
    const slowStarted = Date.now();
    await sendChatMessage(api, slowConversation.id, '慢推理验证');
    const slowWait = await waitForConversationMessage(
      api,
      slowConversation.id,
      message => (message.role === 'agent' && message.status === 'complete')
        || (message.role === 'system' && Boolean(message.failureKind)),
      50_000,
    );
    const slowElapsed = Date.now() - slowStarted;
    const slowAgent = slowWait.messages.find(
      message => message.role === 'agent' && message.status === 'complete' && String(message.content ?? '').includes(SLOW_PROMPT_MARKER),
    );
    check(
      'slow session/prompt succeeds past the 30s management default',
      Boolean(slowAgent),
      JSON.stringify(slowWait.messages.map(m => ({ role: m.role, status: m.status, failureKind: m.failureKind, content: m.content })).slice(-4)),
    );
    check('slow prompt answer took longer than 30s', slowElapsed >= 30_500, `${slowElapsed}ms`);
    check('slow prompt did not hit the management default', slowElapsed < 50_000, `${slowElapsed}ms`);
    check(
      'slow prompt recorded no timeout failure message',
      !slowWait.messages.some(message => String(message.content ?? '').includes("'session/prompt' timed out")),
    );

    // 5 ── prompt is bounded by maxWallSeconds, not the 30s management default
    await stopServer(server);
    const shortEnv = { ...baseEnv, ZEUS_CHAT_TURN_TIMEOUT_MS: '3000' };
    server = startServer({ env: shortEnv, logFile });
    await waitHealth(baseUrl);

    setScenario(scenarioFile, 'hang-prompt');
    const wallConversation = await createConversation(api, employee.id);
    const wallStarted = Date.now();
    await sendChatMessage(api, wallConversation.id, '短墙钟超时验证');
    const wallWait = await waitForConversationMessage(
      api,
      wallConversation.id,
      message => message.role === 'system'
        && String(message.content ?? '').includes('wall-clock bound (3s)'),
      15_000,
    );
    const wallElapsed = Date.now() - wallStarted;
    check(
      'hanging prompt is bounded by the 3s wall-clock turn timeout',
      Boolean(wallWait.hit),
      JSON.stringify(wallWait.messages.map(m => ({ role: m.role, content: m.content })).slice(-4)),
    );
    check('short wall timeout is classified as timeout', wallWait.hit?.failureKind === 'timeout', String(wallWait.hit?.failureKind));
    check(
      'short wall timeout fires near 3s, not the 30s management default',
      wallElapsed >= 2_000 && wallElapsed <= 12_000,
      `${wallElapsed}ms`,
    );
    check(
      'short wall timeout does not report a 30s request timeout',
      !String(wallWait.hit?.content ?? '').includes('timed out after 30s'),
      String(wallWait.hit?.content ?? ''),
    );

    log(`evidence: ${root}`);
  } finally {
    await stopServer(server);
    if (!KEEP) {
      const logBody = server.getLog();
      if (failures > 0) log(`server log tail:\n${logBody.slice(-3000)}`);
      rmSync(root, { recursive: true, force: true });
    } else {
      log(`kept fixture at ${root} (serve log: ${logFile})`);
    }
  }

  if (failures > 0) {
    log(`${failures} assertion(s) failed`);
    process.exitCode = 1;
  } else {
    log('all assertions passed');
    process.exitCode = 0;
  }
}

main().catch(error => {
  log(`ERROR ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.stack) console.error(error.stack);
  process.exitCode = 1;
});
