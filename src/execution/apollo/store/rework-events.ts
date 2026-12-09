/**
 * Adapter: rework loop observations -> node events.
 *
 * This is the seam between two otherwise independent slices. `core/` owns the
 * rework loop and knows nothing about storage; `execution/` owns the node
 * event schema and knows nothing about rework. Neither imports the other, so
 * the mapping lives here.
 *
 * The attempt numbering is already shared: a re-dispatch is attempt 2, 3, ...
 * in both worlds, so a reworked run replays as one node with several attempts
 * instead of as several unrelated nodes.
 */
import type { ReworkObservation } from '../../../core/orchestrator/rework.js';
import type { ApolloNodeEvent } from './node-events.js';

/** Map one observation onto the node event the gate node would have emitted. */
export function reworkObservationToNodeEvent(
  gateId: string,
  observation: ReworkObservation,
): ApolloNodeEvent {
  switch (observation.kind) {
    case 'attempt-started':
      return { type: 'node.started', nodeId: gateId, attempt: observation.attempt };
    case 'gate-verdict':
      return {
        type: 'gate.verdict',
        nodeId: gateId,
        attempt: observation.attempt,
        passed: observation.passed,
        reason: observation.evidence ?? (observation.passed ? 'gate passed' : 'gate rejected'),
      };
    case 'exhausted':
      return {
        type: 'gate.exhausted',
        nodeId: gateId,
        attempts: observation.totalAttempts,
        policy: observation.policy,
      };
  }
}

/**
 * Build the observer `runReworkLoop` expects. Each observation becomes one
 * node event for `emit`; nothing is buffered, so a sink wired to
 * `ApolloRunStore.appendEvent` writes as the loop progresses.
 */
export function createReworkObserver(
  gateId: string,
  emit: (event: ApolloNodeEvent) => void,
): (observation: ReworkObservation) => void {
  return observation => {
    emit(reworkObservationToNodeEvent(gateId, observation));
  };
}
