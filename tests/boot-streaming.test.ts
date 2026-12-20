import { describe, expect, it } from 'vitest';
import { bootRuntime } from '../src/state/boot.js';
import type { ProgressEvent } from '../src/core/orchestrator/progress.js';

/**
 * S15 V2 (design-streaming §5): in a booted runtime a working frame carrying an
 * incremental payload surfaces as a `branch-delta` progress event (preview-only,
 * never a conclusion), and each settled branch reports the partially-ready
 * count. An execution agent that does not stream increments keeps the historical
 * one-shot-at-settlement behavior — no delta, no new event type.
 */

function cardFor(name: string) {
  return {
    name,
    url: `http://127.0.0.1/${name}/api/a2a/tasks`,
    version: '0.1.0',
    provider: { organization: 'bayjf', url: 'http://bayjf.test' },
    capabilities: { streaming: true, pushNotifications: false, stateTransitionHistory: true },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [{ id: 'review', name: 'Review', description: '', tags: [] }],
    authentication: { schemes: ['bearer'] },
    preferredTransport: 'JSONRPC',
    'x-zeus-handshake': {
      version: '1', swornTo: 'zeus', domain: 'test-domain',
      dataDomains: ['personal'], dataPolicy: 'read-task-scope',
      reportBack: true, escalationPolicy: 'on-failure',
    },
  };
}

/**
 * A two-executor fixture: alpha streams incremental working frames, beta does not
 * (the compatibility case). Working frames carry an optional `data` payload
 * whose string form is surfaced as the preview.
 */
function streamingFetch(): { fetchImpl: typeof fetch; streamed: string[] } {
  const streamed: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const name = url.split('/')[3]!;
    if (url.includes('/api/a2a/agent-card')) {
      return new Response(JSON.stringify(cardFor(name)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const body = JSON.parse(String(init?.body)) as { params?: { message?: { parts?: unknown[] } } };
    const taskId = `${name}-task`;
    const frames: string[] = [];
    if (name === 'alpha') {
      // Two increments plus the final snapshot.
      frames.push(
        `data: ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: { kind: 'status-update', taskId, contextId: 'ctx', status: { state: 'working', data: 'drafting…' }, final: false } })}\n\n`,
        `data: ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: { kind: 'status-update', taskId, contextId: 'ctx', status: { state: 'working', data: { preview: 'weighing options…' } }, final: false } })}\n\n`,
      );
    }
    const task = {
      kind: 'task',
      id: taskId,
      contextId: 'ctx',
      status: { state: 'completed' },
      artifacts: [{ artifactId: 'a', name: 'verdict', parts: [{ kind: 'data', data: { stance: 'approve' } }] }],
    };
    frames.push(`data: ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: task })}\n\n`);
    void body;
    return new Response(frames.join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }) as typeof fetch;
  return { fetchImpl, streamed };
}

const ALPHA_SEED = 'http://127.0.0.1/alpha/api/a2a/agent-card';
const BETA_SEED = 'http://127.0.0.1/beta/api/a2a/agent-card';

describe('S15 V2 working-frame increments in a booted runtime', () => {
  it('publishes branch-delta previews and keeps them out of the settled result', async () => {
    const { fetchImpl } = streamingFetch();
    const runtime = await bootRuntime({ fetchImpl, executorSeeds: [ALPHA_SEED, BETA_SEED] });
    const events: ProgressEvent[] = [];
    runtime.progressHub.subscribe('intent-1', event => events.push(event));

    const result = await runtime.orchestrator.fanOut({
      intentId: 'intent-1',
      skill: 'review',
      params: { message: 'review this' },
      dataDomain: 'personal',
      executors: ['alpha', 'beta'],
    });

    // Alpha streamed two increments; beta none.
    const deltas = events.filter(e => e.type === 'branch-delta');
    expect(deltas).toHaveLength(2);
    expect(deltas.map(d => (d.type === 'branch-delta' ? d.executor : ''))).toEqual(['alpha', 'alpha']);
    expect(deltas.map(d => (d.type === 'branch-delta' ? d.seq : 0))).toEqual([1, 2]);
    // String payload and { preview } payload both surface; a seq-less frame's
    // preview is the increment's own content.
    expect(deltas[0]!.type === 'branch-delta' && deltas[0]!.preview).toBe('drafting…');
    expect(deltas[1]!.type === 'branch-delta' && deltas[1]!.preview).toBe('weighing options…');
    // The branch lineage is attached (client sees no executor; the dispatcher adds it).
    for (const d of deltas) {
      expect(d.type === 'branch-delta' && d.runId).toContain('alpha');
    }

    // Previews never reach a conclusion: the aggregated decision, the position
    // map and the artifacts consumed by aggregation are composed only from
    // final tasks. The branch's `events`/`stream` rows keep the raw inbound
    // frames (the existing dispatch record), but no decision path reads them.
    expect(JSON.stringify(result.decision)).not.toContain('drafting…');
    expect(JSON.stringify(result.decision)).not.toContain('weighing options…');
    expect(JSON.stringify(result.positions)).not.toContain('drafting…');
    expect(result.branches.every(b => b.ok)).toBe(true);
    // The majority conclusion comes from the final artifacts — alpha's two
    // working previews changed nothing in the verdict.
    expect(result.decision.conclusion).toBe('approve');
    expect(result.decision.margin).toEqual({ winner: 'approve', winnerCount: 2, total: 2 });
  });

  it('reports the partially-ready count as branches settle', async () => {
    const { fetchImpl } = streamingFetch();
    const runtime = await bootRuntime({ fetchImpl, executorSeeds: [ALPHA_SEED, BETA_SEED] });
    const partials: Array<{ settledCount: number; totalCount: number }> = [];
    runtime.progressHub.subscribe('intent-2', event => {
      if (event.type === 'intent-partial') {
        partials.push({ settledCount: event.settledCount, totalCount: event.totalCount });
      }
    });

    await runtime.orchestrator.fanOut({
      intentId: 'intent-2',
      skill: 'review',
      params: { message: 'review this' },
      dataDomain: 'personal',
      executors: ['alpha', 'beta'],
    });

    // Two branches, two settlement reports; the total is exact, the count climbs.
    expect(partials).toHaveLength(2);
    expect(partials.map(p => p.totalCount)).toEqual([2, 2]);
    expect(partials.map(p => p.settledCount).sort()).toEqual([1, 2]);
  });

  it('keeps agents without increments on the one-shot-at-settlement path', async () => {
    const { fetchImpl } = streamingFetch();
    const runtime = await bootRuntime({ fetchImpl, executorSeeds: [BETA_SEED] });
    const deltas: string[] = [];
    runtime.progressHub.subscribe('intent-3', event => {
      if (event.type === 'branch-delta') deltas.push(event.preview);
    });

    await runtime.orchestrator.fanOut({
      intentId: 'intent-3',
      skill: 'review',
      params: { message: 'review this' },
      dataDomain: 'personal',
      executors: ['beta'],
    });

    expect(deltas).toHaveLength(0);
  });

  it('publishes the agent-reported task state on the spine even for a branch that is not ok', async () => {
    // `outcome` is the dispatch category, so a executor that says "my task failed"
    // and a branch whose transport never completed both settle as `failed`. A
    // subscriber that only sees the event spine must still be able to tell them
    // apart (design-streaming 3.3; the conflation class audit C-28 closed for
    // cancels). Before this, `state` was withheld on the !ok paths.
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      const name = url.split('/')[3]!;
      if (url.includes('/api/a2a/agent-card')) {
        return new Response(JSON.stringify(cardFor(name)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (name === 'offline') throw new Error('connection refused');
      return new Response(
        `data: ${JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          result: { kind: 'task', id: 'broken-task', contextId: 'ctx', status: { state: 'failed' }, artifacts: [] },
        })}\n\n`,
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );
    }) as typeof fetch;

    const runtime = await bootRuntime({
      fetchImpl,
      executorSeeds: ['http://127.0.0.1/broken/api/a2a/agent-card', 'http://127.0.0.1/offline/api/a2a/agent-card'],
    });
    const ended: Array<Extract<ProgressEvent, { type: 'branch-ended' }>> = [];
    runtime.progressHub.subscribe('intent-4', event => {
      if (event.type === 'branch-ended') ended.push(event);
    });

    await runtime.orchestrator.fanOut({
      intentId: 'intent-4',
      skill: 'review',
      params: { message: 'review this' },
      dataDomain: 'personal',
      executors: ['broken', 'offline'],
    });

    expect(ended).toHaveLength(2);
    const byExecutor = Object.fromEntries(ended.map(e => [e.executor, e]));
    // Same category, different fact: the agent reported a failed task.
    expect(byExecutor.broken!.outcome).toBe('failed');
    expect(byExecutor.broken!.state).toBe('failed');
    // And this one never reached a task at all, so there is no state to carry.
    expect(byExecutor.offline!.outcome).toBe('failed');
    expect(byExecutor.offline!.state).toBeUndefined();
    // The positive control: without `state` these two lines are identical, which
    // is exactly the reading this change removes.
    expect(byExecutor.broken!.outcome).toBe(byExecutor.offline!.outcome);
  });
});
