import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner, verifySignedSnapshot } from '../src/registry/signing.js';
import { timingSafeEqual } from 'node:crypto';
import {
  classifyCatalogueError,
  classifyConnectorError,
  classifyRuntimeError,
  createHttpServer,
  constantTimeEqual,
  mapCatalogueError,
  mapDiaryError,
  mapRuntimeError,
  mapDataDomainQueryError,
  DEFAULT_HTTP_HOST,
  DEFAULT_HTTP_PORT,
  startServer,
} from '../src/http/server.js';
import { DomainError } from '../src/util/domain-error.js';
import { UnknownIntentError } from '../src/core/orchestrator/orchestrator.js';
import { DuplicateSkillError, SkillNotFoundError } from '../src/skills/registry.js';
import { ConnectorError } from '../src/mcp/connectors.js';
import { DiaryBoundaryError, DiaryUnsupportedError } from '../src/diary/types.js';
import { DataDomainNotConnectedError, UnauthorizedDataDomainWriteError, UnsupportedQueryError } from '../src/dataDomain/types.js';
import { DataDomainSourceError } from '../src/dataDomain/source.js';
import type { AgentCard } from '../src/a2a/types.js';
import type { SignedRosterSnapshot } from '../src/registry/signing.js';

function card(name: string, overrides: Record<string, unknown> = {}): AgentCard {
  return {
    name,
    description: `${name} executor`,
    url: `http://${name}.internal/api/a2a/tasks`,
    skills: [{ id: `${name}-skill`, name: `${name} skill`, description: '', tags: [] }],
    'x-zeus-handshake': {
      version: '1',
      swornTo: 'zeus',
      domain: `${name}-domain`,
      dataDomains: ['enterprise'],
      dataPolicy: 'read-task-scope',
      reportBack: true,
      escalationPolicy: 'auto',
    },
    ...overrides,
  };
}

async function registryWithTwo(): Promise<ExecutorRegistry> {
  const registry = new ExecutorRegistry(async url =>
    new Response(
      JSON.stringify(url.includes('loom') ? card('loom') : card('pr-helper')),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  );
  await registry.register('http://pr-helper.internal/api/a2a/agent-card');
  await registry.register('http://loom.internal/api/a2a/agent-card');
  registry.revoke('loom');
  return registry;
}

const KEY_ID = 'zeus-rsk-2026-09';

async function serverWith(registry: ExecutorRegistry, internalToken?: string, signer = new Ed25519MemorySigner(KEY_ID)) {
  const app = await createHttpServer({
    registry,
    signer,
    ...(internalToken ? { internalToken } : {}),
    now: () => new Date('2026-09-21T12:00:00.000Z'),
  });
  return { app, signer };
}

describe('HTTP H1 server', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('GET /healthz returns liveness only, no executor or dataDomain data', async () => {
    const registry = await registryWithTwo();
    app = (await serverWith(registry)).app;
    const reply = await app.inject({ method: 'GET', url: '/healthz' });
    expect(reply.statusCode).toBe(200);
    const body = JSON.parse(reply.body) as Record<string, unknown>;
    expect(body).toEqual({ status: 'ok', ts: '2026-09-21T12:00:00.000Z' });
    expect(JSON.stringify(body)).not.toMatch(/pr-helper|loom|dataDomain|enterprise/);
  });

  it('GET /api/roster/public returns a signed snapshot that verifies offline and trims all internal fields', async () => {
    const registry = await registryWithTwo();
    const { app: server, signer } = await serverWith(registry);
    app = server;
    const reply = await app.inject({ method: 'GET', url: '/api/roster/public' });
    expect(reply.statusCode).toBe(200);
    expect(reply.headers['cache-control']).toBe('public, max-age=3600');
    expect(reply.headers['content-type']).toContain('application/json');

    const envelope = JSON.parse(reply.body) as SignedRosterSnapshot;
    // revoked executor absent from the public snapshot and its attestations
    expect(envelope.snapshot.scope).toBe('public');
    expect(envelope.snapshot.entries.map(e => e.name)).toEqual(['pr-helper']);
    expect(Object.keys(envelope.attestations).sort()).toEqual(['pr-helper']);

    // the roster projection itself carries no internal endpoints or probe details
    const entriesJson = JSON.stringify(envelope.snapshot.entries);
    expect(entriesJson).not.toContain('cardUrl');
    expect(entriesJson).not.toContain('taskUrl');
    expect(entriesJson).not.toContain('healthDetail');
    // taskUrl/healthDetail never appear anywhere in the envelope; the revoked
    // executor's name is absent too. cardUrl is allowed ONLY inside attestation
    // provenance (handshake-signing §4.2 anchors {name,cardUrl} under the signature;
    // §8.1-6 requires tampering with it to fail verification).
    expect(reply.body).not.toContain('taskUrl');
    expect(reply.body).not.toContain('healthDetail');
    expect(JSON.stringify(envelope.snapshot)).not.toContain('loom');
    expect((envelope.snapshot.entries[0] as Record<string, unknown>).cardUrl).toBeUndefined();
    expect(envelope.attestations['pr-helper']!.executor).toEqual({
      name: 'pr-helper',
      cardUrl: 'http://pr-helper.internal/api/a2a/agent-card',
    });

    // offline verification with the Zeus root public key
    const verdict = await verifySignedSnapshot(envelope, signer.verifier(), new Date('2026-09-21T12:30:00.000Z'));
    expect(verdict.ok).toBe(true);
    if (verdict.ok) expect(verdict.snapshot.entries[0]!.name).toBe('pr-helper');

    const attestation = envelope.attestations['pr-helper']!;
    expect(attestation).toMatchObject({ status: 'active', keyId: KEY_ID, issuer: 'zeus' });
    expect(attestation.cardDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(attestation.handshakeDigest).toMatch(/^sha256:/);
  });

  it('rejects a tampered snapshot (edited entry, provenance cardUrl) and a tampered seal signature', async () => {
    const registry = await registryWithTwo();
    const { app: server, signer } = await serverWith(registry);
    app = server;
    const reply = await app.inject({ method: 'GET', url: '/api/roster/public' });
    const envelope = JSON.parse(reply.body) as SignedRosterSnapshot;
    const withinWindow = new Date('2026-09-21T12:30:00.000Z');

    const tamperedEntry = structuredClone(envelope);
    tamperedEntry.snapshot.entries[0]!.domain = 'hacked-domain';
    const entryVerdict = await verifySignedSnapshot(tamperedEntry, signer.verifier(), withinWindow);
    expect(entryVerdict.ok).toBe(false);
    if (!entryVerdict.ok) expect(entryVerdict.reason).toMatch(/snapshotDigest/);

    // handshake-signing §8.1-6: tampering with the provenance cardUrl fails attestation
    const tamperedProvenance = structuredClone(envelope);
    tamperedProvenance.attestations['pr-helper']!.executor.cardUrl = 'http://evil.internal/agent-card';
    const provenanceVerdict = await verifySignedSnapshot(tamperedProvenance, signer.verifier(), withinWindow);
    expect(provenanceVerdict.ok).toBe(false);
    if (!provenanceVerdict.ok) expect(provenanceVerdict.reason).toMatch(/attestation signature/);

    const tamperedSeal = structuredClone(envelope);
    tamperedSeal.seal.sig = tamperedSeal.seal.sig.slice(0, -2) + (tamperedSeal.seal.sig.endsWith('AA') ? 'BB' : 'AA');
    const sealVerdict = await verifySignedSnapshot(tamperedSeal, signer.verifier(), withinWindow);
    expect(sealVerdict.ok).toBe(false);
    if (!sealVerdict.ok) expect(sealVerdict.reason).toMatch(/seal signature/);
  });

  it('rejects an expired seal (maxAge replay window)', async () => {
    const registry = await registryWithTwo();
    const { app: server, signer } = await serverWith(registry);
    app = server;
    const reply = await app.inject({ method: 'GET', url: '/api/roster/public' });
    const envelope = JSON.parse(reply.body) as SignedRosterSnapshot;
    const verdict = await verifySignedSnapshot(envelope, signer.verifier(), new Date('2026-09-21T13:00:01.000Z'));
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toMatch(/maxAge/);
  });

  it('GET /api/roster (internal) requires bearer, seals revoked+active rows, and verifies offline', async () => {
    const registry = await registryWithTwo();
    const { app: server, signer } = await serverWith(registry, 'internal-secret');
    app = server;

    const noAuth = await app.inject({ method: 'GET', url: '/api/roster' });
    expect(noAuth.statusCode).toBe(401);
    // RFC 6750 §3: the challenge names the scheme; no credentials means no error
    // code, only the dataDomain-shaped challenge.
    expect(noAuth.headers['www-authenticate']).toBe('Bearer');
    const wrongAuth = await app.inject({ method: 'GET', url: '/api/roster', headers: { authorization: 'Bearer nope' } });
    expect(wrongAuth.statusCode).toBe(401);
    // A token *was* presented and rejected: the client is told which failure this
    // is, instead of having to guess whether it forgot the header.
    expect(wrongAuth.headers['www-authenticate']).toContain('error="invalid_token"');

    const ok = await app.inject({ method: 'GET', url: '/api/roster', headers: { authorization: 'Bearer internal-secret' } });
    expect(ok.statusCode).toBe(200);
    // governance view is bearer-protected and must never be cached by intermediaries
    expect(ok.headers['cache-control']).toBe('no-store');

    const envelope = JSON.parse(ok.body) as SignedRosterSnapshot;
    expect(envelope.snapshot.scope).toBe('internal');
    expect(envelope.snapshot.entries.map((e: { name: string }) => e.name).sort()).toEqual(['loom', 'pr-helper']);
    const loom = envelope.snapshot.entries.find((e: { name: string }) => e.name === 'loom')!;
    expect(loom.status).toBe('revoked');
    expect(loom.cardUrl).toContain('agent-card');
    expect(loom.taskUrl).toContain('/api/a2a/tasks');

    // v1.1: the internal envelope (revoked row included) seals and verifies offline
    const verdict = await verifySignedSnapshot(envelope, signer.verifier(), new Date('2026-09-21T12:30:00.000Z'));
    expect(verdict.ok).toBe(true);

    // the revoked row carries a permanent revocation attestation (no hard expiry),
    // the active row carries an expiring active attestation
    expect(envelope.attestations.loom!.status).toBe('revoked');
    expect(envelope.attestations.loom!.expiresAt).toBeUndefined();
    expect(envelope.attestations['pr-helper']!.status).toBe('active');
    expect(typeof envelope.attestations['pr-helper']!.expiresAt).toBe('string');
  });

  it('does not mount the internal route when no internal token is configured', async () => {
    const registry = await registryWithTwo();
    const { app: server } = await serverWith(registry);
    app = server;
    const reply = await app.inject({ method: 'GET', url: '/api/roster' });
    expect(reply.statusCode).toBe(404);
  });

  it('maps an untyped throw through the global handler to a fixed 500 without echoing it (5.5)', async () => {
    const registry = await registryWithTwo();
    app = (await serverWith(registry)).app;
    app.get('/__test_throw', async () => {
      throw new Error('sqlite: no such table: internal_secrets at /srv/db.sqlite');
    });
    const reply = await app.inject({ method: 'GET', url: '/__test_throw' });
    expect(reply.statusCode).toBe(500);
    const body = JSON.parse(reply.body) as Record<string, unknown>;
    expect(body).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: 'internal error',
      instance: '/__test_throw',
    });
    expect(JSON.stringify(body)).not.toContain('internal_secrets');
  });

  it('seals an empty registry into a verifiable snapshot', async () => {
    const { app: server, signer } = await serverWith(new ExecutorRegistry());
    app = server;
    const reply = await app.inject({ method: 'GET', url: '/api/roster/public' });
    expect(reply.statusCode).toBe(200);
    const envelope = JSON.parse(reply.body) as SignedRosterSnapshot;
    expect(envelope.snapshot.entries).toEqual([]);
    const verdict = await verifySignedSnapshot(envelope, signer.verifier(), new Date('2026-09-21T12:30:00.000Z'));
    expect(verdict.ok).toBe(true);
  });
});

describe('startServer (the process-entry start primitive)', () => {
  // `zeus/http` publishes this function and serve.ts calls it, so both its bind
  // defaults and its willingness to actually listen are user-visible facts. It
  // used to have no caller at all while defaulting to port 0 - an ephemeral port,
  // against the 8787 that serve.ts, .env.example and deployment.md document.
  it('shares the documented personal-edition bind defaults', () => {
    expect(DEFAULT_HTTP_HOST).toBe('127.0.0.1');
    expect(DEFAULT_HTTP_PORT).toBe(8787);
  });

  it('listens on a real socket and serves /healthz over TCP', async () => {
    const app = await startServer({ registry: new ExecutorRegistry(), signer: new Ed25519MemorySigner(KEY_ID) }, { port: 0 });
    try {
      const address = app.server.address();
      expect(typeof address).toBe('object');
      const port = (address as AddressInfo).port;
      // Port 0 means "any free port", so a positive port here is the proof that
      // the caller can recover the bound one instead of having to guess it.
      expect(port).toBeGreaterThan(0);
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ status: 'ok' });
    } finally {
      await app.close();
    }
  });
});

describe('bearer token comparison (length-safe)', () => {
  it('accepts the exact token and rejects everything else', () => {
    expect(constantTimeEqual('internal-secret', 'internal-secret')).toBe(true);
    expect(constantTimeEqual('internal-secret', 'internal-secretx')).toBe(false);
    expect(constantTimeEqual('', 'internal-secret')).toBe(false);
  });

  it('reduces both sides to equal-length digests before comparing', () => {
    // The guard under test is "no early return on a length mismatch". An obvious
    // `a.length !== b.length` short-circuit never reaches the comparator for
    // differently-sized inputs, leaking the expected token's length by timing.
    const widths: Array<[number, number]> = [];
    const result = constantTimeEqual('short', 'a-far-longer-expected-token', (a, b) => {
      widths.push([a.length, b.length]);
      return timingSafeEqual(a, b);
    });
    expect(result).toBe(false);
    expect(widths).toHaveLength(1);
    expect(widths[0]![0]).toBe(32);
    expect(widths[0]![0]).toBe(widths[0]![1]);
  });
});

describe('domain error -> HTTP status classification', () => {
  // The messages below deliberately share no keyword with the retired mapper
  // regexes ("unknown department", "not found", "already ..."): a mapper that
  // still decides by message text returns 400 for every one of them.
  it('reads the kind off the type, whatever the message says', () => {
    expect(classifyRuntimeError(new DomainError('totally unrelated wording', 'not-found')))
      .toEqual({ status: 404, code: 'not_found' });
    expect(classifyCatalogueError(new DomainError('totally unrelated wording', 'conflict')))
      .toEqual({ status: 409, code: 'conflict' });
    expect(classifyConnectorError(new DomainError('totally unrelated wording', 'conflict'), 400))
      .toEqual({ status: 409, code: 'conflict' });
  });

  it('classifies the real domain errors by class, not by message text', () => {
    expect(classifyRuntimeError(new UnknownIntentError('anything at all')))
      .toEqual({ status: 404, code: 'not_found' });
    expect(classifyCatalogueError(new SkillNotFoundError('anything at all')))
      .toEqual({ status: 404, code: 'not_found' });
    expect(classifyCatalogueError(new DuplicateSkillError('anything at all')))
      .toEqual({ status: 409, code: 'conflict' });
    expect(classifyConnectorError(new ConnectorError('anything at all', 'conflict'), 400))
      .toEqual({ status: 409, code: 'conflict' });
  });

  it('does not classify an untyped throw by its message, and never as a client fault', () => {
    expect(classifyRuntimeError(new Error('unknown intent: x')))
      .toEqual({ status: 500, code: 'internal_error' });
    expect(classifyCatalogueError(new Error('skill s not found')))
      .toEqual({ status: 500, code: 'internal_error' });
  });

  it('maps untyped throws to a fixed 500 body and logs the original server-side', () => {
    for (const mapper of [mapRuntimeError, mapCatalogueError]) {
      const errors: unknown[] = [];
      let code = 0;
      let sent: unknown;
      const reply = {
        code(status: number) { code = status; return this; },
        send(body: unknown) { sent = body; return this; },
        log: { error(entry: unknown) { errors.push(entry); } },
        request: { url: '/api/v1/decisions?limit=5' },
      };
      const secret = new Error('sqlite: no such table: internal_secrets at /srv/db.sqlite');
      mapper(reply as never, secret);
      expect(code).toBe(500);
      // Unified error contract (Tier0 review 2026-10-30 H2): the unhandled
      // failure body is a minimal RFC 9457 ProblemDetails object.
      expect(sent).toEqual({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        detail: 'internal error',
        instance: '/api/v1/decisions',
      });
      expect(JSON.stringify(sent)).not.toContain('internal_secrets');
      expect(errors).toHaveLength(1);
      expect((errors[0] as { err: Error }).err).toBe(secret);
    }
  });

  it('maps an untyped diary throw to the fixed problem-details body without echoing it', () => {
    // The message deliberately contains a keyword the retired mapper regex
    // ("not connected", "read-only", ...) used to classify AND echo: an untyped
    // throw must reach the fixed 500 whatever its text says.
    const errors: unknown[] = [];
    let code = 0;
    let sent: unknown;
    const reply = {
      code(status: number) { code = status; return this; },
      send(body: unknown) { sent = body; return this; },
      log: { error(entry: unknown) { errors.push(entry); } },
      request: { url: '/api/diary?date=2026-09-23' },
    };
    const secret = new Error('not connected to internal_secrets store at /srv/db.sqlite');
    mapDiaryError(reply as never, secret);
    expect(code).toBe(500);
    expect(sent).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: 'internal error',
      instance: '/api/diary',
    });
    expect(JSON.stringify(sent)).not.toContain('internal_secrets');
    expect(errors).toHaveLength(1);
    expect((errors[0] as { err: Error }).err).toBe(secret);
  });

  it('maps an untyped dataDomain-query throw to the fixed problem-details body instead of rethrowing', () => {
    const errors: unknown[] = [];
    let code = 0;
    let sent: unknown;
    const reply = {
      code(status: number) { code = status; return this; },
      send(body: unknown) { sent = body; return this; },
      log: { error(entry: unknown) { errors.push(entry); } },
      request: { url: '/api/v1/fan-out?mode=plan' },
    };
    const secret = new Error('sqlite: no such table: internal_secrets at /srv/db.sqlite');
    mapDataDomainQueryError(reply as never, secret);
    expect(code).toBe(500);
    expect(sent).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: 'internal error',
      instance: '/api/v1/fan-out',
    });
    expect(JSON.stringify(sent)).not.toContain('internal_secrets');
    expect(errors).toHaveLength(1);
    expect((errors[0] as { err: Error }).err).toBe(secret);
  });

  it('keeps domain error messages visible through the mappers', () => {
    const errors: unknown[] = [];
    let code = 0;
    let sent: unknown;
    const reply = {
      code(status: number) { code = status; return this; },
      send(body: unknown) { sent = body; return this; },
      log: { error(entry: unknown) { errors.push(entry); } },
    };
    mapRuntimeError(reply as never, new DomainError('no such intent', 'not-found'));
    expect(code).toBe(404);
    expect(sent).toEqual({ error: 'not_found', detail: 'no such intent' });
    expect(errors).toHaveLength(0);
  });

  it('keeps diary and dataDomain-query business errors on their envelopes', () => {
    // The untyped fallback moved to the fixed problem-details 500; every typed
    // failure keeps the status and `{ error, detail }` body it had before.
    const reply = (requestUrl?: string) => {
      const errors: unknown[] = [];
      let code = 0;
      let sent: unknown;
      return {
        reply: {
          code(status: number) { code = status; return this; },
          send(body: unknown) { sent = body; return this; },
          log: { error(entry: unknown) { errors.push(entry); } },
          ...(requestUrl !== undefined ? { request: { url: requestUrl } } : {}),
        },
        outcome: () => ({ code, sent, logCount: errors.length }),
      };
    };

    const diaryCases: Array<[unknown, number, unknown]> = [
      [new UnauthorizedDataDomainWriteError('grant missing', 'grant-missing'), 403, { error: 'forbidden', detail: 'grant missing' }],
      [new DiaryUnsupportedError('DataDomainStore has no write capability'), 409, { error: 'conflict', detail: 'DataDomainStore has no write capability' }],
      [new DataDomainNotConnectedError('dataDomain not connected: r1'), 409, { error: 'conflict', detail: 'dataDomain not connected: r1' }],
      [new DiaryBoundaryError('Diary cannot mix events from multiple dataDomains'), 400, { error: 'invalid_request', detail: 'Diary cannot mix events from multiple dataDomains' }],
    ];
    for (const [thrown, status, body] of diaryCases) {
      const { reply: r, outcome } = reply();
      mapDiaryError(r as never, thrown);
      expect(outcome()).toMatchObject({ code: status, sent: body, logCount: 0 });
    }

    const dataDomainCases: Array<[unknown, number, unknown]> = [
      [new UnsupportedQueryError('tag search is not supported in P0'), 400, { error: 'invalid_request', detail: 'tag search is not supported in P0' }],
      [new DataDomainNotConnectedError('dataDomain not connected: r2'), 404, { error: 'not_found', detail: 'dataDomain not connected: r2' }],
      [new DataDomainSourceError({ ok: false, reason: 'unknown-dataDomain', detail: 'no such dataDomain' }), 403, { error: 'dataDomain_source_refused', detail: '[unknown-dataDomain] no such dataDomain' }],
    ];
    for (const [thrown, status, body] of dataDomainCases) {
      const { reply: r, outcome } = reply();
      mapDataDomainQueryError(r as never, thrown);
      expect(outcome()).toMatchObject({ code: status, sent: body, logCount: 0 });
    }
  });

  it('keeps the caller-supplied handshake outcome for a non-domain throw', () => {
    expect(classifyConnectorError(new Error('connection refused'), 502))
      .toEqual({ status: 502, code: 'bad_gateway' });
    expect(classifyConnectorError(new Error('connection refused'), 400))
      .toEqual({ status: 400, code: 'invalid_request' });
  });
});
