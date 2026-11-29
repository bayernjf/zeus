import { describe, expect, it } from 'vitest';
import { computeDreamDiff, type TranscriptClaim } from '../src/memory/dreaming.js';
import type { FactRecord } from '../src/memory/types.js';

const fact = (
  partial: Partial<FactRecord> & Pick<FactRecord, 'subject' | 'predicate' | 'object' | 'status' | 'factId'>,
): FactRecord => ({
  dataDomainId: 'personal',
  confidence: 0.5,
  version: 1,
  updatedAt: '2026-11-30T00:00:00Z',
  provenance: [],
  ...partial,
});

const claim = (subject: string, predicate: string, object: unknown, ref = 'r1'): TranscriptClaim => ({
  subject,
  predicate,
  object,
  occurredAt: '2026-11-30T00:00:00Z',
  transcriptRef: ref,
});

describe('AM-02 deterministic dreaming diff', () => {
  it('proposes merge for a fact absent from memory', () => {
    const facts = [fact({ subject: 'a', predicate: 'b', object: '1', status: 'active', factId: 'f1' })];
    const diff = computeDreamDiff(facts, [claim('x', 'y', 'z')]);
    expect(diff.operations).toEqual([
      { type: 'merge', subject: 'x', predicate: 'y', object: 'z', transcriptRef: 'r1' },
    ]);
  });

  it('proposes correct when the transcript object differs', () => {
    const facts = [fact({ subject: 'a', predicate: 'b', object: '1', status: 'active', factId: 'f1' })];
    const diff = computeDreamDiff(facts, [claim('a', 'b', '2')]);
    expect(diff.operations).toEqual([
      { type: 'correct', subject: 'a', predicate: 'b', from: '1', to: '2', transcriptRef: 'r1' },
    ]);
  });

  it('proposes promote for a quarantined fact the transcript confirms', () => {
    const facts = [fact({ subject: 'a', predicate: 'b', object: '1', status: 'quarantined', factId: 'f1' })];
    const diff = computeDreamDiff(facts, [claim('a', 'b', '1')]);
    expect(diff.operations).toEqual([
      { type: 'promote', subject: 'a', predicate: 'b', factId: 'f1', transcriptRef: 'r1' },
    ]);
  });

  it('is a no-op when an active fact already matches', () => {
    const facts = [fact({ subject: 'a', predicate: 'b', object: '1', status: 'active', factId: 'f1' })];
    const diff = computeDreamDiff(facts, [claim('a', 'b', '1')]);
    expect(diff.operations).toEqual([]);
  });
});
