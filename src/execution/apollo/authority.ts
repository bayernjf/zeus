/**
 * Apollo execution module — required decision grade for a runtime run.
 *
 * Pure: the grade is derived from the facts the RuntimeRegistry holds about the
 * adapter, never from the task payload, so a caller cannot lower it by shaping
 * the payload.
 *
 * The decision dimensions match DEFAULT_POLICY_V1
 * (src/core/grading/default-policy.ts): impact `org` / reversibility `hard`
 * grades D2, impact `external` / reversibility `irreversible` grades D3. That
 * keeps the grade DecisionService computes equal to the grade the executor
 * declares, so the checkpoint and grade-guard agree instead of drifting.
 */
import type { Grade, Impact, Reversibility } from '../../core/types.js';
import type { RuntimeAdapter } from './agent-runtime/runtime-registry.js';

export type ApolloRunAuthority = {
  grade: Grade;
  impact: Impact;
  reversibility: Reversibility;
};

/** Writes stay inside the isolated task worktree: org-scoped and hard to undo. */
const D2_ORG_HARD: ApolloRunAuthority = { grade: 'D2', impact: 'org', reversibility: 'hard' };

/** zeus cannot bound what the CLI may do: treat the run as external/irreversible. */
const D3_EXTERNAL_IRREVERSIBLE: ApolloRunAuthority = {
  grade: 'D3',
  impact: 'external',
  reversibility: 'irreversible',
};

/**
 * Grade a write run of `adapter`.
 *
 * D3 (human-led) whenever zeus cannot bound the effect:
 *   - the adapter is not `verified` — the execution contract requires that a
 *     candidate is never released unattended;
 *   - `toolPolicy` is `unsupported` — the runtime cannot express a tool policy,
 *     so zeus's guards are the only bound and cannot constrain the CLI itself;
 *   - `worktreeSafe` is false — writes may leave the task worktree.
 *
 * Otherwise D2: the run writes inside the isolated worktree only.
 */
export function requiredGradeForRun(adapter: RuntimeAdapter): ApolloRunAuthority {
  if (adapter.status !== 'verified') return D3_EXTERNAL_IRREVERSIBLE;
  if (adapter.capabilities.toolPolicy === 'unsupported') return D3_EXTERNAL_IRREVERSIBLE;
  if (!adapter.capabilities.worktreeSafe) return D3_EXTERNAL_IRREVERSIBLE;
  return D2_ORG_HARD;
}
