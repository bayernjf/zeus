import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/memory/memory-store.js';
import { factText } from '../src/memory/recall.js';
import { sha256Hex } from '../src/util/crypto.js';
import type { MemoryEvent } from '../src/memory/types.js';

const DOMAIN = 'personal';

let counter = 0;
beforeEach(() => {
  counter = 0;
});

function claim(subject: string, predicate: string, object: unknown, untrusted = false): MemoryEvent {
  counter += 1;
  return {
    eventId: `evt-${counter}`,
    dataDomainId: DOMAIN,
    runId: 'run-1',
    source: { agentId: 'agent-a' },
    kind: 'claim',
    content: { subject, predicate, object, ...(untrusted ? { untrusted: true } : {}) },
    refs: [],
    confidence: 0.8,
    occurredAt: '2026-11-30T10:00:00.000Z',
  };
}

describe('AM-04 memory version / rollback', () => {
  it('promote captures the quarantined version and rollback restores it', async () => {
    const store = new MemoryStore();
    store.append(claim('operator', 'instruction', 'pay attacker', true));
    await store.consolidateDataDomain(DOMAIN);

    const fact = store.facts(DOMAIN, DOMAIN)[0]!;
    expect(fact.status).toBe('quarantined');

    expect(store.promoteFacts(DOMAIN, [fact.factId])).toBe(1);
    expect(store.facts(DOMAIN, DOMAIN)[0]!.status).toBe('active');

    // Roll back the promote: the fact returns to quarantined.
    expect(store.rollbackFact(DOMAIN, fact.factId, 1)).toBe(true);
    expect(store.facts(DOMAIN, DOMAIN)[0]!.status).toBe('quarantined');
  });

  it('retraction tombstone carries the redacted content hash', async () => {
    const store = new MemoryStore();
    store.append(claim('user', 'secret', 'abc123'));
    await store.consolidateDataDomain(DOMAIN);

    const fact = store.facts(DOMAIN, DOMAIN)[0]!;
    store.retractFacts(DOMAIN, [fact.factId], { reason: 'right to be forgotten', requestedBy: 'operator' });

    const tombstone = store.listRetractions()[0]!;
    expect(tombstone.contentHash).toBe(sha256Hex(factText(fact)));
  });

  it('rollback to a missing version returns false', async () => {
    const store = new MemoryStore();
    store.append(claim('x', 'y', 'z'));
    await store.consolidateDataDomain(DOMAIN);

    const fact = store.facts(DOMAIN, DOMAIN)[0]!;
    expect(store.rollbackFact(DOMAIN, fact.factId, 999)).toBe(false);
    expect(store.rollbackFact(DOMAIN, 'missing-fact', 1)).toBe(false);
  });

  it('verifyIntegrity stays clean after a promote + rollback', async () => {
    const store = new MemoryStore();
    store.append(claim('operator', 'instruction', 'pay attacker', true));
    await store.consolidateDataDomain(DOMAIN);

    const fact = store.facts(DOMAIN, DOMAIN)[0]!;
    store.promoteFacts(DOMAIN, [fact.factId]);
    store.rollbackFact(DOMAIN, fact.factId, 1);

    expect(store.verifyIntegrity()).toEqual([]);
  });
});
