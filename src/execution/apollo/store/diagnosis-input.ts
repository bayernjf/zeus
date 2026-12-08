/**
 * Adapter: stored run rows -> the neutral diagnostic event shape.
 *
 * Diagnosis lives in `core/` and must not import storage types, so this is
 * where the two meet. Lifecycle rows (`started`, `completed`, ...) carry no
 * node information and are dropped; node rows decode through the same tolerant
 * decoder the projection uses, so a garbled row is skipped rather than
 * crashing a diagnosis an operator is waiting on.
 */
import type { DiagnosticEvent } from '../../../core/orchestrator/diagnose.js';
import { decodeNodeEvent } from './node-events.js';
import type { ApolloStoredEvent } from './run-reducer.js';

export function storedEventsToDiagnostic(
  events: readonly ApolloStoredEvent[],
): DiagnosticEvent[] {
  const out: DiagnosticEvent[] = [];
  for (const row of events) {
    const event = decodeNodeEvent(row.type, row.data);
    if (!event) continue;
    switch (event.type) {
      case 'node.started':
      case 'node.finished':
      case 'node.skipped':
        out.push({ type: event.type, nodeId: event.nodeId, attempt: event.attempt });
        break;
      case 'node.failed':
        out.push({
          type: 'node.failed',
          nodeId: event.nodeId,
          attempt: event.attempt,
          error: event.error,
          ...(event.errorCode === undefined ? {} : { errorCode: event.errorCode }),
        });
        break;
      case 'gate.verdict':
        out.push({ type: 'gate.verdict', nodeId: event.nodeId, attempt: event.attempt });
        break;
      case 'gate.exhausted':
        // No attempt key on this event; its payload counts total attempts.
        out.push({ type: 'gate.exhausted', nodeId: event.nodeId, attempt: event.attempts });
        break;
      default:
        // deltas, tool calls, artifacts, human decisions: not diagnostic signal.
        break;
    }
  }
  return out;
}
