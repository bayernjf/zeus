#!/usr/bin/env node
// @ts-check
/**
 * E10.4 local capacity baseline harness (PRD E10.4).
 *
 * Drives the *real* runtime stack — Orchestrator -> Dispatcher -> global fetch
 * (undici) -> loopback HTTP — against a farm of mock A2A executors served by one
 * node:http server. Every executor answers tasks/sendSubscribe with an SSE stream
 * and a fixed, configurable think delay, so fan-out width, concurrent intents
 * and latency percentiles are measured end to end without any external deploy.
 *
 * Honest scope: these are mock-executor loopback numbers. They bound the runtime's
 * fan-out/merge/aggregation overhead and Node's client concurrency, not real
 * executor capacity (LLM latency, network RTT, auth). Scenario E measures the
 * E1.5 concurrency gate itself; which executor an overflow branch should be
 * re-routed to remains deferred (#9, gated on >=3 real executors).
 *
 * Usage:
 *   npm run build && node scripts/bench-capacity.mjs           # human table
 *   node scripts/bench-capacity.mjs --json                     # machine JSON
 *   node scripts/bench-capacity.mjs --delay-ms 50 --reps 7
 *   node scripts/bench-capacity.mjs --cap 16                   # one gate level only
 *   node scripts/bench-capacity.mjs --queue                    # queue-limit sweep
 */
import http from 'node:http';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { ExecutorRegistry } from '../dist/registry/registry.js';
import { Dispatcher } from '../dist/dispatch/dispatcher.js';
import { Orchestrator } from '../dist/core/orchestrator/orchestrator.js';
import { ConcurrencyMetrics } from '../dist/core/orchestrator/metrics.js';
import { createHttpServer } from '../dist/http/server.js';
import { Ed25519MemorySigner } from '../dist/registry/signing.js';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
/**
 * @param {string} flag
 * @param {number} fallback
 * @returns {number}
 */
const argNumber = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? Number(args[idx + 1]) : fallback;
};
const delayMs = argNumber('--delay-ms', 50);
const reps = argNumber('--reps', 7);
const FARM_SIZE = argNumber('--farm', 64);
const widths = [1, 2, 4, 8, 16, 32, 64].filter(w => w <= FARM_SIZE);
const concurrencyLevels = [1, 4, 8, 16, 32];
const cancelLevels = [4, 8, 16, 32];
// Scenario E measures the E1.5 concurrency gate. It is opt-in with --cap
// because it adds 4 x 128 branches of load inside the same process as the mock
// farm, and that farm shares one event loop with the runtime: at default reps it
// pushes tail branches past the 20x think-delay timeout. Run `--cap` (or
// `--cap 16`) when you specifically want the gate numbers.
const capRequested = args.includes('--cap');
const capArg = capRequested ? (args[args.indexOf('--cap') + 1] ?? '') : undefined;
const capLevels = capArg
  ? ['0', 'off', 'unlimited', 'inf', 'infinity'].includes(capArg)
    ? [Number.POSITIVE_INFINITY]
    : Number(capArg) > 0
      ? [Number(capArg)]
      : [Number.POSITIVE_INFINITY, 32, 16, 8]
  : [Number.POSITIVE_INFINITY, 32, 16, 8];
const PER_INTENT = 4;
const FACE_TOKEN = 'bench-token';
// Scenario F bounds the wait line, not just the in-flight window: with a fixed
// cap it sweeps branchQueueLimit from 0 (refuse as soon as the cap binds) to
// unbounded, measuring refusals, wait time and tail latency at the same load.
const queueRequested = args.includes('--queue');
const queueCap = argNumber('--queue-cap', 16);
const queueLimits = [0, 8, 16, 32, 64, Number.POSITIVE_INFINITY];
/**
 * Stall guard, not an SLO: a branch that never settles would hang the harness
 * forever, so each one is abandoned after this long. It must stay far above any
 * latency the table reports, otherwise the watchdog becomes the measurement -
 * at 20x a 50ms think delay it tripped on a contiguous tail of branches while
 * the mock farm and the runtime shared one process under load. Reported wall
 * clock and percentiles come from the samples, never from this number.
 */
const BRANCH_WATCHDOG_MS = delayMs * 40;

/**
 * @param {number} n
 * @param {number} [digits]
 * @returns {number}
 */
function round(n, digits = 1) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/**
 * @param {number[]} sorted
 * @param {number} p
 * @returns {number}
 */
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  // nearest-rank
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? 0;
}

/**
 * @param {number[]} samples
 * @returns {{ min: number, p50: number, p95: number, max: number, avg: number }}
 */
function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = sorted.reduce((sum, n) => sum + n, 0) / sorted.length;
  return {
    min: round(sorted[0] ?? 0),
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    max: round(sorted[sorted.length - 1] ?? 0),
    avg: round(avg),
  };
}

/**
 * One node:http server impersonates the whole executor farm under /vN/tasks.
 * options.terminalState:
 *   - 'completed' (default): sendSubscribe ends in a completed task with a verdict.
 *   - 'input-required':      the task settles into a non-terminal suspended state,
 *                            which is what F3 cancelIntent is designed to cancel.
 * The same endpoint also serves JSON-RPC tasks/cancel with a plain JSON response.
 */
/**
 * @param {number} _count
 * @param {number} thinkDelayMs
 * @param {{ terminalState?: string }} [options]
 */
function startMockFarm(_count, thinkDelayMs, options = {}) {
  const terminalState = options.terminalState ?? 'completed';
  let cancelRequests = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') {
      res.statusCode = 404;
      res.end();
      return;
    }
    const match = /^\/v(\d+)\/tasks$/.exec(req.url ?? '');
    if (!match) {
      res.statusCode = 404;
      res.end();
      return;
    }
    let raw = '';
    req.on('data', (/** @type {unknown} */ chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      let rpc;
      try {
        rpc = JSON.parse(raw || '{}');
      } catch {
        res.statusCode = 400;
        res.end();
        return;
      }

      // tasks/cancel: same endpoint, plain JSON-RPC response returning a canceled task.
      if (rpc.method === 'tasks/cancel') {
        cancelRequests += 1;
        const taskId = rpc.params?.id ?? 'unknown';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id ?? 3,
            result: {
              kind: 'task',
              id: taskId,
              contextId: 'ctx',
              status: { state: 'canceled', timestamp: new Date().toISOString() },
            },
          })
        );
        return;
      }

      // tasks/sendSubscribe: an SSE stream with a working frame then a final task.
      const taskId = `task-${match[1]}-${Math.random().toString(36).slice(2, 10)}`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write(
        `data: ${JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          result: { kind: 'status-update', taskId, contextId: 'ctx', status: { state: 'working' }, final: false },
        })}\n\n`
      );
      setTimeout(() => {
        const finalTask =
          terminalState === 'completed'
            ? {
                kind: 'task',
                id: taskId,
                contextId: 'ctx',
                status: { state: 'completed', timestamp: new Date().toISOString() },
                artifacts: [
                  { artifactId: 'a1', name: 'verdict', parts: [{ kind: 'data', data: { stance: 'go' } }] },
                ],
              }
            : {
                kind: 'task',
                id: taskId,
                contextId: 'ctx',
                // a suspended task carries no verdict yet; artifacts is an empty list
                artifacts: [],
                status: { state: terminalState, timestamp: new Date().toISOString() },
              };
        res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: finalTask })}\n\n`);
      }, thinkDelayMs);
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () =>
      resolve({
        server,
        port: /** @type {import('node:net').AddressInfo} */ (server.address()).port,
        getCancelCount: () => cancelRequests,
      })
    );
  });
}

/**
 * @param {number} port
 * @param {number} count
 */
function farmEntries(port, count) {
  const handshake = {
    version: '1',
    swornTo: 'zeus',
    domain: 'bench',
    dataDomains: ['personal'],
    dataPolicy: 'none',
    reportBack: true,
    escalationPolicy: 'auto',
  };
  return Array.from({ length: count }, (_, i) => {
    const name = `executor-${i}`;
    const cardUrl = `http://127.0.0.1:${port}/v${i}/card`;
    const taskUrl = `http://127.0.0.1:${port}/v${i}/tasks`;
    return {
      cardUrl,
      taskUrl,
      registeredAt: new Date().toISOString(),
      revoked: false,
      card: {
        name,
        url: cardUrl,
        skills: [{ id: 'bench', name: 'Bench', description: '', tags: [] }],
        'x-zeus-handshake': handshake,
      },
      handshake,
    };
  });
}

/**
 * @param {any[]} entries
 * @param {any} [options]
 */
function buildRuntime(entries, options = {}) {
  const registry = new ExecutorRegistry();
  registry.importState(entries);
  const metrics = new ConcurrencyMetrics();
  const dispatcher = new Dispatcher(registry.asExecutorLookup(), { audit() {} });
  let intentSeq = 0;
  let runSeq = 0;
  const orchestrator = new Orchestrator(registry.asExecutorLookup(), dispatcher, {
    metrics,
    newIntentId: () => `intent-${++intentSeq}`,
    newRunId: () => `run-${++runSeq}`,
    ...options,
  });
  return { orchestrator, metrics, registry };
}

/** A real H2 operator face (Fastify + bearer auth + JSON) wired to the runtime. */
/**
 * @param {any[]} entries
 */
async function buildFaceRuntime(entries) {
  const { orchestrator, metrics, registry } = buildRuntime(entries);
  const signer = new Ed25519MemorySigner('zeus-rsk-bench');
  const app = await createHttpServer({ registry, signer, internalToken: FACE_TOKEN, orchestrator, metrics });
  return { app, orchestrator, metrics };
}

/**
 * @param {any} app
 */
function listenOnLoopback(app) {
  return new Promise((resolve, reject) => {
    app.listen({ port: 0, host: '127.0.0.1' }, (/** @type {any} */ err) => {
      if (err) return reject(err);
      resolve(app.server);
    });
  });
}

/**
 * @param {string} base
 * @param {string[]} names
 */
async function postIntent(base, names) {
  const response = await fetch(`${base}/api/intents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${FACE_TOKEN}` },
    body: JSON.stringify({
      skill: 'bench',
      dataDomain: 'personal',
      executors: names,
      aggregation: { kind: 'unanimous' },
      branchTimeoutMs: BRANCH_WATCHDOG_MS,
    }),
  });
  if (!response.ok) throw new Error(`face intent HTTP ${response.status}: ${await response.text()}`);
  return response.json();
}

/**
 * @param {number} port
 */
async function benchFanoutWidth(port) {
  /** @type {any[]} */
  const rows = [];
  for (const width of widths) {
    const { orchestrator } = buildRuntime(farmEntries(port, FARM_SIZE));
    const names = Array.from({ length: width }, (_, i) => `executor-${i}`);
    /** @type {number[]} */
    const samples = [];
    for (let r = 0; r < reps; r++) {
      const t0 = performance.now();
      const result = await orchestrator.fanOut({
        skill: 'bench',
        executors: names,
        params: {},
        dataDomain: 'personal',
        aggregation: { kind: 'unanimous' },
        branchTimeoutMs: BRANCH_WATCHDOG_MS,
      });
      samples.push(performance.now() - t0);
      if (result.status !== 'completed') {
        const bad = result.branches.filter((/** @type {any} */ b) => !b.ok)
          .map((/** @type {any} */ b) => `${b.executor}:${b.timedOut ? 'timeout' : (b.reason ?? 'failed')}`);
        throw new Error(`width ${width}: expected completed, got ${result.status}; branches: ${bad.join(', ') || 'none'}`);
      }
    }
    const s = stats(samples);
    rows.push({
      width,
      ...s,
      parallelEfficiency: round(delayMs / s.p50, 2), // 1.0 = perfectly parallel (wall ~= one executor)
    });
  }
  return rows;
}

/**
 * Drive `intents` simultaneous intents of PER_INTENT branches each through one
 * orchestrator, and report wall clock and per-intent latency. Queue depth is
 * only sampled when asked for: it is zero without a cap, and polling is extra
 * work inside the window being measured.
 */
/**
 * @param {any} orchestrator
 * @param {any} metrics
 * @param {number} intents
 * @param {{ sampleQueue?: boolean, label?: string, allowRefusals?: boolean }} [options]
 */
async function runConcurrentIntents(orchestrator, metrics, intents, options = {}) {
  /** @type {number[]} */
  const latencies = [];
  let peakQueueDepth = 0;
  const sampler = options.sampleQueue
    ? setInterval(() => {
        const depth = metrics.queueDepthNow();
        if (depth > peakQueueDepth) peakQueueDepth = depth;
      }, 5)
    : null;
  const t0 = performance.now();
  try {
    await Promise.all(
      Array.from({ length: intents }, async (_, c) => {
        // Spread intents across the farm; executors may be reused, like real life.
        const names = Array.from({ length: PER_INTENT }, (_, k) => `executor-${(c * PER_INTENT + k) % FARM_SIZE}`);
        const start = performance.now();
        const result = await orchestrator.fanOut({
          skill: 'bench',
          executors: names,
          params: {},
          dataDomain: 'personal',
          aggregation: { kind: 'unanimous' },
          branchTimeoutMs: BRANCH_WATCHDOG_MS,
        });
        latencies.push(performance.now() - start);
        // Scenario F deliberately overruns the queue limit; refusals are the
        // measurement there, so only scenarios that expect none throw.
        if (result.status !== 'completed' && !options.allowRefusals) {
          const label = options.label ?? `concurrency ${intents}`;
          const bad = result.branches.filter((/** @type {any} */ b) => !b.ok)
            .map((/** @type {any} */ b) => `${b.executor}:${b.timedOut ? 'timeout' : (b.reason ?? 'failed')}`);
          throw new Error(`${label}: expected completed, got ${result.status}; ${bad.length} bad branch(es): ${bad.slice(0, 6).join(', ') || 'none'}`);
        }
      }),
    );
  } finally {
    if (sampler) clearInterval(sampler);
  }
  return { latencies, wallMs: performance.now() - t0, peakQueueDepth, snapshot: metrics.snapshot() };
}

/**
 * @param {number} port
 */
async function benchConcurrentIntents(port) {
  /** @type {any[]} */
  const rows = [];
  for (const concurrency of concurrencyLevels) {
    const { orchestrator, metrics } = buildRuntime(farmEntries(port, FARM_SIZE));
    const { latencies, wallMs, snapshot } = await runConcurrentIntents(orchestrator, metrics, concurrency);
    rows.push({
      concurrentIntents: concurrency,
      branchesPerIntent: PER_INTENT,
      totalBranches: concurrency * PER_INTENT,
      wallMs: round(wallMs),
      intentsPerSecond: round((concurrency / wallMs) * 1000, 2),
      latency: stats(latencies),
      maxInFlightBranches: snapshot.maxInFlight,
      finishedBranches: snapshot.finished,
    });
  }
  return rows;
}

/**
 * Scenario E: the E1.5 concurrency gate under scenario B's heaviest load
 * (32 intents x 4 branches = 128 branches), run behind decreasing caps. This is
 * where the cost of bounding in-flight work gets measured rather than assumed:
 * wall clock and per-intent tail latency are compared against the uncapped run,
 * and the gate itself is checked (in-flight never exceeded the cap, nothing
 * lost, nothing refused while the wait line was unbounded).
 */
/**
 * @param {number} port
 */
async function benchConcurrencyCap(port) {
  const intents = concurrencyLevels[concurrencyLevels.length - 1] ?? 1;
  const totalBranches = intents * PER_INTENT;
  /** @type {any[]} */
  const rows = [];
  for (const cap of capLevels) {
    const { orchestrator, metrics } = buildRuntime(farmEntries(port, FARM_SIZE), {
      ...(Number.isFinite(cap) ? { maxConcurrentBranches: cap } : {}),
    });
    const { latencies, wallMs, peakQueueDepth, snapshot } = await runConcurrentIntents(
      orchestrator, metrics, intents,
      { sampleQueue: true, label: `scenario E cap ${Number.isFinite(cap) ? cap : 'unbounded'}` },
    );
    const bound = Number.isFinite(cap) ? cap : totalBranches;
    if (snapshot.maxInFlight > bound) {
      throw new Error(`cap ${cap}: observed ${snapshot.maxInFlight} in flight, above the bound ${bound}`);
    }
    if (snapshot.finished !== totalBranches) {
      throw new Error(`cap ${cap}: finished ${snapshot.finished} of ${totalBranches} branches`);
    }
    if (snapshot.failed !== 0) {
      throw new Error(`cap ${cap}: ${snapshot.failed} branches failed under an unbounded wait line`);
    }
    rows.push({
      cap: Number.isFinite(cap) ? cap : 'unbounded',
      totalBranches,
      wallMs: round(wallMs),
      throughputBranchesPerSecond: round((totalBranches / wallMs) * 1000, 1),
      latency: stats(latencies),
      maxInFlightBranches: snapshot.maxInFlight,
      peakQueueDepth,
      failedBranches: snapshot.failed,
    });
  }
  return rows;
}

/**
 * Scenario F: what the wait line does to the same 128-branch burst. With the
 * cap fixed, sweep `branchQueueLimit` from 0 (refuse as soon as the cap binds)
 * to unbounded. This is the observation scenario E could not provide: E keeps
 * `failedBranches` at zero because the wait line is unbounded, so it measures
 * delay but never rejection. Refusals, queue wait and peak line are read from
 * the metrics surface added for this calibration.
 */
/**
 * @param {number} port
 */
async function benchQueueLimit(port) {
  const intents = concurrencyLevels[concurrencyLevels.length - 1] ?? 1;
  const totalBranches = intents * PER_INTENT;
  /** @type {any[]} */
  const rows = [];
  for (const queueLimit of queueLimits) {
    const { orchestrator, metrics } = buildRuntime(farmEntries(port, FARM_SIZE), {
      maxConcurrentBranches: queueCap,
      ...(Number.isFinite(queueLimit) ? { branchQueueLimit: queueLimit } : {}),
    });
    const { latencies, wallMs, peakQueueDepth, snapshot } = await runConcurrentIntents(
      orchestrator, metrics, intents,
      { sampleQueue: true, allowRefusals: true, label: `scenario F queue ${queueLimit}` },
    );
    if (snapshot.maxInFlight > queueCap) {
      throw new Error(`queue ${queueLimit}: observed ${snapshot.maxInFlight} in flight, above cap ${queueCap}`);
    }
    if (snapshot.finished + snapshot.refused !== totalBranches) {
      throw new Error(
        `queue ${queueLimit}: ${snapshot.finished} finished + ${snapshot.refused} refused != ${totalBranches} branches`,
      );
    }
    if (Number.isFinite(queueLimit)) {
      const expectedRefused = totalBranches - queueCap - queueLimit;
      if (snapshot.refused !== expectedRefused) {
        throw new Error(
          `queue ${queueLimit}: refused ${snapshot.refused}, expected ${expectedRefused} ` +
          `(${totalBranches} branches - ${queueCap} running - ${queueLimit} queued)`,
        );
      }
    } else if (snapshot.refused !== 0) {
      throw new Error(`unbounded queue refused ${snapshot.refused} branches`);
    }
    rows.push({
      queueLimit: Number.isFinite(queueLimit) ? queueLimit : 'unbounded',
      cap: queueCap,
      totalBranches,
      completedBranches: snapshot.completed,
      refusedBranches: snapshot.refused,
      wallMs: round(wallMs),
      throughputBranchesPerSecond: round((snapshot.finished / wallMs) * 1000, 1),
      latency: stats(latencies),
      queueWait: snapshot.queueWait
        ? { p50: round(snapshot.queueWait.p50Ms), p95: round(snapshot.queueWait.p95Ms), max: round(snapshot.queueWait.maxMs) }
        : null,
      maxInFlightBranches: snapshot.maxInFlight,
      peakQueueDepth,
      queuedPeak: snapshot.queuedPeak,
    });
  }
  return rows;
}

/**
 * Scenario C: throughput through the real H2 operator face. Each intent goes over
 * loopback TCP — bearer auth, Fastify routing, JSON parse/serialize — then into
 * the same Orchestrator -> Dispatcher -> mock farm stack as scenario B. The gap
 * between B and C is the HTTP face overhead. A fresh face (and listener) is used
 * per concurrency level for metric isolation.
 */
/**
 * @param {number} port
 */
async function benchHttpFace(port) {
  /** @type {any[]} */
  const rows = [];
  for (const concurrency of concurrencyLevels) {
    const { app } = await buildFaceRuntime(farmEntries(port, FARM_SIZE));
    const server = await listenOnLoopback(app);
    const base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    try {
      // warm up the listener, undici pool and JSON paths (not measured)
      await postIntent(base, ['executor-0', 'executor-1', 'executor-2', 'executor-3']);

      /** @type {number[]} */
      const latencies = [];
      const t0 = performance.now();
      await Promise.all(
        Array.from({ length: concurrency }, async (_, c) => {
          const names = Array.from({ length: PER_INTENT }, (_, k) => `executor-${(c * PER_INTENT + k) % FARM_SIZE}`);
          const start = performance.now();
          const result = await postIntent(base, names);
          latencies.push(performance.now() - start);
          if (result.status !== 'completed') {
            throw new Error(`face concurrency ${concurrency}: expected completed, got ${result.status}`);
          }
        })
      );
      const wallMs = performance.now() - t0;
      rows.push({
        concurrentIntents: concurrency,
        branchesPerIntent: PER_INTENT,
        totalBranches: concurrency * PER_INTENT,
        wallMs: round(wallMs),
        intentsPerSecond: round((concurrency / wallMs) * 1000, 2),
        latency: stats(latencies),
      });
    } finally {
      // app.close() also closes the loopback listener returned by listen()
      await app.close();
    }
  }
  return rows;
}

/**
 * Scenario D: high-concurrency cancellation propagation. Executors settle tasks
 * into the non-terminal input-required state (a task parked waiting on input).
 * After many intents are suspended, cancelIntent fans JSON-RPC tasks/cancel out
 * to every non-terminal branch. We assert every branch is canceled exactly once
 * and measure cancellation throughput/wall time against a farm that acks cancels
 * immediately. Uses its own short-think, input-required farm.
 */
async function benchCancellation() {
  const { server, port, getCancelCount } = await startMockFarm(FARM_SIZE, 5, {
    terminalState: 'input-required',
  });
  /** @type {any[]} */
  const rows = [];
  try {
    for (const intents of cancelLevels) {
      const { orchestrator } = buildRuntime(farmEntries(port, FARM_SIZE));
      /** @type {string[]} */
      const intentIds = [];
      await Promise.all(
        Array.from({ length: intents }, async (_, c) => {
          const id = `cancel-intent-${intents}-${c}`;
          const names = Array.from({ length: PER_INTENT }, (_, k) => `executor-${(c * PER_INTENT + k) % FARM_SIZE}`);
          const result = await orchestrator.fanOut({
            intentId: id,
            skill: 'bench',
            executors: names,
            params: {},
            dataDomain: 'personal',
            aggregation: { kind: 'unanimous' },
            branchTimeoutMs: 5000,
          });
          if (!result.branches.every((/** @type {any} */ branch) => branch.ok && branch.state === 'input-required')) {
            throw new Error(
              `cancel bench level ${intents}: expected all branches input-required, got ${JSON.stringify(
                result.branches.map((/** @type {any} */ branch) => branch.state)
              )}`
            );
          }
          intentIds.push(id);
        })
      );

      const t0 = performance.now();
      const cancellations = await Promise.all(intentIds.map(id => orchestrator.cancelIntent(id)));
      const wallMs = performance.now() - t0;

      const totalCancelled = cancellations.reduce((n, c) => n + c.results.length, 0);
      const allCanceled = cancellations.every(c => c.results.every(r => r.canceled));
      if (!allCanceled || totalCancelled !== intents * PER_INTENT) {
        throw new Error(
          `cancel bench level ${intents}: expected ${intents * PER_INTENT} cancellations, got ${totalCancelled}`
        );
      }
      rows.push({
        suspendedIntents: intents,
        branchesPerIntent: PER_INTENT,
        totalCancelled,
        wallMs: round(wallMs),
        cancelsPerSecond: round((totalCancelled / wallMs) * 1000, 2),
      });
    }
    const expectedCancels = rows.reduce((n, r) => n + r.totalCancelled, 0);
    if (getCancelCount() !== expectedCancels) {
      throw new Error(
        `cancel bench: mock farm observed ${getCancelCount()} tasks/cancel requests, expected ${expectedCancels}`
      );
    }
    return { rows, cancelRequestsObserved: getCancelCount() };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

/**
 * @param {string} title
 * @param {any[]} rows
 * @param {Array<{ label: string, width: number, get: (row: any) => any }>} columns
 */
function printTable(title, rows, columns) {
  console.log(`\n${title}`);
  const header = columns.map(c => c.label.padEnd(c.width)).join('');
  console.log(header);
  console.log('-'.repeat(header.length));
  for (const row of rows) {
    console.log(columns.map(c => String(c.get(row)).padEnd(c.width)).join(''));
  }
}

async function main() {
  const { server, port } = await startMockFarm(FARM_SIZE, delayMs);
  try {
    const environment = {
      node: process.version,
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      cpus: os.cpus().length,
      model: os.cpus()[0]?.model ?? 'unknown',
      thinkDelayMs: delayMs,
      reps,
      farmSize: FARM_SIZE,
      measuredAt: new Date().toISOString(),
    };

    // Warm up undici connection pool and V8 JIT paths; not measured.
    {
      const { orchestrator } = buildRuntime(farmEntries(port, FARM_SIZE));
      const warm = await orchestrator.fanOut({
        skill: 'bench',
        executors: ['executor-0', 'executor-1', 'executor-2', 'executor-3'],
        params: {},
        dataDomain: 'personal',
        aggregation: { kind: 'unanimous' },
        branchTimeoutMs: BRANCH_WATCHDOG_MS,
      });
      if (warm.status !== 'completed') throw new Error('warm-up fan-out failed');
    }

    const fanoutWidth = await benchFanoutWidth(port);
    const concurrentIntents = await benchConcurrentIntents(port);
    const concurrencyCap = capRequested ? await benchConcurrencyCap(port) : [];
    const queueSweep = queueRequested ? await benchQueueLimit(port) : [];
    const httpFace = await benchHttpFace(port);
    const cancellation = await benchCancellation();
    const report = {
      environment,
      fanoutWidth,
      concurrentIntents,
      concurrencyCap,
      queueSweep,
      httpFace,
      cancellation: cancellation.rows,
      cancelRequestsObserved: cancellation.cancelRequestsObserved,
    };

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log('Zeus E10.4 local capacity baseline (mock executors, loopback HTTP)');
    console.log(`node ${environment.node} | ${environment.platform} | ${environment.cpus} CPUs | think delay ${delayMs}ms | ${reps} reps | farm ${FARM_SIZE}`);
    printTable(
      'A. Single-intent fan-out width (wall should stay ~= one executor think delay)',
      fanoutWidth,
      [
        { label: 'width', width: 8, get: r => r.width },
        { label: 'p50 ms', width: 10, get: r => r.p50 },
        { label: 'p95 ms', width: 10, get: r => r.p95 },
        { label: 'max ms', width: 10, get: r => r.max },
        { label: 'parallel eff.', width: 14, get: r => r.parallelEfficiency },
      ],
    );
    printTable(
      `B. Concurrent intents (${PER_INTENT} branches each, ${delayMs}ms think per branch)`,
      concurrentIntents,
      [
        { label: 'intents', width: 9, get: r => r.concurrentIntents },
        { label: 'branches', width: 10, get: r => r.totalBranches },
        { label: 'wall ms', width: 10, get: r => r.wallMs },
        { label: 'intents/s', width: 11, get: r => r.intentsPerSecond },
        { label: 'lat p50', width: 10, get: r => r.latency.p50 },
        { label: 'lat p95', width: 10, get: r => r.latency.p95 },
        { label: 'max in-flight', width: 14, get: r => r.maxInFlightBranches },
      ],
    );
    if (concurrencyCap.length > 0) {
      printTable(
        `E. Concurrency gate (same 128-branch load as B, behind decreasing maxConcurrentBranches caps, ${delayMs}ms think)`,
        concurrencyCap,
        [
          { label: 'cap', width: 11, get: r => r.cap },
          { label: 'wall ms', width: 10, get: r => r.wallMs },
          { label: 'br/s', width: 9, get: r => r.throughputBranchesPerSecond },
          { label: 'lat p50', width: 10, get: r => r.latency.p50 },
          { label: 'lat p95', width: 10, get: r => r.latency.p95 },
          { label: 'max inflight', width: 13, get: r => r.maxInFlightBranches },
          { label: 'peak queue', width: 12, get: r => r.peakQueueDepth },
        ],
      );
    }
    if (queueSweep.length > 0) {
      printTable(
        `F. Queue limit (cap ${queueCap}, ${queueSweep[0]?.totalBranches ?? 0}-branch burst, ${delayMs}ms think)`,
        queueSweep,
        [
          { label: 'queue', width: 11, get: r => r.queueLimit },
          { label: 'wall ms', width: 10, get: r => r.wallMs },
          { label: 'br/s', width: 9, get: r => r.throughputBranchesPerSecond },
          { label: 'refused', width: 10, get: r => r.refusedBranches },
          { label: 'lat p95', width: 10, get: r => r.latency.p95 },
          { label: 'wait p50', width: 11, get: r => (r.queueWait ? r.queueWait.p50 : '-') },
          { label: 'wait p95', width: 11, get: r => (r.queueWait ? r.queueWait.p95 : '-') },
          { label: 'max inflight', width: 14, get: r => r.maxInFlightBranches },
          { label: 'peak queue', width: 12, get: r => r.peakQueueDepth },
        ],
      );
    }
    printTable(
      `C. H2 operator-face throughput (real loopback HTTP + bearer + JSON, ${PER_INTENT} branches/intent, ${delayMs}ms think)`,
      httpFace,
      [
        { label: 'intents', width: 9, get: r => r.concurrentIntents },
        { label: 'branches', width: 10, get: r => r.totalBranches },
        { label: 'wall ms', width: 10, get: r => r.wallMs },
        { label: 'intents/s', width: 11, get: r => r.intentsPerSecond },
        { label: 'lat p50', width: 10, get: r => r.latency.p50 },
        { label: 'lat p95', width: 10, get: r => r.latency.p95 },
      ],
    );
    printTable(
      `D. Cancellation propagation (suspended input-required intents, ${PER_INTENT} branches/intent, cancel acks immediate)`,
      cancellation.rows,
      [
        { label: 'intents', width: 9, get: r => r.suspendedIntents },
        { label: 'cancels', width: 10, get: r => r.totalCancelled },
        { label: 'wall ms', width: 10, get: r => r.wallMs },
        { label: 'cancels/s', width: 11, get: r => r.cancelsPerSecond },
      ],
    );
    console.log(`\nCancel requests observed at mock farm: ${cancellation.cancelRequestsObserved}`);
    console.log('\nNote: mock loopback baseline bounds runtime overhead, not real-executor (LLM/network) capacity.');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch((/** @type {unknown} */ error) => {
  console.error(error);
  process.exitCode = 1;
});
