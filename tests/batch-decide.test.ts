import { describe, expect, it } from 'vitest';
import {
  MAX_DECISIONS_PER_CALL,
  parseDecisionBatch,
} from '../src/core/decision-service/batch-decide.js';

/**
 * Ported from the source product's parseDecisions tests (3 cases in
 * api.reviews.test.ts, 611 lines): a well-formed batch is carried through,
 * anything malformed is rejected as a whole, and the error names the row.
 */

describe('batch decision parsing', () => {
  it('carries a well-formed batch through', () => {
    const parsed = parseDecisionBatch([
      { runId: 'r1', action: 'approve' },
      { runId: 'r2', action: 'edit', editOutput: { n1: '改过的' }, approveTools: ['shell', 42] },
    ]);
    expect(parsed.error).toBeUndefined();
    expect(parsed.decisions).toEqual([
      { runId: 'r1', action: 'approve' },
      { runId: 'r2', action: 'edit', editOutput: { n1: '改过的' }, approveTools: ['shell'] },
    ]);
  });

  it('drops non-string tool names instead of rejecting the row', () => {
    const parsed = parseDecisionBatch([{ runId: 'r1', action: 'approve', approveTools: ['a', 1, null, 'b'] }]);
    expect(parsed.decisions?.[0]?.approveTools).toEqual(['a', 'b']);
  });

  it('rejects everything that is not a well-formed batch', () => {
    expect(parseDecisionBatch(null).error).toBeDefined();
    expect(parseDecisionBatch({ runId: 'r1' }).error).toBeDefined();
    expect(parseDecisionBatch([]).error).toBeDefined();
    expect(parseDecisionBatch(['r1']).error).toBeDefined();
    expect(parseDecisionBatch([{ action: 'approve' }]).error).toBeDefined();
    expect(parseDecisionBatch([{ runId: 'r1' }]).error).toBeDefined();
    expect(parseDecisionBatch([{ runId: '', action: 'approve' }]).error).toBeDefined();

    const tooMany = Array.from({ length: MAX_DECISIONS_PER_CALL + 1 }, (_, index) => ({
      runId: `r${String(index)}`,
      action: 'approve',
    }));
    expect(parseDecisionBatch(tooMany).error).toContain(String(MAX_DECISIONS_PER_CALL));
  });

  it('names the offending row and lists the legal actions', () => {
    const parsed = parseDecisionBatch([
      { runId: 'r1', action: 'approve' },
      { runId: 'r2', action: 'ship' },
    ]);
    expect(parsed.error).toContain('decision 2');
    expect(parsed.error).toContain('approve');
  });
});
