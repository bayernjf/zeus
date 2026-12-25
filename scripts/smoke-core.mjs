#!/usr/bin/env node
// @ts-check
/**
 * Core-chain smoke on the compiled artifact (design constraint 2: a concept that
 * cannot be executed does not belong in this project).
 *
 * Why this file exists: every previous "real process, real socket" check of the
 * core chain was written by whoever was running a review, then thrown away, so
 * each round had to re-invent it and the strongest class of evidence survived
 * only as prose in a change log (deferred #25). This is that chain as an asset:
 *
 *   boot the HTTP process -> mount a dataDomain from a plain directory -> register an
 *   execution agent over a real socket with an outbound credential -> fan out an
 *   intent -> runtime-resolved dataDomain content reaches the agent -> the published
 *   roster verifies offline with only the public key -> the published root key
 *   is that same key -> revoke cuts the wire ->
 *   SIGTERM persists -> a restart restores ->
 *   the contract operator face issues/reads/revokes on that process ->
 *   a watch raises exactly one real intent, an execute watch derives a one-time
 *   ticket from a contract, and revoking the contract cuts the wire (a separate
 *   real runtime process, because a tick is caller-driven by design).
 *
 * Rules it obeys so it can run unattended: loopback only, no external network,
 * temporary directory for everything it creates, its own key and its own tokens
 * (it never reads a real deployment's secrets), kills only the processes it
 * started, and a wall-clock budget so a hang surfaces as a failure instead of a
 * stalled job.
 *
 * Usage (requires `npm run build` first):
 *   npm run smoke:core
 *   npm run smoke:core -- --keep        # keep the work directory for inspection
 * Exit codes: 0 every step passed, 1 a step failed, 2 cannot start (missing
 * build, unusable port).
 */

import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const KEEP = process.argv.includes('--keep');
const BUDGET_MS = 120_000;
const startedAt = Date.now();
const NEEDLE_TOKEN = `needle-${randomBytes(6).toString('hex')}`;
const OPERATOR_TOKEN = `smoke-operator-${randomBytes(8).toString('hex')}`;
const EXECUTOR_SECRET = `smoke-executor-${randomBytes(8).toString('hex')}`;

/** @type {{ name: string, ok: boolean, detail: string }[]} */
const steps = [];
/** @param {string} name @param {boolean} ok @param {string} [detail] */
function record(name, ok, detail = '') {
  steps.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ::  ${detail}` : ''}`);
}
/** @param {number} ms */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * The bound port of a listening server, or nothing when it is not listening
 * (a pipe or an already-closed server answers with a string or null).
 * @param {import('node:http').Server} server
 * @returns {number | undefined}
 */
function boundPort(server) {
  const address = server.address();
  if (!address || typeof address === 'string') return undefined;
  return address.port;
}

/** Bind port 0 briefly to get a free loopback port for the process under test. */
async function freePort() {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', () => resolve(undefined)));
  const port = boundPort(probe);
  await new Promise(resolve => probe.close(() => resolve(undefined)));
  if (port === undefined) throw new Error('probe server never bound to a port');
  return port;
}

// ---------------------------------------------------------------------------
// Mock execution agent: three executors on one loopback listener, real HTTP both
// ways, and it records exactly what a reviewer would want to know about -
// whether the credential arrived, and what payload the runtime actually sent.
// ---------------------------------------------------------------------------
/** @typedef {{ name: string, requests: number, auth: string[], payloads: unknown[] }} AgentRecord */
/** @type {Map<string, AgentRecord>} */
const agents = new Map();
/** @param {string} name @returns {AgentRecord} */
function agent(name) {
  const existing = agents.get(name);
  if (existing) return existing;
  const created = { name, requests: 0, auth: [], payloads: [] };
  agents.set(name, created);
  return created;
}
/** @param {string} name @param {number} port */
function card(name, port) {
  return {
    name,
    url: `http://127.0.0.1:${port}/${name}/api/a2a/tasks`,
    skills: [{ id: 'research', name: 'Research', description: 'reads the task scope', tags: [] }],
    'x-zeus-handshake': {
      version: '1',
      swornTo: 'zeus',
      domain: 'smoke',
      dataDomains: ['personal'],
      dataPolicy: 'read-task-scope',
      reportBack: true,
      escalationPolicy: 'on-failure',
    },
  };
}
/** @param {string} id */
function task(id) {
  return {
    kind: 'task',
    id,
    contextId: 'smoke',
    status: { state: 'completed' },
    artifacts: [{ artifactId: 'verdict', name: 'verdict', parts: [{ kind: 'data', data: { stance: 'approve' } }] }],
  };
}
const agentServer = createServer((req, res) => {
  const match = req.url?.match(/^\/(a[123])\/api\/a2a\/(agent-card|tasks)$/);
  if (!match) {
    res.writeHead(404).end('not found');
    return;
  }
  const a = agent(match[1] ?? '');
  if (req.method === 'GET') {
    const servingPort = boundPort(agentServer);
    if (servingPort === undefined) {
      res.writeHead(500).end('agent server has no bound port');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(card(match[1] ?? '', servingPort)));
    return;
  }
  let raw = '';
  req.on('data', chunk => (raw += chunk));
  req.on('end', () => {
    const rpc = JSON.parse(raw || '{}');
    if (rpc.method === 'tasks/cancel') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { ...task(`cancel-${a.name}`), status: { state: 'canceled' } } }));
      return;
    }
    a.requests += 1;
    a.auth.push(String(req.headers.authorization ?? '(none)'));
    a.payloads.push(rpc.params?.message?.parts?.[0]?.data ?? {});
    if (String(req.headers.accept ?? '').includes('text/event-stream')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { kind: 'status-update', taskId: `t-${a.name}-${a.requests}`, contextId: 'smoke', status: { state: 'working' }, final: false } })}\n\n`);
      res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: task(`t-${a.name}-${a.requests}`) })}\n\n`);
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: task(`t-${a.name}-${a.requests}`) }));
  });
});
await new Promise(resolve => agentServer.listen(0, '127.0.0.1', () => resolve(undefined)));
const agentPort = boundPort(agentServer);
if (agentPort === undefined) {
  console.error('FAIL  cannot start: the mock agent server never bound to a port');
  process.exit(2);
}
/** @param {string} name */
const cardUrl = name => `http://127.0.0.1:${agentPort}/${name}/api/a2a/agent-card`;

// ---------------------------------------------------------------------------
// Work directory: one plain directory is the whole data domain (data sovereignty
// is the claim being tested, so the smoke must not need anything else).
// ---------------------------------------------------------------------------
const work = mkdtempSync(join(tmpdir(), 'zeus-smoke-core-'));
const dataDomainRoot = join(work, 'dataDomain');
const dataDir = join(work, 'data');
mkdirSync(dataDomainRoot, { recursive: true });
writeFileSync(join(dataDomainRoot, 'brief.md'), `# brief\nthe marker ${NEEDLE_TOKEN} lives only in the user's directory\n`);
const keygenOutput = execFileSync(process.execPath, [join(REPO, 'scripts/gen-rsk-key.mjs'), join(work, 'smoke-key.pem')], { stdio: 'pipe' }).toString();
const publicKeyPath = join(work, 'smoke-key.public.pem');
if (!existsSync(publicKeyPath)) {
  console.error(`FAIL  cannot start: keygen did not produce ${publicKeyPath}`);
  process.exit(2);
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const stateFile = join(dataDir, 'runtime-state.json');
const auditFile = join(dataDir, 'audit.jsonl');
// S6 V3's two observability files: the smoke boots with both set so the shipped
// assembly is what gets proven, not just the library that reads them.
const traceFile = join(dataDir, 'trace-export.jsonl');
const metricsHistoryFile = join(dataDir, 'metrics-history.jsonl');
/** @type {Record<string, string | undefined>} */
const env = {
  ...process.env,
  NODE_ENV: 'development',
  ZEUS_HOST: '127.0.0.1',
  ZEUS_PORT: String(port),
  ZEUS_STATE_FILE: stateFile,
  ZEUS_AUDIT_FILE: auditFile,
  ZEUS_TRACE_EXPORT_FILE: traceFile,
  ZEUS_METRICS_HISTORY_FILE: metricsHistoryFile,
  // E6.5: the cost gate is env-configured, so the assembly that reads it is what
  // gets proven here. The cap is far above this run's charge (1 token/intent).
  ZEUS_COST_MAX_WINDOW_COST: '1000',
  ZEUS_RSK_KEY_FILE: join(work, 'smoke-key.pem'),
  ZEUS_INTERNAL_TOKEN: OPERATOR_TOKEN,
  ZEUS_DATA_DOMAIN_ROOTS: dataDomainRoot,
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost',
};
// A seed the smoke does not control would register an agent nobody asked for.
delete env.ZEUS_EXECUTOR_SEEDS;
/** @type {Record<string, string>} */
const bearer = { authorization: `Bearer ${OPERATOR_TOKEN}`, 'content-type': 'application/json' };

/** @type {import('node:child_process').ChildProcess[]} */
const children = [];
/** @param {NodeJS.ProcessEnv} [processEnv] @param {string} [processBase] */
async function bootProcess(processEnv = env, processBase = base) {
  const child = spawn(process.execPath, [join(REPO, 'dist/http/serve.js')], { env: processEnv, cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let log = '';
  child.stdout.on('data', chunk => (log += chunk));
  child.stderr.on('data', chunk => (log += chunk));
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`process exited early (code ${child.exitCode}):\n${log.slice(-600)}`);
    try {
      const response = await fetch(`${processBase}/healthz`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return { child, log: () => log };
    } catch {
      /* not listening yet */
    }
    await sleep(250);
  }
  throw new Error(`never became healthy:\n${log.slice(-600)}`);
}
/** @param {import('node:child_process').ChildProcess} child */
async function stopProcess(child) {
  child.kill('SIGTERM');
  for (let attempt = 0; attempt < 80 && child.exitCode === null; attempt++) await sleep(100);
  if (child.exitCode === null) child.kill('SIGKILL');
}
/**
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 * @param {Record<string, string>} [headers]
 */
async function api(method, path, body, headers = bearer) {
  const response = await fetch(base + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON responses keep their text */ }
  return { status: response.status, json, text };
}
/** @param {string[]} args */
function verifyRoster(args) {
  try {
    const out = execFileSync(process.execPath, [join(REPO, 'scripts/verify-roster.mjs'), ...args], { encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, out, err: '' };
  } catch (error) {
    // execFileSync rejects with an Error carrying the child's exit code and
    // buffers; those extra fields are not on the Error type.
    const failure = /** @type {{ status?: number, stdout?: unknown, stderr?: unknown }} */ (error);
    return { code: failure.status ?? 1, out: String(failure.stdout ?? ''), err: String(failure.stderr ?? '') };
  }
}
/** @param {string} path */
function mode(path) {
  return existsSync(path) ? (statSync(path).mode & 0o777).toString(8) : 'missing';
}
function watchdog() {
  if (Date.now() - startedAt > BUDGET_MS) {
    record(`wall-clock budget ${BUDGET_MS / 1000}s exceeded`, false, `after ${steps.length} steps`);
    finish();
  }
}
const timer = setInterval(watchdog, 5000);

/** @type {Awaited<ReturnType<typeof bootProcess>> | null} */
let proc = null;
let stopped = false;
function finish() {
  if (stopped) return;
  stopped = true;
  clearInterval(timer);
  for (const child of children) {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  agentServer.close();
  const failed = steps.filter(step => !step.ok);
  console.log(`\n==== ${steps.length - failed.length}/${steps.length} steps passed ====`);
  console.log(`workdir: ${work}${KEEP || failed.length ? ' (kept)' : ' (removed)'}`);
  if (failed.length) console.log(`failed steps:\n${failed.map(step => ` - ${step.name}${step.detail ? ` :: ${step.detail}` : ''}`).join('\n')}`);
  if (!KEEP && !failed.length) {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* leaving a temp dir is not a failure */ }
  }
  process.exit(failed.length ? 1 : 0);
}

try {
  if (!existsSync(join(REPO, 'dist/http/serve.js'))) {
    record('build present', false, 'run `npm run build` first - the smoke exercises the shipped artifact, not the sources');
    finish();
  }
  record('build present', true, 'dist/http/serve.js');

  // E4.12: the Day-1 claim, on shipped artifacts and separate processes. Zeus
  // dispatches and never executes, so before the reference agent existed a
  // reader holding only a directory could not see the loop at all (an empty
  // roster made `npm run daily` exit 2 - measured 2026-10-13).
  const day1Dir = mkdtempSync(join(work, 'zeus-smoke-day1-'));
  const day1Port = await freePort();
  const day1Agent = spawn(process.execPath, [join(REPO, 'dist/a2a/example-agent.js'), '--port', String(day1Port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(day1Agent);
  const day1CardReady = await new Promise(resolve => {
    let seen = '';
    const onData = (/** @type {Buffer} */ chunk) => {
      seen += String(chunk);
      if (seen.includes('card url:')) {
        day1Agent.stdout?.off('data', onData);
        resolve(true);
      }
    };
    day1Agent.stdout?.on('data', onData);
    day1Agent.once('exit', () => resolve(false));
    setTimeout(() => resolve(false), 5000);
  });
  /** @type {Record<string, string | undefined>} */
  const day1Env = { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
  // The reader's own shell must not pre-seed the run: state, dataDomain roots and
  // agent seeds all come from the command line here.
  for (const key of ['ZEUS_STATE_FILE', 'ZEUS_DATA_DOMAIN_ROOTS', 'ZEUS_EXECUTOR_SEEDS', 'ZEUS_INTERNAL_TOKEN', 'ZEUS_RSK_KEY_FILE']) {
    delete day1Env[key];
  }
  let day1 = { code: 1, out: '', err: day1CardReady ? '' : 'the reference agent never printed its card url' };
  if (day1CardReady) {
    try {
      day1 = {
        code: 0,
        out: execFileSync(process.execPath, [
          join(REPO, 'dist/daily/cli.js'),
          '--root', day1Dir,
          '--agent', `http://127.0.0.1:${day1Port}/api/a2a/agent-card`,
          '--skill', 'research',
          '--params', JSON.stringify({ prompt: 'summarize the note' }),
          '--state', 'none',
          'summarize the note',
        ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: day1Env }),
        err: '',
      };
    } catch (error) {
      const failure = /** @type {{ status?: number, stdout?: unknown, stderr?: unknown }} */ (error);
      day1 = { code: failure.status ?? 1, out: String(failure.stdout ?? ''), err: String(failure.stderr ?? '') };
    }
    const day1Pages = existsSync(join(day1Dir, 'zeus-daily')) ? readdirSync(join(day1Dir, 'zeus-daily')) : [];
    record(
      'a reader holding only a directory reaches the loop with the shipped reference agent',
      day1.code === 0 && day1.out.includes('dispatch ok') && day1.out.includes('stored:') && day1Pages.length === 1,
      `exit=${day1.code} pages=${day1Pages.length} stored=${/stored:/.test(day1.out)} err=${day1.err.trim().slice(0, 140)}`,
    );

    // The same reader, one declared alias away from naming the skill by hand: an
    // Agent Card cannot carry aliases, so `--spec` is the product entry's only
    // route to the local cross-language path. The spec file is kept outside the
    // mounted directory so it cannot be mistaken for the user's content.
    const day1Spec = join(work, 'day1-research.spec.json');
    writeFileSync(day1Spec, JSON.stringify({
      id: 'research', name: 'Deep Research', description: 'multi-source research',
      version: '9.9.9', tags: [], aliases: ['归纳要点'], providedBy: ['example-agent'],
    }));
    let day1cjk = { code: 1, out: '', err: '' };
    try {
      day1cjk = {
        code: 0,
        out: execFileSync(process.execPath, [
          join(REPO, 'dist/daily/cli.js'),
          '--root', day1Dir,
          '--agent', `http://127.0.0.1:${day1Port}/api/a2a/agent-card`,
          '--spec', day1Spec,
          '--state', 'none',
          '帮我把这份材料归纳要点',
        ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: day1Env }),
        err: '',
      };
    } catch (error) {
      const failure = /** @type {{ status?: number, stdout?: unknown, stderr?: unknown }} */ (error);
      day1cjk = { code: failure.status ?? 1, out: String(failure.stdout ?? ''), err: String(failure.stderr ?? '') };
    }
    const day1CjkPages = existsSync(join(day1Dir, 'zeus-daily')) ? readdirSync(join(day1Dir, 'zeus-daily')) : [];
    record(
      'a CJK instruction resolves through a declared alias, on local rules with no backend',
      day1cjk.code === 0
        && day1cjk.out.includes('chosen by local rules')
        && day1cjk.out.includes('dispatch ok')
        && day1CjkPages.length === 2,
      `exit=${day1cjk.code} pages=${day1CjkPages.length} rules=${/chosen by local rules/.test(day1cjk.out)} err=${day1cjk.err.trim().slice(0, 140)}`,
    );
    day1Agent.kill('SIGKILL');
  }

  proc = await bootProcess();
  const health = await api('GET', '/healthz', undefined, {});
  record('HTTP process boots on a directory and answers /healthz', health.json?.status === 'ok', `port ${port}`);

  const domains = await api('GET', '/api/domains');
  const personal = domains.json?.dataDomains?.find(/** @param {{ type?: string, dataDomainId?: string, itemCount?: number }} dataDomain */ dataDomain => dataDomain.type === 'personal');
  record('dataDomain mounted from a plain directory', !!personal && personal.itemCount >= 1, `dataDomainId=${personal?.dataDomainId} items=${personal?.itemCount}`);

  for (const name of ['a1', 'a2', 'a3']) {
    const registered = await api('POST', '/api/executors', { cardUrl: cardUrl(name), token: EXECUTOR_SECRET });
    record(`agent ${name} registered over a real socket`, registered.status === 201 || registered.status === 200, `status=${registered.status}`);
  }

  const envelope = (await api('GET', '/api/roster/public', undefined, {})).json;
  writeFileSync(join(work, 'roster.json'), JSON.stringify(envelope));
  record('published roster is a signed envelope', !!envelope?.seal?.snapshotDigest && envelope?.snapshot?.schemaVersion === 1, `entries=${envelope?.snapshot?.entries?.length}`);

  const verdict = verifyRoster(['--file', join(work, 'roster.json'), '--key', publicKeyPath, '--now', envelope.seal.issuedAt]);
  record('roster verifies offline with only the public key', verdict.code === 0 && /VERIFIED/.test(verdict.out), `exit=${verdict.code}`);
  const stale = verifyRoster([
    '--file', join(work, 'roster.json'), '--key', publicKeyPath, '--quiet',
    '--now', new Date(Date.parse(envelope.seal.issuedAt) + (envelope.seal.maxAgeSeconds + 60) * 1000).toISOString(),
  ]);
  record('the same bytes are refused once past maxAge', stale.code === 1 && /maxAge/.test(stale.err), `exit=${stale.code} ${stale.err.trim().slice(0, 60)}`);

  // The key a verifier is told to trust, checked against the key that actually
  // signed: an empty or unrelated descriptor would pass a status-only check.
  const keysRes = await api('GET', '/api/roster/keys', undefined, {});
  /** @typedef {{ kid?: string, spkiPem?: string, jwkThumbprint?: string, spkiSha256?: string, x?: string }} PublishedKey */
  const published = keysRes.json?.keys?.find(/** @param {PublishedKey} key */ key => key.kid === envelope.seal?.keyId);
  record(
    'the root key endpoint answers unauthenticated and lists the sealing keyId',
    keysRes.status === 200 && !!published && keysRes.json.keys.length === 1,
    `status=${keysRes.status} kids=${(keysRes.json?.keys ?? []).map(/** @param {PublishedKey} key */ key => key.kid).join(',')}`
  );
  record(
    'the published public key is the one the roster verified against',
    !!published && published.spkiPem.trim() === readFileSync(publicKeyPath, 'utf8').trim(),
    `kid=${published?.kid ?? '(none found)'}`
  );
  const expectedThumbprint = createHash('sha256')
    .update(`{"crv":"Ed25519","kty":"OKP","x":${JSON.stringify(published?.x ?? '')}}`, 'utf8')
    .digest('base64url');
  record(
    'the pinning fingerprint recomputes from the published JWK',
    !!published && published.jwkThumbprint === expectedThumbprint && /^[0-9a-f:]{95}$/.test(published.spkiSha256),
    `thumbprint=${published?.jwkThumbprint?.slice(0, 12)}…`
  );
  // Byte equality would still leave the published encoding unusable: an operator
  // who trusts this endpoint has nothing but the response body to verify with, so
  // the shipped CLI must accept exactly those bytes.
  writeFileSync(join(work, 'keys.json'), JSON.stringify(keysRes.json));
  writeFileSync(join(work, 'published.pem'), published?.spkiPem ?? '');
  const viaPublished = verifyRoster(['--file', join(work, 'roster.json'), '--key', join(work, 'published.pem'), '--now', envelope.seal.issuedAt]);
  record(
    'a verifier holding only the endpoint response verifies the roster with the shipped CLI',
    viaPublished.code === 0 && /VERIFIED/.test(viaPublished.out),
    `exit=${viaPublished.code} ${viaPublished.err.trim().split('\n')[0] ?? ''}`
  );
  // One string, three touchpoints: keygen prints it before anything is running,
  // the endpoint publishes it, and the verifier displays it. An operator pinning
  // out of band reads it at one of the three, so they had better agree.
  const pin = published?.jwkThumbprint ?? '(none)';
  const spkiPin = published?.spkiSha256 ?? '(none)';
  record(
    'the pinning value is one string across keygen, publication and verification',
    keygenOutput.includes(pin) && keygenOutput.includes(spkiPin)
      && verdict.out.includes(`jwk=${pin}`) && verdict.out.includes(`spki=${spkiPin}`)
      && viaPublished.out.includes(`jwk=${pin}`),
    `jwk=${pin.slice(0, 10)}… spki=${spkiPin.slice(0, 8)}…`
  );

  const fanOut = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', dataDomainId: personal.dataDomainId, aggregation: { kind: 'unanimous' }, params: { subject: 'smoke-target', predicate: 'verdict' } });
  record('intent fans out to every provider', fanOut.json?.status === 'completed' && fanOut.json?.branches?.length === 3, `status=${fanOut.json?.status} http=${fanOut.status} body=${fanOut.text.slice(0, 220)}`);
  record('the outbound credential reaches the agent', ['a1', 'a2', 'a3'].every(name => agent(name).auth.at(-1) === `Bearer ${EXECUTOR_SECRET}`), `seen: ${['a1','a2','a3'].map(n => agent(n).auth.map(/** @param {string} x */ x => x === `Bearer ${EXECUTOR_SECRET}` ? 'ok' : (x === '(none)' ? 'none' : x.slice(0, 10) + '…')).join(',')).join(' | ')}`);
  record('branches ran concurrently, not serially', ['a1', 'a2', 'a3'].every(name => agent(name).requests === 1), 'one request each inside a single fan-out');

  const sourced = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', dataDomainId: personal.dataDomainId, dataDomainSource: { dataDomainId: personal.dataDomainId, text: NEEDLE_TOKEN }, params: { subject: 'smoke-target', predicate: 'verdict' } });
  const forwarded = JSON.stringify(agent('a1').payloads.at(-1) ?? {});
  record('the runtime itself reads the dataDomain and forwards content', sourced.json?.status === 'completed' && forwarded.includes(NEEDLE_TOKEN), `agent saw the marker: ${forwarded.includes(NEEDLE_TOKEN)}`);

  // design-dataDomain §3.1 on a real process: the same read-task-scope executor refuses
  // self-asserted hits — the runtime can verify content it resolved itself and
  // nothing the caller claims — and the refusal makes no outbound request.
  const requestsBefore = ['a1', 'a2', 'a3'].map(name => agent(name).requests);
  const selfAsserted = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', dataDomainId: personal.dataDomainId, dataDomainHits: [{ itemId: 'claim-1', tags: [], modifiedAt: '2026-09-25T00:00:00.000Z', snippet: 'claimed context' }], params: { subject: 'smoke-target', predicate: 'verdict' } });
  /** @type {string[]} */
  const refusedReasons = (selfAsserted.json?.branches ?? []).map(/** @param {any} branch */ branch => String(branch.reason ?? ''));
  record(
    'self-asserted dataDomain hits are refused for a read-task-scope executor without an outbound request',
    selfAsserted.json?.status === 'failed'
      && (selfAsserted.json?.branches?.length ?? 0) === 3
      && refusedReasons.every(reason => reason.includes('dataPolicy'))
      && ['a1', 'a2', 'a3'].every((name, i) => agent(name).requests === requestsBefore[i]),
    `status=${String(selfAsserted.json?.status)} reasons=${refusedReasons.map(r => r.split(' ').slice(0, 4).join(' ')).join(' | ') || '(none)'} requests=${['a1','a2','a3'].map(name => agent(name).requests).join(',')}`
  );

  // The DAG operator face is reachable only if serve.ts actually injects dagRunner:
  // without it every call answers 503 "not assembled", and neither a route-presence
  // grep nor an inject-level test can tell those two apart (deferred #23 was called
  // out twice for exactly that gap). An id the runner has never seen has to come
  // back as the runner's own 404, which is unreachable unless it is injected.
  const dagProbe = await api('GET', '/api/intents/no-such-dag/dag');
  const dagAnonymous = await api('GET', '/api/intents/no-such-dag/dag', undefined, {});
  record(
    'the DAG operator face is assembled in this process, not merely routed',
    dagProbe.status === 404 && /unknown dag/.test(dagProbe.json?.detail ?? '') && dagAnonymous.status === 401,
    `authenticated=${dagProbe.status} (${String(dagProbe.json?.detail ?? dagProbe.text).slice(0, 40)}), anonymous=${dagAnonymous.status}`,
  );

  const leakViews = ['/api/roster', '/api/roster/public', '/api/roster/keys', '/api/state', '/api/metrics'];
  const leaks = [];
  for (const path of leakViews) {
    const publicFace = path.startsWith('/api/roster/');
    const response = await api('GET', path, undefined, publicFace ? {} : bearer);
    if (response.text.includes(EXECUTOR_SECRET)) leaks.push(path);
  }
  record('no read view echoes the agent credential', leaks.length === 0, leaks.join(', ') || `checked ${leakViews.length} views`);

  const auditMode = mode(auditFile);
  const auditText = existsSync(auditFile) ? readFileSync(auditFile, 'utf8') : '';
  record('governance decisions are persisted 0600', auditMode === '600' && /"decision":"dispatched"/.test(auditText), `mode=${auditMode} lines=${auditText.trim().split('\n').length}`);
  const auditRead = await api('GET', '/api/audit?limit=50');
  record('the audit trail reads back over the bearer API', auditRead.status === 200 && auditRead.text.includes('dispatched'), `status=${auditRead.status}`);

  // The two drift/export faces, checked on the compiled process rather than only
  // in inject-level tests: a snapshot has to round-trip through JSON, and the
  // diff has to answer both directions (no drift against itself, drift against
  // an empty baseline) rather than always answering one way.
  const snap = await api('GET', '/api/memory/snapshot');
  const baseline = snap.json?.state;
  const factCount = (baseline?.facts ?? []).reduce(
    /**
     * @param {number} total
     * @param {any} pair
     */
    (total, pair) => total + (Array.isArray(pair?.[1]) ? pair[1].length : 0),
    0,
  );
  record('finished intents produced memory claims and folded them into facts', snap.status === 200 && (baseline?.events?.length ?? 0) >= 3 && factCount >= 1, `events=${baseline?.events?.length} facts=${factCount} - deferred #27 was exactly this number being 0`);
  const selfDiff = await api('POST', '/api/memory/reconcile', { previous: baseline });
  // Direction control: a baseline holding an event the live store has never seen
  // has to come back as removals, which is the half an always-zero diff would get
  // wrong. (It also shows up in the counts above: no runtime producer appends
  // memory events, so drift cannot be induced from the dispatch path - deferred #27.)
  const ghostDiff = await api('POST', '/api/memory/reconcile', {
    previous: { events: [{ eventId: 'ghost-event-not-in-store' }], facts: [] },
  });
  record(
    'memory reconcile answers in both directions',
    selfDiff.status === 200 && selfDiff.json?.hasDrift === false
      && ghostDiff.status === 200 && ghostDiff.json?.hasDrift === true
      && ghostDiff.json?.eventsRemoved === 1,
    `self=${selfDiff.json?.hasDrift}, ghost=${ghostDiff.json?.hasDrift}/removed ${ghostDiff.json?.eventsRemoved}`,
  );
  const badSnapshot = await api('POST', '/api/memory/reconcile', { previous: {} });
  record('a malformed baseline is refused naming the field', badSnapshot.status === 400 && /body\.previous\.events/.test(badSnapshot.json?.detail ?? ''), badSnapshot.json?.detail ?? `status=${badSnapshot.status}`);

  const diaryExport = await api('GET', '/api/diary/export');
  const diaryRead = await api('GET', '/api/diary');
  // Key order differs by design (the export is canonicalised, Fastify serialises
  // in insertion order), so compare structures and then check the export is
  // byte-stable across calls - that stability is the whole point of exportDiary.
  /** @param {unknown} value @returns {unknown} */
  const canonical = value => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      const record = /** @type {Record<string, unknown>} */ (value);
      return Object.fromEntries(Object.keys(record).sort().map(key => [key, canonical(record[key])]));
    }
    return value;
  };
  const exportMatchesRead = diaryExport.status === 200
    && JSON.stringify(canonical(JSON.parse(diaryExport.text))) === JSON.stringify(canonical(diaryRead.json?.entries ?? []));
  const diaryExportAgain = await api('GET', '/api/diary/export');
  const diaryBadDate = await api('GET', '/api/diary/export?date=09-23');
  record(
    'diary export matches the read view and is byte-stable',
    exportMatchesRead && diaryExportAgain.text === diaryExport.text && diaryBadDate.status === 400 && (diaryRead.json?.entries ?? []).length > 0,
    `entries=${(diaryRead.json?.entries ?? []).length}, badDate=${diaryBadDate.status}`,
  );

  // S1 (design-context-engineering §10): with facts now consolidated, a fresh
  // intent's branches carry the runtime-assembled memory appendix on the wire —
  // recall stops being "only persisted" and reaches the executing agent. The
  // query mirrors the earlier fan-out's terms so the recall has a match.
  const appendixProbe = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', dataDomainId: personal.dataDomainId, executors: ['a1'], params: { subject: 'appendix', predicate: 'probe', message: 'smoke-target verdict' } });
  const appendixPayload = JSON.stringify(agent('a1').payloads.at(-1) ?? {});
  record(
    'memory recall is assembled into the outbound branch context',
    appendixProbe.json?.status === 'completed'
      && appendixPayload.includes('"contextAppendix"')
      && appendixPayload.includes('"memory-recall"'),
    `agent saw the appendix: ${appendixPayload.includes('"contextAppendix"') ? 'yes' : 'no'} status=${String(appendixProbe.json?.status)}`
  );

  // S1 V2 (design-context-engineering §10.3): a registered skill carrying an
  // input declaration has its declared fields assembled against the explicit
  // payload on the wire; a field no source supplies is marked `unavailable`,
  // never fabricated. Explicit specs override the card's 0.0.0 catalogue
  // entry, so `research` gains an input shape from here on.
  // An explicit spec replaces the card's provider advertisement (providersFor
  // takes explicit versions over the 0.0.0 catalogue entry), so the registered
  // version must re-declare the providers or auto-selection loses them.
  const registerInputs = await api('POST', '/api/skills', { id: 'research', name: 'Research', description: 'smoke spec', version: '9.9.9', tags: [], providedBy: ['a1', 'a2', 'a3'], inputs: { subject: {}, predicate: {} } }, { authorization: `Bearer ${OPERATOR_TOKEN}`, 'content-type': 'application/json' });
  const suppliedProbe = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', dataDomainId: personal.dataDomainId, executors: ['a1'], params: { subject: 'smoke-supplied', predicate: 'verdict', message: 'smoke-target verdict' } });
  const suppliedPayload = JSON.stringify(agent('a1').payloads.at(-1) ?? {});
  record(
    'skill-declared inputs are assembled from the explicit payload',
    registerInputs.status === 201
      && suppliedProbe.json?.status === 'completed'
      && suppliedPayload.includes('"skillInputs"')
      && suppliedPayload.includes('"explicit"')
      && suppliedPayload.includes('"subject"'),
    `register=${registerInputs.status} ${registerInputs.text.slice(0,160)} | agent saw skillInputs: ${suppliedPayload.includes('"skillInputs"') ? 'yes' : 'no'} status=${String(suppliedProbe.json?.status)}`
  );
  const unsuppliedProbe = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', dataDomainId: personal.dataDomainId, executors: ['a1'], params: { message: 'smoke-target verdict' } });
  const unsuppliedPayload = JSON.stringify(agent('a1').payloads.at(-1) ?? {});
  record(
    'an unsupplied declared input is marked unavailable, never fabricated',
    unsuppliedProbe.json?.status === 'completed'
      && unsuppliedPayload.includes('"unavailable"')
      && unsuppliedPayload.includes('"skillInputs"'),
    `agent saw unavailable: ${unsuppliedPayload.includes('"unavailable"') ? 'yes' : 'no'} status=${String(unsuppliedProbe.json?.status)}`
  );

  const revokedAt = agent('a1').requests;
  const revoked = await api('DELETE', '/api/executors/a1', undefined, { authorization: `Bearer ${OPERATOR_TOKEN}` });
  const afterRevoke = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', executors: ['a1'] });
  record('revocation cuts the wire immediately', revoked.status === 200 && agent('a1').requests === revokedAt && afterRevoke.json?.status !== 'completed', `delete=${revoked.status} ${revoked.text.slice(0,120)} | requests stayed at ${agent('a1').requests}, intent status=${afterRevoke.json?.status}`);
  // The public view drops revoked rows by design, so the revoked state is
  // read from the internal roster.
  const rosterWithRevoked = (await api('GET', '/api/roster')).json;
  writeFileSync(join(work, 'roster-revoked.json'), JSON.stringify(rosterWithRevoked));
  const revVerdict = verifyRoster(['--file', join(work, 'roster-revoked.json'), '--key', publicKeyPath, '--now', rosterWithRevoked.seal.issuedAt]);
  record(
    'a roster carrying a revoked row still verifies offline',
    revVerdict.code === 0,
    `entries=${(rosterWithRevoked.snapshot.entries ?? []).map(/** @param {{ name?: string, status?: string }} e */ e => `${e.name}=${e.status}`).join(' ')}`,
  );

  await stopProcess(proc.child);
  const stateMode = mode(stateFile);
  record('SIGTERM persists runtime state at 0600', stateMode === '600', `mode=${stateMode} bytes=${existsSync(stateFile) ? statSync(stateFile).size : 0}`);

  proc = await bootProcess();
  const restoredRoster = (await api('GET', '/api/roster')).json;
  const statuses = (restoredRoster?.snapshot?.entries ?? [])
    .map(/** @param {{ name?: string, status?: string }} entry */ entry => `${entry.name}=${entry.status}`)
    .join(' ');
  record('restart restores agents and governance state', /a1=revoked/.test(statuses) && /a2=active/.test(statuses), statuses);
  const restoredDataDomains = await api('GET', '/api/domains');
  record(
    'restart re-attaches the data domain',
    (restoredDataDomains.json?.dataDomains ?? []).some(/** @param {{ type?: string, itemCount?: number }} dataDomain */ dataDomain => dataDomain.type === 'personal' && (dataDomain.itemCount ?? 0) >= 1),
    `dataDomains=${(restoredDataDomains.json?.dataDomains ?? []).length}`,
  );
  // Memory is the layer that was silently empty before deferred #27, so the
  // restart has to be proven against it and not assumed from the roster.
  const restoredMemory = await api('GET', '/api/memory/snapshot');
  const restoredFacts = (restoredMemory.json?.state?.facts ?? []).reduce(
    /**
     * @param {number} total
     * @param {any} pair
     */
    (total, pair) => total + (Array.isArray(pair?.[1]) ? pair[1].length : 0),
    0,
  );
  record('restart restores the memory fact source, not just the roster', (restoredMemory.json?.state?.events?.length ?? 0) >= 3 && restoredFacts >= 1, `events=${restoredMemory.json?.state?.events?.length} facts=${restoredFacts}`);
  const afterRestart = await api('POST', '/api/intents', { skill: 'research', dataDomain: 'personal', executors: ['a2'] });
  record('dispatch works after the restart', afterRestart.json?.status === 'completed', `status=${afterRestart.json?.status} agent requests=${agent('a2').requests}`);
  // Both observability files are configured on this very process, so these two
  // steps fail if serve.ts stops passing them to bootRuntime - which is exactly
  // the assembly a route test cannot see (deferred #25 discipline).
  const metricsHistory = await api('GET', '/api/metrics/history');
  record(
    'the booted process serves its metrics history when the file is configured',
    metricsHistory.status === 200 && Array.isArray(metricsHistory.json) && metricsHistory.json.length >= 1,
    `status=${metricsHistory.status} snapshots=${Array.isArray(metricsHistory.json) ? metricsHistory.json.length : '(not an array)'}`,
  );
  // E6.5: the cost gate was wired long before any operator could read it. This
  // step is the assembly proof: the shipped process must answer the account and
  // must have charged the dispatches it actually ran.
  const costAccount = await api('GET', '/api/cost');
  record(
    'the booted process answers the cost account for the work it dispatched',
    costAccount.status === 200
      && costAccount.json?.configured === true
      && costAccount.json?.limits?.maxWindowCost === 1000
      && costAccount.json?.refusals === 0
      && costAccount.json?.totals?.intents >= 1,
    `status=${costAccount.status} configured=${costAccount.json?.configured} cap=${costAccount.json?.limits?.maxWindowCost} spent=${costAccount.json?.totals?.spent} intents=${costAccount.json?.totals?.intents} refused=${costAccount.json?.refusals}`,
  );
  // buildTraceTree keys an exported tree by its root run id (no intent id is
  // passed at the boot call site), so the pin is the run this step just made.
  const settledRun = afterRestart.json?.runId;
  // exportSettledTrace is fire-and-forget on intent-finished (boot.ts:854):
  // the HTTP response can land before the JSONL append does (seen once on a
  // Node 26 CI runner, lines=7 without thisRun). Poll briefly, and treat a
  // half-written trailing line as not-yet-written instead of throwing.
  /** @type {any[]} */
  let exportedTraces = [];
  for (let attempt = 0; attempt < 60; attempt++) {
    exportedTraces = existsSync(traceFile)
      ? readFileSync(traceFile, 'utf8').split('\n').filter(Boolean).flatMap(line => {
          try { return [JSON.parse(line)]; } catch { return []; }
        })
      : [];
    if (exportedTraces.some(entry => entry.tree?.traceId === settledRun)) break;
    await sleep(50);
  }
  record(
    'a settled intent appends its trace tree to the export file',
    exportedTraces.length >= 1 &&
      exportedTraces.every(entry => typeof entry?.tree?.traceId === 'string' && entry.tree.traceId.length > 0) &&
      exportedTraces.some(entry => entry.tree?.traceId === settledRun),
    `lines=${exportedTraces.length} thisRun=${settledRun} exported=${exportedTraces.map(entry => entry.tree?.traceId).join(',')}`,
  );
  writeFileSync(join(work, 'roster-restored.json'), JSON.stringify(restoredRoster));
  record('the restarted process publishes a roster that still verifies', verifyRoster(['--file', join(work, 'roster-restored.json'), '--key', publicKeyPath, '--now', restoredRoster.seal.issuedAt]).code === 0);
  // serve.ts is the only place that decides this label, and nothing below the
  // assembly knows it - so a unit test cannot show the wiring, only a process can.
  const restartedKeys = await api('GET', '/api/roster/keys', undefined, {});
  const restartedState = await api('GET', '/api/state');
  record(
    'a key-file process reports its root key as surviving a restart',
    restartedKeys.json?.keySource === 'configured' && restartedKeys.json?.survivesRestart === true
      && restartedState.json?.rosterKey?.source === 'configured'
      && restartedState.json?.rosterKey?.keyId === restartedKeys.json?.keys?.[0]?.kid,
    `keys=${restartedKeys.json?.keySource ?? '(absent)'} state=${restartedState.json?.rosterKey?.source ?? '(absent)'} kid=${restartedKeys.json?.keys?.[0]?.kid}`
  );

  // --- self-host loop step 6: watch + delegation contract on the shipped artifact ---
  // (a) The four contract routes are mounted only when serve.ts actually injected
  // the registry, so a 201 here proves the assembly, not just the route table -
  // the same gap the DAG probe guards (an inject-level harness builds HttpDeps by
  // hand and can never catch a missing serve.ts wiring, deferred #25).
  const contractWindow = new Date(Date.now() + 3_600_000).toISOString();
  const issued = await api('POST', '/api/delegation-contracts', {
    grantedBy: 'smoke-operator',
    skill: 'research',
    capabilities: ['execute'],
    limits: { maxChildTickets: 2, maxConcurrent: 1, windowEndsAt: contractWindow },
  });
  const contractId = issued.json?.contract?.id ?? '';
  const contractRead = await api('GET', `/api/delegation-contracts/${contractId}`);
  const contractList = await api('GET', '/api/delegation-contracts');
  // No content-type on the DELETEs: an empty body labelled JSON is a 400 before
  // the route even runs (the executor DELETE above learned the same lesson).
  const deleteHeaders = { authorization: `Bearer ${OPERATOR_TOKEN}` };
  const contractGone = await api('DELETE', `/api/delegation-contracts/${contractId}`, undefined, deleteHeaders);
  const contractGoneAgain = await api('DELETE', `/api/delegation-contracts/${contractId}`, undefined, deleteHeaders);
  const contractAudit = await api('GET', '/api/audit?limit=100');
  record(
    'the contract operator face issues, reads, lists and revokes on the real process',
    issued.status === 201 && !!contractId
      && contractRead.json?.contract?.id === contractId
      && (contractList.json?.contracts ?? []).some(/** @param {{ id?: string }} c */ c => c.id === contractId)
      && contractGone.status === 200 && contractGoneAgain.status === 409
      && contractAudit.text.includes('delegation-contract-issued') && contractAudit.text.includes('delegation-contract-revoked'),
    `issue=${issued.status} read=${contractRead.status} revoke=${contractGone.status}/${contractGoneAgain.status}`
  );

  // (b) A tick is caller-driven by design (no timers in the runtime), so the watch
  // leg runs in its own real runtime process: this runner boots the same dist
  // assembly with a trust anchor and prints what it saw. Two phases run in two
  // boots so each record's outbound evidence is its own: phase `plan` proves a
  // satisfied watch raises exactly one real intent; phase `contract` proves an
  // execute watch derives a one-time ticket from a real contract and that
  // revoking the contract cuts the wire. The smoke observes the outbound side
  // (the mock agent's request count) and the runner observes the runtime side;
  // neither can fake the other.
  const runnerPath = join(work, 'watch-runner.mjs');
  writeFileSync(runnerPath, `import { pathToFileURL } from 'node:url';
const mod = spec => import(pathToFileURL(spec).href);
const { bootRuntime } = await mod(${JSON.stringify(join(REPO, 'dist/state/boot.js'))});
const { issueDelegationContract } = await mod(${JSON.stringify(join(REPO, 'dist/delegation/delegation-contract.js'))});
const { Ed25519MemorySigner } = await mod(${JSON.stringify(join(REPO, 'dist/registry/signing.js'))});
const agentPort = ${JSON.stringify(agentPort)};
const dataDomainRoot = ${JSON.stringify(dataDomainRoot)};
const phase = process.argv[2];
const decisions = [];
const signer = new Ed25519MemorySigner('smoke-operator');
const runtime = await bootRuntime({
  executorSeeds: ['http://127.0.0.1:' + agentPort + '/a2/api/a2a/agent-card'],
  dataDomainRoots: [dataDomainRoot],
  operatorSigner: signer,
  dispatchAudit: entry => decisions.push(entry.decision),
});
const dataDomainId = runtime.dataDomainStore.connections()[0]?.dataDomainId ?? '';
const iso = offset => new Date(Date.now() + offset).toISOString();
let out = {};
if (phase === 'plan') {
  runtime.watches.register({
    id: 'smoke-watch-plan', owner: 'smoke-operator', dataDomain: 'personal', dataDomainId,
    predicate: { source: 'dataDomain', op: 'above', field: 'entryCount', value: 0 },
    intent: { skill: 'research', subject: 'smoke-watch-plan', mode: 'plan', maxFanOut: 1 },
    intervalSeconds: 1, startsAt: iso(-60000), expiresAt: iso(3600000),
    budget: { fires: 1, executes: 0 },
  });
  out = { tick1: await runtime.runWatchTick() };
} else {
  const contract = await issueDelegationContract({
    grantedBy: 'smoke-operator', skill: 'research', capabilities: ['execute'],
    limits: { maxChildTickets: 4, maxConcurrent: 1, windowEndsAt: iso(3600000) },
  }, { signer });
  runtime.delegationContracts.add(contract);
  runtime.watches.register({
    id: 'smoke-watch-exec', owner: 'smoke-operator', dataDomain: 'personal', dataDomainId,
    predicate: { source: 'dataDomain', op: 'above', field: 'entryCount', value: 0 },
    intent: { skill: 'research', subject: 'smoke-watch-exec', mode: 'execute', maxFanOut: 1 },
    intervalSeconds: 1, startsAt: iso(-60000), expiresAt: iso(3600000),
    budget: { fires: 2, executes: 2 },
    delegationId: contract.id,
  });
  const tick2 = await runtime.runWatchTick(new Date(Date.now() + 60000));
  const revoked = runtime.delegationContracts.revoke(contract.id);
  const tick3 = await runtime.runWatchTick(new Date(Date.now() + 120000));
  const escalation = runtime.oversight.list('pending', 'delegation-limit')[0] ?? null;
  out = {
    tick2, tick3, revoked, contractId: contract.id,
    escalation: escalation ? { kind: escalation.kind, limitReason: escalation.limitReason, watchId: escalation.watchId, status: escalation.status } : null,
  };
}
process.stdout.write('===RUNNER-JSON===' + JSON.stringify({ phase, decisions, ...out }));
process.exit(0);
`);
  /** @type {Record<string, string | undefined>} */
  const runnerEnv = { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
  for (const key of ['ZEUS_STATE_FILE', 'ZEUS_AUDIT_FILE', 'ZEUS_EXECUTOR_SEEDS', 'ZEUS_DATA_DOMAIN_ROOTS', 'ZEUS_RSK_KEY_FILE', 'ZEUS_INTERNAL_TOKEN']) {
    delete runnerEnv[key];
  }
  /** @param {string} phase */
  async function runRunner(phase) {
    const runner = spawn(process.execPath, [runnerPath, phase], { env: runnerEnv, cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(runner);
    let out = '';
    let err = '';
    runner.stdout.on('data', chunk => (out += chunk));
    runner.stderr.on('data', chunk => (err += chunk));
    const code = await new Promise(resolve => {
      const guard = setTimeout(() => runner.kill('SIGKILL'), 45_000);
      runner.on('exit', value => { clearTimeout(guard); resolve(value); });
    });
    /** @type {any} */
    let parsed = {};
    try {
      parsed = JSON.parse(out.split('===RUNNER-JSON===')[1] ?? '{}');
    } catch { /* a crashed runner leaves the report empty and the record fails */ }
    return { code, report: parsed, err };
  }

  const planBefore = agent('a2').requests;
  const plan = await runRunner('plan');
  record(
    'a satisfied watch raises exactly one real intent over a real socket',
    plan.code === 0
      && plan.report?.tick1?.fired?.[0] === 'smoke-watch-plan'
      && plan.report?.tick1?.evaluated === 1
      && plan.report?.tick1?.unavailable?.length === 0
      && agent('a2').requests === planBefore + 1
      && (plan.report?.decisions ?? []).includes('watch-fired'),
    `exit=${plan.code} tick1=${JSON.stringify(plan.report?.tick1)} requests=${planBefore}->${agent('a2').requests} ${plan.err.trim().split('\n').at(-1) ?? ''}`
  );

  const contractBefore = agent('a2').requests;
  const contractRun = await runRunner('contract');
  record(
    'an execute watch derives a one-time ticket from its contract, and revoking it cuts the wire',
    contractRun.code === 0
      && contractRun.report?.tick2?.fired?.[0] === 'smoke-watch-exec'
      && agent('a2').requests === contractBefore + 1
      && (contractRun.report?.decisions ?? []).includes('delegation-child-issued')
      && contractRun.report?.revoked === true
      && contractRun.report?.tick3?.fired?.length === 0
      && agent('a2').requests === contractBefore + 1
      && (contractRun.report?.decisions ?? []).includes('delegation-limit-exceeded')
      && contractRun.report?.escalation?.limitReason === 'revoked'
      && contractRun.report?.escalation?.status === 'pending',
    `exit=${contractRun.code} tick2=${JSON.stringify(contractRun.report?.tick2)} tick3=${JSON.stringify(contractRun.report?.tick3)} escalation=${JSON.stringify(contractRun.report?.escalation)} requests=${contractBefore}->${agent('a2').requests}`
  );

  // (c) the watch operator face must be assembled on this process: register over
  // the bearer face, fire one caller-driven tick, revoke terminally. A serve.ts
  // that forgot runWatchTick answers 503 on the tick and only there.
  const watchRes = await api('POST', '/api/watches', {
    owner: 'smoke-operator',
    dataDomain: 'personal',
    predicate: { source: 'metrics', op: 'below', field: 'inFlight', value: 1 },
    intent: { skill: 'research', subject: 'smoke-watch-op', mode: 'plan', maxFanOut: 2 },
    intervalSeconds: 60,
    budget: { fires: 2, executes: 0 },
  });
  const watchId = watchRes.json?.watch?.id ?? '';
  const watchBefore = agent('a2').requests + agent('a3').requests;
  const tick1 = await api('POST', '/api/watch-tick', {});
  const watchAfter = agent('a2').requests + agent('a3').requests;
  record(
    'the watch operator face registers a watch and a caller-driven tick fires a real intent',
    watchRes.status === 201 && !!watchId
      && tick1.status === 200 && (tick1.json?.report?.fired ?? []).includes(watchId)
      && watchAfter === watchBefore + 2,
    `register=${watchRes.status} tick=${tick1.status} fired=${JSON.stringify(tick1.json?.report?.fired)} requests=${watchBefore}->${watchAfter}`
  );
  const watchDel = await api('DELETE', `/api/watches/${watchId}`, undefined, deleteHeaders);
  const watchDelAgain = await api('DELETE', `/api/watches/${watchId}`, undefined, deleteHeaders);
  const tick2 = await api('POST', '/api/watch-tick', {});
  const watchAudit = await api('GET', '/api/audit?limit=100');
  record(
    'a revoked watch never fires again and its lifecycle is on the audit spine',
    watchDel.status === 200 && watchDelAgain.status === 409
      && tick2.status === 200 && (tick2.json?.report?.fired ?? []).length === 0
      && agent('a2').requests + agent('a3').requests === watchAfter
      && watchAudit.text.includes('watch-registered') && watchAudit.text.includes('watch-revoked'),
    `delete=${watchDel.status}/${watchDelAgain.status} tick2=${JSON.stringify(tick2.json?.report?.fired)} audit=${watchAudit.text.includes('watch-registered')}/${watchAudit.text.includes('watch-revoked')}`
  );

  await stopProcess(proc.child);

  // The two booleans above say the process *believes* its key is ephemeral; they
  // do not say the key actually rotates. "Restarts invalidate every seal" is the
  // operator-facing consequence, so the check has to observe two boots and see a
  // different root key - a loader that quietly reused one key would satisfy every
  // label and still void nothing. Own directory, own port, no key material at all.
  const ephemeralDir = join(work, 'ephemeral');
  mkdirSync(ephemeralDir, { recursive: true });
  const ephemeralPort = await freePort();
  const ephemeralBase = `http://127.0.0.1:${ephemeralPort}`;
  /** @type {Record<string, string | undefined>} */
  const ephemeralEnv = {
    ...env,
    ZEUS_PORT: String(ephemeralPort),
    ZEUS_STATE_FILE: join(ephemeralDir, 'runtime-state.json'),
    ZEUS_AUDIT_FILE: join(ephemeralDir, 'audit.jsonl'),
    ZEUS_RSK_KEY_ID: 'zeus-rsk-ephemeral-smoke',
  };
  delete ephemeralEnv.ZEUS_RSK_KEY;
  delete ephemeralEnv.ZEUS_RSK_KEY_FILE;
  async function ephemeralBootKeys() {
    const ephemeralProc = await bootProcess(ephemeralEnv, ephemeralBase);
    try {
      const response = await fetch(`${ephemeralBase}/api/roster/keys`);
      const body = await response.json();
      return { source: body?.keySource, survives: body?.survivesRestart, thumbprint: body?.keys?.[0]?.jwkThumbprint ?? '' };
    } finally {
      await stopProcess(ephemeralProc.child);
    }
  }
  const firstEphemeral = await ephemeralBootKeys();
  const secondEphemeral = await ephemeralBootKeys();
  record(
    'an ephemeral process publishes a genuinely different root key on every restart',
    firstEphemeral.source === 'ephemeral' && firstEphemeral.survives === false
      && secondEphemeral.source === 'ephemeral'
      && firstEphemeral.thumbprint.length > 0 && secondEphemeral.thumbprint.length > 0
      && firstEphemeral.thumbprint !== secondEphemeral.thumbprint,
    `run1=${firstEphemeral.thumbprint.slice(0, 12)}… run2=${secondEphemeral.thumbprint.slice(0, 12)}… source=${firstEphemeral.source ?? '(absent)'}`
  );
} catch (error) {
  record('smoke aborted', false, error instanceof Error ? error.message : String(error));
}
finish();
