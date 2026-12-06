import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resolveDecisionConfigWithHub } from '../src/state/boot.js';
import {
  createHubDecisionBackend,
  type HubTestPort,
} from '../src/decision/hub-backend.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import type { CatalogResponse, ProjectedModel } from '@model-hub/model-kit';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'zeus-hub-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function projected(
  alias: string,
  model: string,
  baseUrl: string,
): ProjectedModel {
  return {
    assignment_id: `asn_${alias}`,
    alias,
    role: 'primary',
    modalities: ['text'],
    provider: 'ark-plan',
    model,
    litellm_id: null,
    display_name: model,
    protocol: 'openai-compatible',
    base_url: baseUrl,
    api_key: `key-${alias}`,
    endpoints: { chat: '/chat/completions' },
    adapter: null,
    context_window: 1000,
    supports_json: true,
    supports_stream: true,
    daily_budget_micros: null,
    pricing: {
      input_usd_per_million: 1,
      output_usd_per_million: 2,
    },
  };
}

const catalog: CatalogResponse = {
  project: 'zeus',
  revision: 3,
  fetched_at: '2026-10-28T00:00:00Z',
  models: [
    projected('noul', 'model-noul', 'https://noul.test/v1'),
    projected('choice', 'model-choice', 'https://choice.test/v1'),
    projected('score', 'model-score', 'https://score.test/v1'),
  ],
};

// Record which model each provider call used; optionally capture the usage
// reports the backend fires at the hub in the background.
function routingFetch(
  calls: Array<{ model: string }>,
  usageReports?: Array<Record<string, unknown>>,
): typeof fetch {
  const answerFor = (model: string) => {
    if (model === 'model-noul') {
      return { probability: 0.7, confidence: 0.8 };
    }
    if (model === 'model-choice') {
      return { choice: 'x', probabilities: { x: 1 }, confidence: 0.9 };
    }
    return { score: 50, distribution: {}, confidence: 0.9 };
  };

  return (async (input, init) => {
    const url = String(input);
    if (url.includes('/pub/v1/models')) {
      return new Response(JSON.stringify(catalog), { status: 200 });
    }
    if (url.includes('/pub/v1/usage/summary')) {
      // model-kit v0.2.0 polls the budget readout (GET, no body) on the same
      // cadence as the catalog; an empty summary governs nothing.
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    }
    if (url.includes('/pub/v1/usage')) {
      if (usageReports) {
        usageReports.push(JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>);
      }
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse((init?.body as string) ?? '{}') as {
      model: string;
    };
    calls.push({ model: body.model });
    return new Response(
      JSON.stringify({
        choices: [
          { message: { content: JSON.stringify(answerFor(body.model)) } },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 3 },
      }),
      { status: 200 },
    );
  });
}

describe('createHubDecisionBackend', () => {
  it('routes each primitive to its alias model', async () => {
    const calls: Array<{ model: string }> = [];
    const fetchImpl = routingFetch(calls);
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
    });

    await backend.noul({
      state: {},
      instructions: '',
      runId: 'r1',
      dataDomain: 'personal',
      question: 'q',
    });
    await backend.choice({
      state: {},
      instructions: '',
      runId: 'r2',
      dataDomain: 'personal',
      question: 'q',
      options: ['x'],
    });
    await backend.score({
      state: {},
      instructions: '',
      runId: 'r3',
      dataDomain: 'personal',
      question: 'q',
      levels: ['low'],
    });

    expect(calls.map((c) => c.model)).toEqual([
      'model-noul',
      'model-choice',
      'model-score',
    ]);
  });

  it('reports usage to the hub after each decision call', async () => {
    const calls: Array<{ model: string }> = [];
    const reports: Array<Record<string, unknown>> = [];
    const fetchImpl = routingFetch(calls, reports);
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
    });

    await backend.noul({
      state: {},
      instructions: '',
      runId: 'r1',
      dataDomain: 'personal',
      question: 'q',
    });
    // The report is fired in the background; flush the task queue.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      project: 'zeus',
      // TracePort v1 §6 D-7: the feature names the primitive behind the call.
      feature: 'decision:noul',
      billing_source: 'builtin',
      provider: 'ark-plan',
      model: 'model-noul',
      assignment_id: 'asn_noul',
      input_tokens: 5,
      output_tokens: 3,
      http_status: 200,
      cached: false,
    });
    expect((reports[0]?.ts as string).length).toBeGreaterThan(0);
  });

  it('forwards org usage dimensions declared on the request (M3 F3.2)', async () => {
    const calls: Array<{ model: string }> = [];
    const reports: Array<Record<string, unknown>> = [];
    const fetchImpl = routingFetch(calls, reports);
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
    });

    await backend.choice({
      state: {},
      instructions: '',
      runId: 'r-org',
      dataDomain: 'personal',
      question: 'q',
      options: ['x', 'y'],
      usageDimensions: {
        positionId: 'pos_01',
        departmentId: 'dep_01',
        taskId: 'task_01',
      },
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      position_id: 'pos_01',
      department_id: 'dep_01',
      task_id: 'task_01',
    });
  });

  it('omits org dimensions entirely when the request declares none (M3 F3.2)', async () => {
    const calls: Array<{ model: string }> = [];
    const reports: Array<Record<string, unknown>> = [];
    const fetchImpl = routingFetch(calls, reports);
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
    });

    await backend.noul({
      state: {},
      instructions: '',
      runId: 'r-org-none',
      dataDomain: 'personal',
      question: 'q',
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(reports).toHaveLength(1);
    expect(reports[0]).not.toHaveProperty('position_id');
    expect(reports[0]).not.toHaveProperty('department_id');
    expect(reports[0]).not.toHaveProperty('task_id');
  });

  it('reports reasoning and cache-read tokens when the provider provides them', async () => {
    const calls: Array<{ model: string }> = [];
    const reports: Array<Record<string, unknown>> = [];
    const raw = routingFetch(calls, reports);
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await raw(input, init);
      const url = String(input);
      if (url.includes('/chat/completions')) {
        const body = (await response.json()) as Record<string, unknown>;
        body.usage = {
          prompt_tokens: 5,
          completion_tokens: 3,
          prompt_tokens_details: { cached_tokens: 2 },
          completion_tokens_details: { reasoning_tokens: 1 },
        };
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return response;
    }) as typeof fetch;
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
    });

    await backend.noul({
      state: {},
      instructions: '',
      runId: 'r1',
      dataDomain: 'personal',
      question: 'q',
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      feature: 'decision:noul',
      input_tokens: 5,
      output_tokens: 3,
      cache_read_tokens: 2,
      reasoning_tokens: 1,
    });
  });

  it('surfaces usage HTTP failures through the observer without breaking the decision', async () => {
    const calls: Array<{ model: string }> = [];
    const raw = routingFetch(calls);
    const failures: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/pub/v1/usage')) {
        return new Response(null, { status: 500 });
      }
      return raw(input, init);
    }) as typeof fetch;
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
      onUsageReportFailed: reason => failures.push(reason),
    });

    const result = await backend.noul({
      state: {},
      instructions: '',
      runId: 'r1',
      dataDomain: 'personal',
      question: 'q',
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(result.probability).toBe(0.7);
    expect(failures).toEqual(['usage report failed: HTTP 500']);
  });

  it('surfaces usage transport failures through the observer without breaking the decision', async () => {
    const calls: Array<{ model: string }> = [];
    const raw = routingFetch(calls);
    const failures: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/pub/v1/usage')) {
        throw new Error('hub down');
      }
      return raw(input, init);
    }) as typeof fetch;
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
      onUsageReportFailed: reason => failures.push(reason),
    });

    const result = await backend.noul({
      state: {},
      instructions: '',
      runId: 'r1',
      dataDomain: 'personal',
      question: 'q',
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(result.probability).toBe(0.7);
    expect(failures).toEqual(['hub down']);
  });

  it('still decides when the hub usage endpoint is unreachable', async () => {
    const calls: Array<{ model: string }> = [];
    const raw = routingFetch(calls);
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/pub/v1/usage')) {
        throw new Error('hub down');
      }
      return raw(input, init);
    }) as typeof fetch;
    const { backend } = await createHubDecisionBackend({
      hubUrl: 'https://hub.local',
      token: 'tok',
      cachePath: join(dir, 'cache.json'),
      fetchImpl,
    });

    const result = await backend.noul({
      state: {},
      instructions: '',
      runId: 'r1',
      dataDomain: 'personal',
      question: 'q',
    });
    expect(result.probability).toBe(0.7);
  });
});

describe('resolveDecisionConfigWithHub', () => {
  it('uses the hub backend when configured', async () => {
    const cfg = await resolveDecisionConfigWithHub(
      {
        MODEL_HUB_URL: 'https://hub.local',
        MODEL_HUB_TOKEN: 'tok',
        MODEL_HUB_CACHE_PATH: join(dir, 'cache.json'),
      },
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify(catalog), { status: 200 })),
      },
    );
    expect(cfg.backendKind).toBe('hub');
    expect(cfg.backend).not.toBeNull();
  });

  it('falls back to env when the hub is unreachable', async () => {
    const cfg = await resolveDecisionConfigWithHub(
      {
        MODEL_HUB_URL: 'https://hub.local',
        MODEL_HUB_TOKEN: 'tok',
        MODEL_HUB_CACHE_PATH: join(dir, 'cache.json'),
        ZEUS_LLM_BASE_URL: 'http://llm.test/v1',
        ZEUS_LLM_API_KEY: 'k',
        ZEUS_LLM_MODEL: 'gpt-test',
      },
      {
        fetchImpl: (async () => {
          throw new Error('hub down');
        }),
      },
    );
    expect(cfg.backendKind).toBe('llm');
  });

  it('honors the kill switch and skips the hub', async () => {
    const cfg = await resolveDecisionConfigWithHub({
      MODEL_HUB_URL: 'https://hub.local',
      MODEL_HUB_TOKEN: 'tok',
      MODEL_HUB_CACHE_PATH: join(dir, 'cache.json'),
      MODEL_HUB_DISABLED: '1',
      ZEUS_LLM_BASE_URL: 'http://llm.test/v1',
      ZEUS_LLM_API_KEY: 'k',
      ZEUS_LLM_MODEL: 'gpt-test',
    });
    expect(cfg.backendKind).toBe('llm');
  });

  it('boots rules-only when neither hub nor env is configured', async () => {
    const cfg = await resolveDecisionConfigWithHub({});
    expect(cfg.backend).toBeNull();
    expect(cfg.backendKind).toBeNull();
  });
});

describe('hub L3/L4 test endpoints', () => {
  const TOKEN = 'operator-secret';
  const AUTH = { authorization: `Bearer ${TOKEN}` };

  const hubTest: HubTestPort = {
    pingHub: async () => ({ ok: true, latency_ms: 10, revision: 3 }),
    testConnection: async (alias) => ({
      ok: true,
      latency_ms: 20,
      scope: `L4:${alias}`,
    }),
  };

  async function serverWith(testPort?: HubTestPort): Promise<FastifyInstance> {
    return createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-test'),
      internalToken: TOKEN,
      ...(testPort ? { hubTest: testPort } : {}),
    });
  }

  it('returns the L3 ping result', async () => {
    const app = await serverWith(hubTest);
    const res = await app.inject({ method: 'GET', url: '/api/decision/ping', headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, revision: 3 });
  });

  it('requires an alias for the L4 test', async () => {
    const app = await serverWith(hubTest);
    const res = await app.inject({ method: 'POST', url: '/api/decision/test', payload: {}, headers: AUTH });
    expect(res.statusCode).toBe(400);
  });

  it('runs the L4 test for a given alias', async () => {
    const app = await serverWith(hubTest);
    const res = await app.inject({
      method: 'POST',
      url: '/api/decision/test',
      payload: { alias: 'noul' },
      headers: AUTH,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, scope: 'L4:noul' });
  });

  it('does not mount the test endpoints without a hub', async () => {
    const app = await serverWith();
    const res = await app.inject({ method: 'GET', url: '/api/decision/ping', headers: AUTH });
    expect(res.statusCode).toBe(404);
  });

  it('requires a bearer token', async () => {
    const app = await serverWith(hubTest);
    const res = await app.inject({ method: 'GET', url: '/api/decision/ping' });
    expect(res.statusCode).toBe(401);
  });
});
