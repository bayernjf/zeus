import { sha256Hex } from '../util/crypto.js';
import type {
  ClaimContent,
  ConsolidateOptions,
  ConsolidationResult,
  DisputeRecord,
  FactRecord,
  MemoryEvent,
} from './types.js';
import { FACT_CATEGORY_BASELINE } from './types.js';

/**
 * Pure, deterministic consolidation (design-memory-consolidation.md §4).
 *
 * Input: the full event history of one dataDomain plus its current facts.
 * Output: the next fact set and a manifest of what happened. Conflicting
 * claims are either resolved by a strict later-and-more-reliable rule, or
 * both sides are marked disputed and escalated — never silently overwritten.
 */

const DEFAULT_RELIABILITY = 0.5;
/** Independent-corroboration boost per additional distinct author. */
const CORROBORATION_BOOST = 0.05;

export class MemoryConsolidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MemoryConsolidationError';
  }
}

export function isClaimContent(content: unknown): content is ClaimContent {
  if (typeof content !== 'object' || content === null) return false;
  const c = content as Record<string, unknown>;
  return typeof c.subject === 'string' && typeof c.predicate === 'string' && 'object' in c;
}

/** Deterministic JSON for deep equality and fact ids. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map(key => [key, sortJson((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

function factKey(dataDomainId: string, subject: string, predicate: string): string {
  return `${dataDomainId}␟${subject.trim().toLowerCase()}␟${predicate.trim().toLowerCase()}`;
}

export function factId(dataDomainId: string, subject: string, predicate: string, object: unknown): string {
  return sha256Hex(`${factKey(dataDomainId, subject, predicate)}␟${stableStringify(object)}`).slice(0, 24);
}

function reliabilityOf(opts: ConsolidateOptions, agentId: string): number {
  const r = typeof opts.reliability === 'function'
    ? opts.reliability(agentId)
    : opts.reliability?.[agentId];
  if (r === undefined) return DEFAULT_RELIABILITY;
  if (r < 0 || r > 1) throw new MemoryConsolidationError(`reliability out of range for ${agentId}`);
  return r;
}

/**
 * Reliability-weighted confidence over a set of source events. Self-reported
 * confidence is weighted by the author's historical reliability; repeated
 * reports from the same author do not corroborate, distinct authors do.
 */
export function aggregateConfidence(events: MemoryEvent[], opts: ConsolidateOptions): number {
  const byAgent = new Map<string, MemoryEvent[]>();
  for (const event of events) {
    byAgent.set(event.source.agentId, [...(byAgent.get(event.source.agentId) ?? []), event]);
  }

  let weighted = 0;
  let totalWeight = 0;
  for (const [agentId, group] of byAgent) {
    const reliability = reliabilityOf(opts, agentId);
    for (const event of group) {
      // A self-report outside 0..1 (including NaN, which fails both comparisons)
      // would silently poison the weighted mean of every event sharing it, and
      // the old code only clamped the upper bound at the very end.
      if (!(event.confidence >= 0 && event.confidence <= 1)) {
        throw new MemoryConsolidationError(
          `confidence out of range for event ${event.eventId}`,
        );
      }
    }
    // Same-author repeats collapse to their mean self-report — no boost.
    const selfReport = group.reduce((sum, e) => sum + e.confidence, 0) / group.length;
    weighted += reliability * selfReport;
    totalWeight += reliability;
  }

  const base = totalWeight > 0 ? weighted / totalWeight : 0;
  const distinct = byAgent.size;
  return Math.min(1, base + CORROBORATION_BOOST * Math.max(0, distinct - 1));
}

interface ClaimGroup {
  key: string;
  subject: string;
  predicate: string;
  object: unknown;
  objectJson: string;
  events: MemoryEvent[];
}

function groupClaims(events: MemoryEvent[]): ClaimGroup[] {
  const groups = new Map<string, ClaimGroup>();
  for (const event of events) {
    if (event.kind !== 'claim' || !isClaimContent(event.content)) continue;
    const { subject, predicate, object } = event.content;
    const key = factKey(event.dataDomainId, subject, predicate);
    const objectJson = stableStringify(object);
    const groupKey = `${key}␟${objectJson}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.events.push(event);
    } else {
      groups.set(groupKey, { key, subject, predicate, object, objectJson, events: [event] });
    }
  }
  return [...groups.values()];
}

const latestOccurredAt = (events: MemoryEvent[]): string =>
  events.reduce((max, e) => (e.occurredAt > max ? e.occurredAt : max), '');

const meanReliability = (events: MemoryEvent[], opts: ConsolidateOptions): number => {
  const agents = new Set(events.map(e => e.source.agentId));
  let sum = 0;
  for (const agentId of agents) sum += reliabilityOf(opts, agentId);
  return sum / agents.size;
};

function escalationIdFor(dispute: DisputeRecord, opts: ConsolidateOptions): string {
  if (opts.escalationId) return opts.escalationId(dispute);
  return `mem-esc-${sha256Hex(dispute.factId + '|' + dispute.conflicting.join(',')).slice(0, 12)}`;
}

export interface ConsolidateOutput {
  facts: FactRecord[];
  result: ConsolidationResult;
}

export function consolidate(
  events: MemoryEvent[],
  facts: FactRecord[] = [],
  options: ConsolidateOptions = {},
): ConsolidateOutput {
  if (events.length > 0) {
    const dataDomainId = events[0]!.dataDomainId; // guarded by the length check above
    if (events.some(e => e.dataDomainId !== dataDomainId)) {
      throw new MemoryConsolidationError('consolidation cannot mix events from multiple dataDomains');
    }
    if (facts.some(f => f.dataDomainId !== dataDomainId)) {
      throw new MemoryConsolidationError('facts must belong to the same dataDomain as the events');
    }
  }

  const now = options.now ?? (() => new Date());
  const result: ConsolidationResult = {
    ingested: events.map(e => e.eventId),
    added: [],
    merged: [],
    superseded: [],
    disputes: [],
    escalations: [],
  };

  // Work on copies; existing facts are superseded/disputed in place.
  let nextFacts = facts.map(f => ({ ...f, provenance: [...f.provenance] }));
  const seen = new Set<string>();

  // A-06: a retracted fact stays in the source list as a tombstone, and the
  // append-only event log keeps the claim that produced it. Without a
  // suppression set the same claim is grouped again below and rebuilt as a
  // brand-new fact (same deterministic id), silently undoing the retraction on
  // the next automatic consolidation. A tombstone outlives the retraction, so
  // the suppression holds until the fact is explicitly reinstated.
  const tombstoned = new Set(
    nextFacts.filter(f => f.status === 'retracted').map(f => f.factId),
  );

  for (const group of groupClaims(events)) {
    const { subject, predicate, object, events: claimEvents } = group;
    const id = factId(events[0]?.dataDomainId ?? '', subject, predicate, object);
    if (seen.has(id)) continue;
    seen.add(id);
    if (tombstoned.has(id)) continue;

    const candidateTime = latestOccurredAt(claimEvents);
    const candidateReliability = meanReliability(claimEvents, options);
    const sameKey = nextFacts.filter(
      f => factKey(f.dataDomainId, f.subject, f.predicate) === group.key &&
        f.status !== 'superseded' && f.status !== 'retracted',
    );
    const matching = sameKey.find(f => stableStringify(f.object) === group.objectJson);
    const clashing = sameKey.filter(f => stableStringify(f.object) !== group.objectJson);

    if (matching) {
      const freshEvents = claimEvents.filter(e => !matching.provenance.includes(e.eventId));
      if (freshEvents.length === 0) continue;
      matching.provenance.push(...freshEvents.map(e => e.eventId));
      matching.version += 1;
      matching.updatedAt = now().toISOString();
      matching.status = 'active';
      matching.confidence = aggregateConfidence(
        provenanceEvents(matching.provenance, events),
        options,
      );
      result.merged.push({ factId: matching.factId, with: freshEvents.map(e => e.eventId) });
      continue;
    }

    // Strict rule: strictly later observation AND strictly more reliable
    // authors supersede; anything else stays a dispute for the operator.
    const resolvable = clashing.filter(
      f =>
        latestOccurredAt(provenanceEvents(f.provenance, events)) < candidateTime &&
        meanReliability(provenanceEvents(f.provenance, events), options) < candidateReliability,
    );
    const unresolved = clashing.filter(f => !resolvable.includes(f));

    // MemoryPort v1 §2/§5.1: the claim's category becomes the fact's memory
    // category, driving the importance baseline and the decay policy; an
    // explicit importance overrides the baseline (clamped to 0..1).
    const lead = claimEvents[0]!; // a claim group always contains ≥1 event
    // Every event in a claim group passed isClaimContent inside groupClaims,
    // so the lead's content carries the ClaimContent shape.
    const leadContent = lead.content as ClaimContent;
    const category = leadContent.category;
    const explicitImportance = leadContent.importance;

    const newFact: FactRecord = {
      factId: id,
      dataDomainId: claimEvents[0]!.dataDomainId, // a claim group always contains ≥1 event
      subject,
      predicate,
      object,
      // AM-03 write safety: a claim marked untrusted (external transcript) lands
      // as quarantined, never active, so it cannot be recalled as trusted memory.
      status: leadContent.untrusted === true
        ? 'quarantined'
        : unresolved.length > 0
          ? 'disputed'
          : 'active',
      provenance: claimEvents.map(e => e.eventId),
      // S8 V2 (design-guardrails §3.3): a claim is an execution agent's
      // output — data, never an operator instruction — so the fact is
      // classified agent-produced at consolidation, and the label travels
      // with the fact into later recall (old facts without the field fall
      // back to runtime-resolved-dataDomain at assembly time).
      origin: 'agent-produced',
      ...(category !== undefined ? { kind: category } : {}),
      ...(explicitImportance !== undefined
        ? { importance: Math.min(1, Math.max(0, explicitImportance)) }
        : category !== undefined
          ? { importance: FACT_CATEGORY_BASELINE[category] }
          : {}),
      confidence: aggregateConfidence(claimEvents, options),
      version: 1,
      updatedAt: now().toISOString(),
    };
    nextFacts.push(newFact);
    result.added.push(id);

    for (const old of resolvable) {
      old.status = 'superseded';
      result.superseded.push(old.factId);
    }

    if (unresolved.length > 0) {
      for (const old of unresolved) old.status = 'disputed';
      const conflicting = unresolved.map(f => f.factId);
      const dispute: DisputeRecord = {
        factId: id,
        conflicting,
        reason: 'conflicting objects for the same subject/predicate; rule could not decide',
      };
      result.disputes.push(dispute);
      result.escalations.push(escalationIdFor(dispute, options));
    }
  }

  nextFacts = nextFacts.sort((a, b) => a.factId.localeCompare(b.factId));
  return { facts: nextFacts, result };
}

function provenanceEvents(eventIds: string[], batch: MemoryEvent[]): MemoryEvent[] {
  const known = new Map(batch.map(e => [e.eventId, e]));
  return eventIds.map(id => known.get(id)).filter((e): e is MemoryEvent => e !== undefined);
}
