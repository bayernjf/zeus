import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry, type FetchLike } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { SkillRegistry } from '../src/skills/registry.js';
import type { Orchestrator } from '../src/core/orchestrator/orchestrator.js';
import type { FanOutRequest, FanOutResult } from '../src/core/orchestrator/types.js';
import type { AgentCard, Handshake } from '../src/a2a/types.js';
import type { AuditEntry } from '../src/dispatch/dispatcher.js';

let app: FastifyInstance | undefined;
let auditEntries: AuditEntry[] = [];
/** The last FanOutRequest the stub orchestrator received; lets tests assert the
 *  trust-tier narrowing on the outbound shape. */
let lastFanOutRequest: FanOutRequest | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  auditEntries = [];
  lastFanOutRequest = undefined;
});

const TOKEN = { authorization: 'Bearer operator-secret' };

function makeCard(name: string, handshake: Handshake | undefined): AgentCard {
  return {
    name,
    url: `https://${name}.example/`,
    skills: [],
    ...(handshake ? { 'x-zeus-handshake': handshake } : {}),
  };
}

const VALID_HANDSHAKE: Handshake = {
  version: '1',
  swornTo: 'zeus',
  domain: 'test-domain',
  dataDomains: ['personal'],
  dataPolicy: 'read-task-scope',
  reportBack: true,
  escalationPolicy: 'on-failure',
};

/** Minimal in-process orchestrator stub: answers with a deterministic result. */
function makeOrchestrator(status: FanOutResult['status']): Orchestrator {
  return {
    fanOut: async (request: FanOutRequest): Promise<FanOutResult> => {
      lastFanOutRequest = request;
      return {
        intentId: request.intentId ?? 'intent-1',
        runId: 'run-1',
        skill: request.skill,
        dataDomain: request.dataDomain,
        branches: [],
        stream: [],
        positions: [],
        decision: { rule: 'unanimous', conclusion: 'ok', positions: [], reason: 'stub' },
        conflicts: [],
        status,
        createdAt: '2026-10-07T00:00:00.000Z',
      };
    },
    getIntent: async () => undefined,
  } as unknown as Orchestrator;
}

/** Skill catalogue for V2 capability-face tests: summarize is tagged
 *  read-only (tier-1 whitelist), arbitrate is not. */
function makeSkillRegistry(): SkillRegistry {
  const skills = new SkillRegistry();
  skills.register({ id: 'summarize', name: 'summarize', description: 'read-only summarization', version: '1.0.0', tags: ['read-only'] });
  skills.register({ id: 'arbitrate', name: 'arbitrate', description: 'analysis skill', version: '1.0.0', tags: ['analysis'] });
  return skills;
}

async function mount(status: FanOutResult['status'] = 'completed', registry?: ExecutorRegistry, skillRegistry?: SkillRegistry): Promise<FastifyInstance> {
  app = await createHttpServer({
    registry: registry ?? new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-2026-09'),
    internalToken: 'operator-secret',
    orchestrator: makeOrchestrator(status),
    agentCard: makeCard('zeus', undefined),
    inboundAudit: entry => auditEntries.push(entry),
    ...(skillRegistry ? { skillRegistry } : {}),
  });
  return app;
}

function rpc(id: number | string, method: string, params?: unknown) {
  return { jsonrpc: '2.0' as const, id, method, ...(params ? { params } : {}) };
}

describe('Inbound A2A face (design-inbound-a2a v0.1, deferred #19)', () => {
  it('does not mount the inbound face when agentCard is not configured (default unchanged)', async () => {
    const server = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-2026-09'),
      internalToken: 'operator-secret',
    });
    app = server;
    const get = await server.inject({ method: 'GET', url: '/.well-known/agent-card.json' });
    expect(get.statusCode).toBe(404);
  });

  it('serves the Zeus agent card publicly with no handshake of its own', async () => {
    const server = await mount();
    const res = await server.inject({ method: 'GET', url: '/.well-known/agent-card.json' });
    expect(res.statusCode).toBe(200);
    const card = res.json();
    expect(card.name).toBe('zeus');
    expect(card.skills).toEqual([]);
    expect(card['x-zeus-handshake']).toBeUndefined();
    expect(res.headers['cache-control']).toContain('public');
  });

  it('rejects tasks/send without the bearer token', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      payload: rpc(1, 'tasks/send', { message: 'hello', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a non-tasks/send JSON-RPC method', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: TOKEN,
      payload: rpc(1, 'ping'),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_request');
  });

  it('refuses a caller card without a valid zeus handshake (fail-closed, audited)', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('rogue', { version: '1', swornTo: 'other', domain: 'x', dataDomains: ['personal'], dataPolicy: 'read-task-scope', reportBack: true, escalationPolicy: 'on-failure' })) },
      payload: rpc(1, 'tasks/send', { skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('caller_refused');
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-refused' && entry.executor === 'rogue')).toBe(true);
    // The trust face records the same refusal at tier-0.
    expect(auditEntries.some(entry => entry.decision === 'external-agent-refused' && entry.executor === 'rogue' && entry.tier === 'tier-0')).toBe(true);
  });

  it('refuses a caller card whose handshake fails the oath shape gate', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('sloppy', { ...VALID_HANDSHAKE, domain: '   ' })) },
      payload: rpc(1, 'tasks/send', { skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('caller_refused');
    expect(auditEntries.some(entry => entry.decision === 'external-agent-refused' && entry.executor === 'sloppy')).toBe(true);
  });

  it('rejects an unparsable caller card header as malformed input', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': '{not json' },
      payload: rpc(1, 'tasks/send', { skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(400);
  });

  it('requires a non-empty skills array', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: TOKEN,
      payload: rpc(1, 'tasks/send', { message: 'hello' }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toContain('skills');
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-refused')).toBe(true);
  });

  it('lands a valid tasks/send on the intent surface and returns a task receipt', async () => {
    const server = await mount('completed', undefined, makeSkillRegistry());
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-7', message: 'summarize the diary', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    const task = res.json();
    expect(task.kind).toBe('task');
    expect(task.id).toBe('caller-task-7');
    expect(task.status.state).toBe('completed');
    // The caller's correlation id rides along; its identity is recorded but
    // marked untrusted because no roster anchors an unregistered tier-1 card.
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-accepted' && entry.executor === 'unverified:helper' && entry.taskId === 'caller-task-7')).toBe(true);
  });

  it('defaults dataDomain to personal and maps needs-operator to input-required', async () => {
    const server = await mount('needs-operator');
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: TOKEN,
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-9', skills: ['arbitrate'] }),
    });
    expect(res.statusCode).toBe(200);
    const task = res.json();
    expect(task.status.state).toBe('input-required');
    const accepted = auditEntries.find(entry => entry.decision === 'inbound-task-accepted');
    expect(accepted?.dataDomain).toBe('personal');
  });

  it('admits an unregistered caller card on tier-1 and pins its dispatch to plan and read-only skills (PRD E9.4 V2)', async () => {
    const server = await mount('completed', undefined, makeSkillRegistry());
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-11', message: 'summarize the diary', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    expect(auditEntries.some(entry => entry.decision === 'external-agent-admitted' && entry.executor === 'unverified:helper' && entry.tier === 'tier-1')).toBe(true);
    // The shape-trust narrowing is visible on the outbound shape: plan only,
    // and the skill survived the read-only capability whitelist.
    expect(lastFanOutRequest?.mode).toBe('plan');
    expect(lastFanOutRequest?.skill).toBe('summarize');
  });

  it('refuses a tier-1 caller dispatching a non-read-only skill (capability face, V2)', async () => {
    const server = await mount('completed', undefined, makeSkillRegistry());
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-13', message: 'run analysis', skills: ['arbitrate'] }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('skill_unavailable');
    expect(res.json().detail).toContain('read-only');
    // Refused on the task face at tier-1; the trust admission still happened.
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-refused' && entry.executor === 'unverified:helper' && entry.tier === 'tier-1')).toBe(true);
    // Capability-face refusal means zero outbound dispatch.
    expect(lastFanOutRequest).toBeUndefined();
  });

  it('refuses a tier-1 caller naming an unregistered skill (fails closed, V2)', async () => {
    const server = await mount('completed', undefined, makeSkillRegistry());
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-14', message: 'do it', skills: ['mystery-skill'] }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('skill_unavailable');
    expect(res.json().detail).toContain('not registered');
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-refused' && entry.executor === 'unverified:helper' && entry.tier === 'tier-1')).toBe(true);
    expect(lastFanOutRequest).toBeUndefined();
  });

  it('refuses a tier-1 caller when the skill registry is unavailable (fails closed, V2)', async () => {
    const server = await mount();
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-15', message: 'summarize', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('skill_unavailable');
    expect(res.json().detail).toContain('requires a skill registry');
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-refused' && entry.executor === 'unverified:helper' && entry.tier === 'tier-1')).toBe(true);
    expect(lastFanOutRequest).toBeUndefined();
  });

  it('lets a tier-2 caller dispatch a non-read-only skill (capability face applies to tier-1 only)', async () => {
    const registry = new ExecutorRegistry(
      (async () => ({
        ok: true,
        json: async () => makeCard('helper', VALID_HANDSHAKE),
      })) as unknown as FetchLike,
    );
    await registry.register('http://127.0.0.1:9/agent-card');
    const server = await mount('completed', registry, makeSkillRegistry());
    // V3: presenting the exact registered card is tier-3 now. A tier-2 caller
    // is one whose card names a registered agent but does not content-match
    // the anchored card — here the description differs.
    const unanchored: AgentCard = { ...makeCard('helper', VALID_HANDSHAKE), description: 'not the anchored card' };
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(unanchored) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-16', message: 'run analysis', skills: ['arbitrate'] }),
    });
    expect(res.statusCode).toBe(200);
    expect(auditEntries.some(entry => entry.decision === 'external-agent-admitted' && entry.executor === 'helper' && entry.tier === 'tier-2')).toBe(true);
    expect(lastFanOutRequest?.mode).toBeUndefined();
    expect(lastFanOutRequest?.skill).toBe('arbitrate');
  });

  it('admits a caller naming a registered agent on tier-2 when its card is not the anchored one, and leaves its request untouched (PRD E9.4)', async () => {
    const registry = new ExecutorRegistry(
      (async () => ({
        ok: true,
        json: async () => makeCard('helper', VALID_HANDSHAKE),
      })) as unknown as FetchLike,
    );
    await registry.register('http://127.0.0.1:9/agent-card');
    const server = await mount('completed', registry);
    // V3: the exact registered card would be tier-3; a content difference
    // (description here) keeps the caller on the registry-row tier.
    const unanchored: AgentCard = { ...makeCard('helper', VALID_HANDSHAKE), description: 'not the anchored card' };
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(unanchored) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-12', message: 'summarize the diary', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    expect(auditEntries.some(entry => entry.decision === 'external-agent-admitted' && entry.executor === 'helper' && entry.tier === 'tier-2')).toBe(true);
    expect(lastFanOutRequest?.mode).toBeUndefined();
  });

  it('admits a caller presenting its exact registered card on tier-3 (V3 roster anchor, PRD E9.4)', async () => {
    const registry = new ExecutorRegistry(
      (async () => ({
        ok: true,
        json: async () => makeCard('helper', VALID_HANDSHAKE),
      })) as unknown as FetchLike,
    );
    await registry.register('http://127.0.0.1:9/agent-card');
    const server = await mount('completed', registry);
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-18', message: 'summarize the diary', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    expect(auditEntries.some(entry => entry.decision === 'external-agent-admitted' && entry.executor === 'helper' && entry.tier === 'tier-3')).toBe(true);
    expect(lastFanOutRequest?.mode).toBeUndefined();
  });

  it('falls back to tier-2 when the presented card no longer matches the roster anchor (tampered content)', async () => {
    const registry = new ExecutorRegistry(
      (async () => ({
        ok: true,
        json: async () => makeCard('helper', VALID_HANDSHAKE),
      })) as unknown as FetchLike,
    );
    await registry.register('http://127.0.0.1:9/agent-card');
    const server = await mount('completed', registry);
    const tampered: AgentCard = { ...makeCard('helper', VALID_HANDSHAKE), url: 'https://evil.example/' };
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(tampered) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-19', message: 'summarize the diary', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    expect(auditEntries.some(entry => entry.decision === 'external-agent-admitted' && entry.executor === 'helper' && entry.tier === 'tier-2')).toBe(true);
  });

  // P3-1: a tier-1 caller picks its own name. Nothing anchors it, so the audit
  // chain and the fan-out params (the memory side) must not present it as an
  // identity — a bearer holder could otherwise forge accountability records.
  it('marks an unregistered caller name as untrusted in both the audit row and fan-out params (P3-1)', async () => {
    const server = await mount('completed', undefined, makeSkillRegistry());
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-20', message: 'summarize', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    const accepted = auditEntries.find(entry => entry.decision === 'inbound-task-accepted');
    expect(accepted?.executor).toBe('unverified:helper');
    expect(lastFanOutRequest?.params.a2aCaller).toBe('unverified:helper');
    // The forged name is not silently flattened into the roster's namespace.
    expect(auditEntries.some(entry => entry.decision === 'external-agent-admitted' && entry.tier === 'tier-3')).toBe(false);
  });

  // The legitimate path is untouched: a caller whose card the signed roster
  // anchors (tier-3) keeps its registry name in audit and memory.
  it('keeps a roster-anchored caller name unchanged in audit and fan-out params (P3-1)', async () => {
    const registry = new ExecutorRegistry(
      (async () => ({
        ok: true,
        json: async () => makeCard('helper', VALID_HANDSHAKE),
      })) as unknown as FetchLike,
    );
    await registry.register('http://127.0.0.1:9/agent-card');
    const server = await mount('completed', registry, makeSkillRegistry());
    const res = await server.inject({
      method: 'POST',
      url: '/.well-known/agent-card.json',
      headers: { ...TOKEN, 'x-zeus-caller-card': JSON.stringify(makeCard('helper', VALID_HANDSHAKE)) },
      payload: rpc(1, 'tasks/send', { taskId: 'caller-task-21', message: 'summarize', skills: ['summarize'] }),
    });
    expect(res.statusCode).toBe(200);
    expect(auditEntries.some(entry => entry.decision === 'inbound-task-accepted' && entry.executor === 'helper')).toBe(true);
    expect(lastFanOutRequest?.params.a2aCaller).toBe('helper');
  });
});
