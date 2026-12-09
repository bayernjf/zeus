import { describe, expect, it } from 'vitest';
import {
  NODE_EVENT_SCHEMA_VERSION,
  decodeNodeEvent,
  encodeNodeEvent,
  isNodeEventType,
  type ApolloNodeEvent,
 } from '../src/execution/apollo/store/node-events.js';

/** One instance of every kind, so the round-trip test cannot silently skip one. */
const SAMPLES: ApolloNodeEvent[] = [
  { type: 'node.started', nodeId: 'gen', attempt: 1 },
  { type: 'node.delta', nodeId: 'gen', attempt: 1, text: 'hello' },
  { type: 'node.reasoning', nodeId: 'gen', attempt: 1, text: 'thinking' },
  {
    type: 'node.finished',
    nodeId: 'gen',
    attempt: 1,
    output: 'final',
    usage: { inputTokens: 10, outputTokens: 4, costUsd: 0.001, model: 'm' },
  },
  { type: 'node.failed', nodeId: 'gen', attempt: 1, error: 'boom', errorCode: 'TIMEOUT' },
  { type: 'node.degraded', nodeId: 'vid', attempt: 1, reason: 'poll window closed' },
  { type: 'node.degradedAccepted', nodeId: 'vid', attempt: 1 },
  { type: 'node.skipped', nodeId: 'gen', attempt: 1, reason: 'upstream failed' },
  { type: 'tool.called', nodeId: 'gen', attempt: 1, callId: 'c1', name: 'read', args: { path: 'a' } },
  { type: 'tool.result', nodeId: 'gen', attempt: 1, callId: 'c1', name: 'read', result: 'ok' },
  {
    type: 'artifact.produced',
    nodeId: 'gen',
    attempt: 2,
    artifact: { id: 'a1', kind: 'json', ref: 'out/a.json', mediaType: 'application/json' },
  },
  {
    type: 'gate.verdict',
    nodeId: 'gate',
    attempt: 1,
    passed: false,
    reason: 'too short',
    score: 3,
  },
  { type: 'gate.exhausted', nodeId: 'gate', attempts: 2, policy: 'halt' },
  { type: 'human.review', nodeId: 'gate', attempt: 1, content: 'please look' },
  { type: 'human.decision', nodeId: 'gate', attempt: 1, decision: 'edited' },
];

describe('node event codec', () => {
  it('round-trips every event kind', () => {
    for (const sample of SAMPLES) {
      const encoded = encodeNodeEvent(sample);
      const decoded = decodeNodeEvent(sample.type, encoded);
      expect(decoded, sample.type).toEqual(sample);
    }
  });

  it('stamps the schema version in the envelope only', () => {
    const encoded = encodeNodeEvent({ type: 'node.started', nodeId: 'n', attempt: 1 });
    const parsed = JSON.parse(encoded) as Record<string, unknown>;
    expect(parsed['v']).toBe(NODE_EVENT_SCHEMA_VERSION);
    // The type lives in the column, not the payload.
    expect(parsed['type']).toBeUndefined();
    expect(parsed['nodeId']).toBe('n');
  });

  it('keeps variant when a lane is present', () => {
    const event: ApolloNodeEvent = { type: 'node.started', nodeId: 'n', attempt: 1, variant: 'v2' };
    expect(decodeNodeEvent('node.started', encodeNodeEvent(event))).toEqual(event);
  });

  it('returns null for a legacy bare string payload', () => {
    // The nine lifecycle types write plain strings here; they are not node events.
    expect(decodeNodeEvent('node.started', 'plain text')).toBeNull();
  });

  it('returns null for null data', () => {
    expect(decodeNodeEvent('node.started', null)).toBeNull();
  });

  it('returns null for an unknown schema version', () => {
    const encoded = encodeNodeEvent({ type: 'node.started', nodeId: 'n', attempt: 1 });
    const bumped = encoded.replace(`"v":${String(NODE_EVENT_SCHEMA_VERSION)}`, '"v":2');
    expect(decodeNodeEvent('node.started', bumped)).toBeNull();
  });

  it('returns null for an unknown type', () => {
    expect(decodeNodeEvent('packet.sent', encodeNodeEvent({ type: 'node.started', nodeId: 'n', attempt: 1 })))
      .toBeNull();
  });

  it('returns null when a required field is missing', () => {
    expect(decodeNodeEvent('node.delta', JSON.stringify({ v: 1, nodeId: 'n', attempt: 1 }))).toBeNull();
    expect(decodeNodeEvent('gate.verdict', JSON.stringify({ v: 1, nodeId: 'g', attempt: 1, passed: true })))
      .toBeNull();
    expect(decodeNodeEvent('artifact.produced', JSON.stringify({ v: 1, nodeId: 'n' }))).toBeNull();
  });

  it('degrades unparsable JSON to null instead of throwing', () => {
    expect(decodeNodeEvent('node.started', '{oops')).toBeNull();
    expect(decodeNodeEvent('node.started', '[]')).toBeNull();
  });

  it('treats usage fields as not-reported rather than zero', () => {
    const encoded = JSON.stringify({ v: 1, nodeId: 'n', attempt: 1, output: 'x' });
    const decoded = decodeNodeEvent('node.finished', encoded);
    expect(decoded).toMatchObject({
      usage: { inputTokens: null, outputTokens: null, costUsd: null },
    });
  });

  it('classifies node types and rejects lifecycle types', () => {
    expect(isNodeEventType('node.started')).toBe(true);
    expect(isNodeEventType('gate.exhausted')).toBe(true);
    expect(isNodeEventType('completed')).toBe(false);
    expect(isNodeEventType('stdout')).toBe(false);
  });
});

/**
 * Shape compatibility with the source product's stored payloads.
 *
 * A replay of `agent-world`'s own history decoded 0/834 `artifact.produced`
 * rows and lost every token count, because the source wrote `uri`/`content`/
 * `mimeType` and `tokensIn`/`tokensOut` while zeus named the same things
 * `ref`/`mediaType` and `inputTokens`/`outputTokens`. These cases pin the
 * acceptance of both spellings; the source payloads are used verbatim.
 */
describe('source-product payload compatibility', () => {
  it('reads a locator artifact that spells it `uri` and `mimeType`', () => {
    // Verbatim shape from agent-world's events table.
    const encoded = JSON.stringify({
      v: 1,
      nodeId: 'intake',
      attempt: 1,
      artifact: { id: 'img0', kind: 'image', uri: '/api/artifacts/up-30f278418b0d', mimeType: 'image/png' },
    });
    const decoded = decodeNodeEvent('artifact.produced', encoded);
    expect(decoded).toMatchObject({
      type: 'artifact.produced',
      artifact: { id: 'img0', kind: 'image', ref: '/api/artifacts/up-30f278418b0d', mediaType: 'image/png' },
    });
  });

  it('keeps an inline-text artifact instead of dropping it', () => {
    const encoded = JSON.stringify({
      v: 1,
      nodeId: 'intake',
      attempt: 1,
      artifact: { id: 'text0', kind: 'text', content: '一款便携蓝牙音箱', mimeType: 'text/markdown' },
    });
    const decoded = decodeNodeEvent('artifact.produced', encoded);
    expect(decoded).toMatchObject({
      artifact: { id: 'text0', kind: 'text', content: '一款便携蓝牙音箱', mediaType: 'text/markdown' },
    });
    // A content-only artifact carries no locator, so `ref` must stay absent.
    const artifact = (decoded as { artifact: Record<string, unknown> }).artifact;
    expect(artifact['ref']).toBeUndefined();
  });

  it('still rejects an artifact with neither a locator nor content', () => {
    const encoded = JSON.stringify({ v: 1, nodeId: 'n', attempt: 1, artifact: { id: 'a', kind: 'image' } });
    expect(decodeNodeEvent('artifact.produced', encoded)).toBeNull();
  });

  it('reads usage that spells token counts `tokensIn`/`tokensOut`', () => {
    const encoded = JSON.stringify({
      v: 1,
      nodeId: 'copy',
      attempt: 1,
      output: 'note',
      usage: { tokensIn: 1350, tokensOut: 538, costUsd: 0.0005061 },
    });
    const decoded = decodeNodeEvent('node.finished', encoded);
    expect(decoded).toMatchObject({ usage: { inputTokens: 1350, outputTokens: 538, costUsd: 0.0005061 } });
  });
});
