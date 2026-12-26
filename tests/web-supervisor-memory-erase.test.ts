import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryStore } from '../src/memory/memory-store.js';
import type { FactRecord, MemoryEvent } from '../src/memory/types.js';

/**
 * 6.21 operator-surface guard: the memory erasure writes (POST /api/memory/retract
 * and POST /api/memory/forget-subject) used to be HTTP-only. The memory view now
 * carries an explicit two-step erasure form: the first click only prepares a
 * confirmation summary, and the single POST call site lives in the confirm
 * handler. The real-HTTP case proves the { retractions } response shape the
 * renderer reads.
 */
const HTML = readSupervisorHtml();

function loadRes(): Record<string, Record<string, string>> {
  const begin = HTML.indexOf('// I18N-RES-BEGIN');
  const end = HTML.indexOf('// I18N-RES-END');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const block = HTML.slice(begin, end);
  const match = block.match(/const RES = (\{[\s\S]*\});/);
  expect(match).toBeTruthy();
  const sandbox: { RES?: Record<string, Record<string, string>> } = {};
  vm.createContext(sandbox);
  vm.runInContext(`RES = ${match![1]!};`, sandbox);
  return sandbox.RES!;
}

const RES = loadRes();

const ERASE_KEYS = [
  'mem.eraseTitle',
  'mem.eraseBody',
  'mem.eraseOp',
  'mem.eraseOpRetract',
  'mem.eraseOpForget',
  'mem.eraseDomain',
  'mem.eraseDomainPh',
  'mem.eraseFactIds',
  'mem.eraseFactIdsPh',
  'mem.eraseSubject',
  'mem.eraseReason',
  'mem.eraseBy',
  'mem.eraseByPh',
  'mem.eraseStart',
  'mem.eraseConfirm',
  'mem.eraseCancel',
  'mem.eraseNeedDomain',
  'mem.eraseNeedFacts',
  'mem.eraseNeedSubject',
  'mem.eraseNeedContext',
  'mem.eraseConfirmRetract',
  'mem.eraseConfirmForget',
  'mem.eraseDone',
  'mem.eraseResult',
  'mem.eraseFailed',
];

describe('supervisor memory erasure form (6.21)', () => {
  it('renders the erasure form, confirm block and result inside the memory view', () => {
    for (const id of [
      'memoryEraseForm', 'memEraseOp', 'memEraseDomain', 'memEraseFactIds', 'memEraseSubject',
      'memEraseReason', 'memEraseBy', 'btnMemoryErase', 'memEraseConfirm', 'btnMemoryEraseConfirm',
      'btnMemoryEraseCancel', 'memEraseResult',
    ]) {
      expect(HTML.includes(`id="${id}"`), id).toBe(true);
    }
    for (const key of ['mem.eraseTitle', 'mem.eraseBody', 'mem.eraseOp', 'mem.eraseFactIds', 'mem.eraseSubject', 'mem.eraseReason', 'mem.eraseBy', 'mem.eraseStart', 'mem.eraseConfirm', 'mem.eraseCancel']) {
      expect(HTML.includes(`data-i18n="${key}"`), key).toBe(true);
    }
    expect(HTML.includes('data-i18n-ph="mem.eraseDomainPh"'), 'mem.eraseDomainPh').toBe(true);
    expect(HTML.includes('data-i18n-ph="mem.eraseFactIdsPh"'), 'mem.eraseFactIdsPh').toBe(true);
    expect(HTML.includes('data-i18n-ph="mem.eraseByPh"'), 'mem.eraseByPh').toBe(true);
  });

  it('requires a second confirmation and posts to both erasure routes from one call site', () => {
    const begin = HTML.indexOf('// 6.21');
    const end = HTML.indexOf('// ===== 写操作 =====');
    expect(begin).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(begin);
    const section = HTML.slice(begin, end);
    // Exactly one POST call site in the whole erasure section: prepare never sends.
    expect(section.match(/api\('POST'/g)).toHaveLength(1);
    expect(section).toContain("path: '/api/memory/retract'");
    expect(section).toContain("path: '/api/memory/forget-subject'");
    const prepareAt = section.indexOf("$('btnMemoryErase').addEventListener('click'");
    const confirmAt = section.indexOf("$('btnMemoryEraseConfirm').addEventListener('click'");
    const postAt = section.indexOf("api('POST'");
    expect(prepareAt).toBeGreaterThan(-1);
    expect(confirmAt).toBeGreaterThan(prepareAt);
    expect(postAt).toBeGreaterThan(confirmAt);
    expect(section).toContain("$('memEraseOp').addEventListener('change', syncMemoryEraseFields)");
    expect(section).toContain('$(\'memEraseFactIdsLabel\').hidden = forget');
    expect(section).toContain('$(\'memEraseSubject\').hidden = !forget');
    expect(section).toContain("t('mem.eraseNeedFacts')");
    expect(section).toContain("t('mem.eraseNeedSubject')");
    expect(section).toContain("t('mem.eraseNeedContext')");
    expect(section).toContain("t('mem.eraseConfirmRetract', { domain: dataDomainId, n: factIds.length })");
    expect(section).toContain("t('mem.eraseConfirmForget', { domain: dataDomainId, subject })");
    expect(section).toContain('await loadMemory()');
    // The summary and result go through textContent (no HTML injection surface from ids/subjects).
    expect(section).toContain("$('memEraseSummary').textContent");
    expect(section).toContain("$('memEraseResult').textContent");
  });

  it('keeps both languages in parity for every mem.erase* string', () => {
    for (const lang of ['zh-CN', 'en'] as const) {
      const table = RES[lang]!;
      for (const key of ERASE_KEYS) {
        expect(Object.hasOwn(table, key), `${lang}:${key}`).toBe(true);
        expect((table[key] || '').length, `${lang}:${key} non-empty`).toBeGreaterThan(0);
      }
    }
  });
});

describe('memory erasure HTTP contract the form consumes (6.21)', () => {
  const TOKEN = 'operator-secret';
  const AUTH = { authorization: `Bearer ${TOKEN}` };
  const DATA_DOMAIN = 'dataDomain-personal';
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('retract and forget-subject both answer { retractions } and flip facts to retracted', async () => {
    const store = new MemoryStore();
    const claim = (eventId: string, subject: string, object: string): MemoryEvent => ({
      eventId,
      dataDomainId: DATA_DOMAIN,
      runId: `run-${eventId}`,
      source: { agentId: 'agent-a' },
      kind: 'claim',
      content: { subject, predicate: 'language', object },
      refs: [],
      confidence: 0.7,
      occurredAt: '2026-12-26T09:00:00.000Z',
    });
    store.append(claim('evt-1', 'pr-helper', 'typescript'));
    store.append(claim('evt-2', 'loom', 'python'));
    await store.consolidateDataDomain(DATA_DOMAIN);
    const facts = store.facts(DATA_DOMAIN, DATA_DOMAIN);
    expect(facts).toHaveLength(2);
    app = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-test'),
      internalToken: TOKEN,
      memoryStore: store,
    });

    const target = facts.find((f: FactRecord) => f.subject === 'pr-helper')!;
    const retracted = await app.inject({
      method: 'POST', url: '/api/memory/retract', headers: AUTH,
      payload: { dataDomainId: DATA_DOMAIN, factIds: [target.factId], reason: 'operator request', requestedBy: 'operator' },
    });
    expect(retracted.statusCode).toBe(200);
    const retractBody = (await retracted.json()) as { retractions: Array<{ factId: string; subject: string; reason: string; requestedBy: string; dataDomainId: string }> };
    expect(retractBody.retractions).toHaveLength(1);
    expect(retractBody.retractions[0]).toMatchObject({ factId: target.factId, subject: 'pr-helper', reason: 'operator request', requestedBy: 'operator', dataDomainId: DATA_DOMAIN });
    expect(store.facts(DATA_DOMAIN, DATA_DOMAIN).find((f: FactRecord) => f.factId === target.factId)?.status).toBe('retracted');

    const forgotten = await app.inject({
      method: 'POST', url: '/api/memory/forget-subject', headers: AUTH,
      payload: { dataDomainId: DATA_DOMAIN, subject: 'loom', reason: 'gdpr request', requestedBy: 'operator' },
    });
    expect(forgotten.statusCode).toBe(200);
    const forgetBody = (await forgotten.json()) as { retractions: Array<{ subject: string }> };
    expect(forgetBody.retractions).toHaveLength(1);
    expect(forgetBody.retractions[0]!.subject).toBe('loom');
    expect(store.facts(DATA_DOMAIN, DATA_DOMAIN).every((f: FactRecord) => f.status === 'retracted')).toBe(true);

    // Missing context (reason/requestedBy) is rejected before any state change.
    const bad = await app.inject({
      method: 'POST', url: '/api/memory/retract', headers: AUTH,
      payload: { dataDomainId: DATA_DOMAIN, factIds: [target.factId] },
    });
    expect(bad.statusCode).toBe(400);
  });
});
